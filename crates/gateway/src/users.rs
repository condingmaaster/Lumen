//! Profiles (`/me`, `/users`), avatar/banner media, password change and session management.

use std::{collections::HashMap, sync::Arc};

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
};
use lumen_protocol::{
    AVATAR_DECORATIONS, MAX_BIO_LEN, MAX_DISPLAY_NAME_LEN, MAX_PRONOUNS_LEN, Me, NAME_EFFECTS, NAME_FONTS, NAMEPLATES,
    PROFILE_EFFECTS, PROFILE_FRAMES, PublicUser, ServerFrame, Session, double_option,
};
use serde::Deserialize;
use serde_json::json;
use sqlx::SqlitePool;

use crate::{
    AppState,
    auth::{password, validate},
    error::ApiError,
    extract::{ApiJson, AuthUser},
    now_millis,
    ratelimit::PASSWORD_CHANGE_PER_USER,
    realtime::Audience,
};

const AVATAR_MAX_BYTES: usize = 8 * 1024 * 1024;
const BANNER_MAX_BYTES: usize = 10 * 1024 * 1024;

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/me", get(get_me).patch(patch_me))
        .route(
            "/me/avatar",
            put(put_avatar).delete(delete_avatar).layer(DefaultBodyLimit::max(AVATAR_MAX_BYTES + 1024)),
        )
        .route(
            "/me/banner",
            put(put_banner).delete(delete_banner).layer(DefaultBodyLimit::max(BANNER_MAX_BYTES + 1024)),
        )
        .route("/me/password", post(change_password))
        .route("/me/sessions", get(list_sessions).delete(delete_other_sessions))
        .route("/me/sessions/{id}", delete(delete_session))
        .route("/users/search", get(search))
        .route("/users/{id}", get(get_user))
        .route("/media/{kind}/{file}", get(serve_media))
}

// ---- loading users -------------------------------------------------------------------------

/// Columns for [`ProfileRow`]; prefix-free so it can be used in simple `SELECT ... FROM users`.
pub const PROFILE_COLS: &str = "id, username, display_name, bio, accent_color, avatar_ext, avatar_version, banner_ext, \
     banner_version, created_at, avatar_decoration, profile_effect, nameplate, profile_frame, name_font, name_effect, \
     name_color, name_color2, theme_primary, theme_secondary, pronouns";

#[derive(sqlx::FromRow, Clone)]
pub struct ProfileRow {
    pub id: String,
    pub username: String,
    pub display_name: Option<String>,
    pub bio: Option<String>,
    pub accent_color: Option<String>,
    pub avatar_ext: Option<String>,
    pub avatar_version: i64,
    pub banner_ext: Option<String>,
    pub banner_version: i64,
    pub created_at: i64,
    pub avatar_decoration: Option<String>,
    pub profile_effect: Option<String>,
    pub nameplate: Option<String>,
    pub profile_frame: Option<String>,
    pub name_font: Option<String>,
    pub name_effect: Option<String>,
    pub name_color: Option<String>,
    pub name_color2: Option<String>,
    pub theme_primary: Option<String>,
    pub theme_secondary: Option<String>,
    pub pronouns: Option<String>,
}

impl ProfileRow {
    pub fn public(&self) -> PublicUser {
        let url = |kind: &str, ext: &Option<String>, v: i64| {
            ext.as_ref().map(|ext| format!("/media/{kind}/{}.{ext}?v={v}", self.id))
        };
        PublicUser {
            id: self.id.clone(),
            username: self.username.clone(),
            display_name: self.display_name.clone(),
            avatar_url: url("avatars", &self.avatar_ext, self.avatar_version),
            banner_url: url("banners", &self.banner_ext, self.banner_version),
            accent_color: self.accent_color.clone(),
            bio: self.bio.clone(),
            created_at: self.created_at,
            avatar_decoration: self.avatar_decoration.clone(),
            profile_effect: self.profile_effect.clone(),
            nameplate: self.nameplate.clone(),
            profile_frame: self.profile_frame.clone(),
            name_font: self.name_font.clone(),
            name_effect: self.name_effect.clone(),
            name_color: self.name_color.clone(),
            name_color2: self.name_color2.clone(),
            theme_primary: self.theme_primary.clone(),
            theme_secondary: self.theme_secondary.clone(),
            pronouns: self.pronouns.clone(),
        }
    }
}

pub async fn profile(db: &SqlitePool, id: &str) -> Result<Option<ProfileRow>, ApiError> {
    Ok(sqlx::query_as::<_, ProfileRow>(sqlx::AssertSqlSafe(format!("SELECT {PROFILE_COLS} FROM users WHERE id = ?")))
        .bind(id)
        .fetch_optional(db)
        .await?)
}

/// A verified user's public profile.
pub async fn public_user(db: &SqlitePool, id: &str) -> Result<Option<PublicUser>, ApiError> {
    Ok(sqlx::query_as::<_, ProfileRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {PROFILE_COLS} FROM users WHERE id = ? AND email_verified_at IS NOT NULL"
    )))
    .bind(id)
    .fetch_optional(db)
    .await?
    .map(|r| r.public()))
}

/// Public profiles for many ids at once (unknown ids are skipped).
pub async fn public_users(db: &SqlitePool, ids: &[String]) -> Result<HashMap<String, PublicUser>, ApiError> {
    let mut out = HashMap::new();
    for chunk in ids.chunks(500) {
        let sql = format!("SELECT {PROFILE_COLS} FROM users WHERE id IN ({})", placeholders(chunk.len()));
        let mut q = sqlx::query_as::<_, ProfileRow>(sqlx::AssertSqlSafe(sql));
        for id in chunk {
            q = q.bind(id);
        }
        for row in q.fetch_all(db).await? {
            out.insert(row.id.clone(), row.public());
        }
    }
    Ok(out)
}

/// `?, ?, ?` with `n` placeholders.
pub fn placeholders(n: usize) -> String {
    vec!["?"; n].join(", ")
}

pub async fn me(db: &SqlitePool, id: &str) -> Result<Me, ApiError> {
    let row = profile(db, id).await?.ok_or_else(ApiError::unauthorized)?;
    let (email, has_password, discord_username, read_receipts): (String, bool, Option<String>, bool) = sqlx::query_as(
        "SELECT email, password_hash <> ?, \
         (SELECT username FROM user_identities WHERE user_id = users.id AND provider = 'discord'), read_receipts \
         FROM users WHERE id = ?",
    )
    .bind(crate::auth::discord::NO_PASSWORD)
    .bind(id)
    .fetch_one(db)
    .await?;
    Ok(Me { user: row.public(), email, has_password, discord_username, read_receipts })
}

/// Tells everyone who can see this user about a profile change.
async fn broadcast_profile(state: &AppState, user_id: &str) -> Result<Me, ApiError> {
    let me = me(&state.db, user_id).await?;
    // Every verified user shares the default space, so profile changes go to everyone online.
    state.hub.send(&Audience::All, &ServerFrame::UserUpdate { user: me.user.clone() });
    Ok(me)
}

pub fn not_found(code: &'static str, message: &'static str) -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, code, message)
}

pub fn user_not_found() -> ApiError {
    not_found("user_not_found", "Diese Person wurde nicht gefunden.")
}

// ---- /me -----------------------------------------------------------------------------------

async fn get_me(State(state): State<Arc<AppState>>, AuthUser(claims): AuthUser) -> Result<Json<Me>, ApiError> {
    Ok(Json(me(&state.db, &claims.sub).await?))
}

#[derive(Deserialize)]
struct PatchMe {
    #[serde(default, with = "double_option")]
    display_name: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    bio: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    accent_color: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    pronouns: Option<Option<String>>,
    // Cosmetics: ids from the allow-lists in lumen-protocol, colors #rrggbb.
    #[serde(default, with = "double_option")]
    avatar_decoration: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    profile_effect: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    nameplate: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    profile_frame: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    name_font: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    name_effect: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    name_color: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    name_color2: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    theme_primary: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    theme_secondary: Option<Option<String>>,
    /// "Lesebestätigungen senden" (absent = unchanged).
    #[serde(default)]
    read_receipts: Option<bool>,
}

/// Trims, strips control characters and maps empty to `None`.
fn clean_text(raw: Option<String>, keep_newlines: bool) -> Option<String> {
    let s: String = raw?
        .chars()
        .filter(|c| !c.is_control() || (keep_newlines && *c == '\n'))
        .collect();
    let s = s.trim();
    (!s.is_empty()).then(|| s.to_owned())
}

fn valid_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

type Patch = Option<Option<String>>;

/// A cosmetic id: absent stays absent, null/empty clears, anything else must be in `allowed`.
fn pick_id(raw: Patch, allowed: &[&str], code: &'static str) -> Result<Patch, ApiError> {
    let v = raw.map(|v| clean_text(v, false));
    if v.as_ref().is_some_and(|v| v.as_deref().is_some_and(|s| !allowed.contains(&s))) {
        return Err(ApiError::bad_request(code, "Diese Profil-Deko gibt es nicht."));
    }
    Ok(v)
}

/// A name effect: one color style, one `fx-…` text effect, or both as "style+fx-…".
fn pick_name_effect(raw: Patch) -> Result<Patch, ApiError> {
    let v = raw.map(|v| clean_text(v, false));
    let ok = |s: &str| match s.split_once('+') {
        Some((style, fx)) => !style.starts_with("fx-") && fx.starts_with("fx-") && NAME_EFFECTS.contains(&style) && NAME_EFFECTS.contains(&fx),
        None => NAME_EFFECTS.contains(&s),
    };
    if v.as_ref().is_some_and(|v| v.as_deref().is_some_and(|s| !ok(s))) {
        return Err(ApiError::bad_request("invalid_name_effect", "Diese Profil-Deko gibt es nicht."));
    }
    Ok(v)
}

/// A `#rrggbb` color, stored lowercase.
fn pick_color(raw: Patch, code: &'static str) -> Result<Patch, ApiError> {
    let v = raw.map(|v| clean_text(v, false).map(|s| s.to_ascii_lowercase()));
    if v.as_ref().is_some_and(|v| v.as_deref().is_some_and(|s| !valid_color(s))) {
        return Err(ApiError::bad_request(code, "Farben müssen im Format #rrggbb angegeben werden."));
    }
    Ok(v)
}

async fn patch_me(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    ApiJson(req): ApiJson<PatchMe>,
) -> Result<Json<Me>, ApiError> {
    // Validate everything before writing anything.
    let display_name = req.display_name.map(|v| clean_text(v, false));
    if display_name.as_ref().is_some_and(|v| v.as_ref().is_some_and(|s| s.chars().count() > MAX_DISPLAY_NAME_LEN)) {
        return Err(ApiError::bad_request(
            "invalid_display_name",
            "Der Anzeigename darf höchstens 32 Zeichen lang sein.",
        ));
    }
    let bio = req.bio.map(|v| clean_text(v, true));
    if bio.as_ref().is_some_and(|v| v.as_ref().is_some_and(|s| s.chars().count() > MAX_BIO_LEN)) {
        return Err(ApiError::bad_request("invalid_bio", "Die Bio darf höchstens 190 Zeichen lang sein."));
    }
    let accent_color = req.accent_color.map(|v| clean_text(v, false).map(|s| s.to_ascii_lowercase()));
    if accent_color.as_ref().is_some_and(|v| v.as_deref().is_some_and(|s| !valid_color(s))) {
        return Err(ApiError::bad_request(
            "invalid_accent_color",
            "Die Akzentfarbe muss im Format #rrggbb angegeben werden.",
        ));
    }
    let pronouns = req.pronouns.map(|v| clean_text(v, false));
    if pronouns.as_ref().is_some_and(|v| v.as_ref().is_some_and(|s| s.chars().count() > MAX_PRONOUNS_LEN)) {
        return Err(ApiError::bad_request("invalid_pronouns", "Die Pronomen dürfen höchstens 40 Zeichen lang sein."));
    }
    let cosmetics = [
        ("avatar_decoration", pick_id(req.avatar_decoration, AVATAR_DECORATIONS, "invalid_avatar_decoration")?),
        ("profile_effect", pick_id(req.profile_effect, PROFILE_EFFECTS, "invalid_profile_effect")?),
        ("nameplate", pick_id(req.nameplate, NAMEPLATES, "invalid_nameplate")?),
        ("profile_frame", pick_id(req.profile_frame, PROFILE_FRAMES, "invalid_profile_frame")?),
        ("name_font", pick_id(req.name_font, NAME_FONTS, "invalid_name_font")?),
        ("name_effect", pick_name_effect(req.name_effect)?),
        ("name_color", pick_color(req.name_color, "invalid_name_color")?),
        ("name_color2", pick_color(req.name_color2, "invalid_name_color")?),
        ("theme_primary", pick_color(req.theme_primary, "invalid_theme_color")?),
        ("theme_secondary", pick_color(req.theme_secondary, "invalid_theme_color")?),
    ];
    let mut tx = state.db.begin().await?;
    let basics = [("display_name", display_name), ("bio", bio), ("accent_color", accent_color), ("pronouns", pronouns)];
    for (col, value) in basics.into_iter().chain(cosmetics) {
        if let Some(v) = value {
            sqlx::query(sqlx::AssertSqlSafe(format!("UPDATE users SET {col} = ? WHERE id = ?")))
                .bind(v)
                .bind(&claims.sub)
                .execute(&mut *tx)
                .await?;
        }
    }
    let mut receipts_changed = false;
    if let Some(on) = req.read_receipts {
        receipts_changed = sqlx::query("UPDATE users SET read_receipts = ? WHERE id = ? AND read_receipts <> ?")
            .bind(on)
            .bind(&claims.sub)
            .bind(on)
            .execute(&mut *tx)
            .await?
            .rows_affected()
            > 0;
    }
    tx.commit().await?;
    if let Some(on) = req.read_receipts.filter(|_| receipts_changed) {
        crate::receipts::setting_changed(&state, &claims.sub, on).await?;
    }
    Ok(Json(broadcast_profile(&state, &claims.sub).await?))
}

// ---- media ---------------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq)]
enum MediaKind {
    Avatar,
    Banner,
}

impl MediaKind {
    fn dir(self) -> &'static str {
        match self {
            Self::Avatar => "avatars",
            Self::Banner => "banners",
        }
    }
    fn column(self) -> &'static str {
        match self {
            Self::Avatar => "avatar",
            Self::Banner => "banner",
        }
    }
    fn max_bytes(self) -> usize {
        match self {
            Self::Avatar => AVATAR_MAX_BYTES,
            Self::Banner => BANNER_MAX_BYTES,
        }
    }
}

const EXTENSIONS: [&str; 4] = ["png", "jpg", "gif", "webp"];

/// Detects the image type from its magic bytes; returns the file extension.
pub fn sniff_image(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("gif")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

fn content_type_for(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" => "image/jpeg",
        "gif" => "image/gif",
        _ => "image/webp",
    }
}

fn invalid_image() -> ApiError {
    ApiError::bad_request("invalid_image", "Die Datei ist kein unterstütztes Bild (PNG, JPEG, GIF oder WebP).")
}

async fn upload(state: &AppState, user_id: &str, kind: MediaKind, headers: &HeaderMap, body: Bytes) -> Result<Me, ApiError> {
    let declared = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
    let declared = declared.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    if !matches!(declared.as_str(), "image/png" | "image/jpeg" | "image/gif" | "image/webp") {
        return Err(ApiError::new(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media_type",
            "Nur PNG, JPEG, GIF und WebP werden unterstützt.",
        ));
    }
    if body.len() > kind.max_bytes() {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "file_too_large",
            match kind {
                MediaKind::Avatar => "Das Bild darf höchstens 8 MB groß sein.",
                MediaKind::Banner => "Das Bild darf höchstens 10 MB groß sein.",
            },
        ));
    }
    // The bytes decide the type, not the header.
    let ext = sniff_image(&body).ok_or_else(invalid_image)?;

    let dir = state.config.media_dir.join(kind.dir());
    tokio::fs::create_dir_all(&dir).await.map_err(anyhow::Error::from)?;
    for other in EXTENSIONS.iter().filter(|e| **e != ext) {
        let _ = tokio::fs::remove_file(dir.join(format!("{user_id}.{other}"))).await;
    }
    let tmp = dir.join(format!(".{user_id}.{}.tmp", uuid::Uuid::now_v7()));
    tokio::fs::write(&tmp, &body).await.map_err(anyhow::Error::from)?;
    tokio::fs::rename(&tmp, dir.join(format!("{user_id}.{ext}"))).await.map_err(anyhow::Error::from)?;

    let col = kind.column();
    sqlx::query(sqlx::AssertSqlSafe(format!("UPDATE users SET {col}_ext = ?, {col}_version = {col}_version + 1 WHERE id = ?")))
        .bind(ext)
        .bind(user_id)
        .execute(&state.db)
        .await?;
    broadcast_profile(state, user_id).await
}

async fn remove_media(state: &AppState, user_id: &str, kind: MediaKind) -> Result<Me, ApiError> {
    let dir = state.config.media_dir.join(kind.dir());
    for ext in EXTENSIONS {
        let _ = tokio::fs::remove_file(dir.join(format!("{user_id}.{ext}"))).await;
    }
    let col = kind.column();
    sqlx::query(sqlx::AssertSqlSafe(format!("UPDATE users SET {col}_ext = NULL, {col}_version = {col}_version + 1 WHERE id = ?")))
        .bind(user_id)
        .execute(&state.db)
        .await?;
    broadcast_profile(state, user_id).await
}

async fn put_avatar(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Me>, ApiError> {
    Ok(Json(upload(&state, &claims.sub, MediaKind::Avatar, &headers, body).await?))
}

async fn put_banner(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Me>, ApiError> {
    Ok(Json(upload(&state, &claims.sub, MediaKind::Banner, &headers, body).await?))
}

async fn delete_avatar(State(state): State<Arc<AppState>>, AuthUser(claims): AuthUser) -> Result<Json<Me>, ApiError> {
    Ok(Json(remove_media(&state, &claims.sub, MediaKind::Avatar).await?))
}

async fn delete_banner(State(state): State<Arc<AppState>>, AuthUser(claims): AuthUser) -> Result<Json<Me>, ApiError> {
    Ok(Json(remove_media(&state, &claims.sub, MediaKind::Banner).await?))
}

async fn serve_media(State(state): State<Arc<AppState>>, Path((kind, file)): Path<(String, String)>) -> Response {
    let not_found = || not_found("not_found", "Nicht gefunden.").into_response();
    if kind != "avatars" && kind != "banners" {
        return not_found();
    }
    // Strict `<uuid>.<ext>` so nothing outside the media directory can be addressed.
    let Some((stem, ext)) = file.rsplit_once('.') else { return not_found() };
    if uuid::Uuid::parse_str(stem).is_err() || !EXTENSIONS.contains(&ext) {
        return not_found();
    }
    let path = state.config.media_dir.join(&kind).join(format!("{stem}.{ext}"));
    match tokio::fs::read(&path).await {
        Ok(bytes) => {
            let mut res = bytes.into_response();
            let h = res.headers_mut();
            h.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type_for(ext)));
            // URLs carry `?v=<version>`, so the content behind one URL never changes.
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=31536000, immutable"));
            h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
            h.insert("cross-origin-resource-policy", HeaderValue::from_static("cross-origin"));
            res
        }
        Err(_) => not_found(),
    }
}

// ---- password & sessions -------------------------------------------------------------------

#[derive(Deserialize)]
struct ChangePassword {
    current_password: String,
    new_password: String,
}

async fn change_password(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    ApiJson(req): ApiJson<ChangePassword>,
) -> Result<StatusCode, ApiError> {
    state.limiter.hit(PASSWORD_CHANGE_PER_USER, &claims.sub)?;
    validate::new_password(&req.new_password)?;
    let row: Option<(String, String, String)> =
        sqlx::query_as("SELECT password_hash, email, username FROM users WHERE id = ?")
            .bind(&claims.sub)
            .fetch_optional(&state.db)
            .await?;
    let (hash, email, username) = row.ok_or_else(ApiError::unauthorized)?;
    if req.current_password.chars().count() > password::MAX_LEN
        || !state.passwords.verify(req.current_password, Some(hash)).await?
    {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "invalid_password",
            "Das aktuelle Passwort ist falsch.",
        ));
    }
    let new_hash = state.passwords.hash(req.new_password).await?;
    let now = now_millis();
    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE users SET password_hash = ? WHERE id = ?").bind(&new_hash).bind(&claims.sub).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM sessions WHERE user_id = ? AND id != ?")
        .bind(&claims.sub)
        .bind(&claims.sid)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let current = claims.sid.clone();
    state.hub.disconnect_sessions(&claims.sub, |sid| sid != current);
    let time = crate::mail::format_time_de(now);
    state.mailer.send("password_changed", &email, json!({ "username": username, "time": time }));
    tracing::info!(user_id = %claims.sub, "password changed; other sessions revoked");
    Ok(StatusCode::NO_CONTENT)
}

async fn list_sessions(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
) -> Result<Json<Vec<Session>>, ApiError> {
    let rows: Vec<(String, String, String, i64, i64)> = sqlx::query_as(
        "SELECT id, device_name, ip, created_at, last_used_at FROM sessions \
         WHERE user_id = ? AND expires_at > ? ORDER BY last_used_at DESC",
    )
    .bind(&claims.sub)
    .bind(now_millis())
    .fetch_all(&state.db)
    .await?;
    Ok(Json(
        rows.into_iter()
            .map(|(id, device_name, ip, created_at, last_used_at)| Session {
                current: id == claims.sid,
                id,
                device_name,
                ip,
                created_at,
                last_used_at,
            })
            .collect(),
    ))
}

async fn delete_session(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let res = sqlx::query("DELETE FROM sessions WHERE id = ? AND user_id = ?")
        .bind(&id)
        .bind(&claims.sub)
        .execute(&state.db)
        .await?;
    if res.rows_affected() == 0 {
        return Err(not_found("session_not_found", "Diese Sitzung wurde nicht gefunden."));
    }
    state.hub.disconnect_sessions(&claims.sub, |sid| sid == id);
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_other_sessions(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
) -> Result<StatusCode, ApiError> {
    sqlx::query("DELETE FROM sessions WHERE user_id = ? AND id != ?")
        .bind(&claims.sub)
        .bind(&claims.sid)
        .execute(&state.db)
        .await?;
    let current = claims.sid.clone();
    state.hub.disconnect_sessions(&claims.sub, |sid| sid != current);
    Ok(StatusCode::NO_CONTENT)
}

// ---- other users ---------------------------------------------------------------------------

async fn get_user(
    State(state): State<Arc<AppState>>,
    AuthUser(_): AuthUser,
    Path(id): Path<String>,
) -> Result<Json<PublicUser>, ApiError> {
    public_user(&state.db, &id).await?.map(Json).ok_or_else(user_not_found)
}

#[derive(Deserialize)]
struct SearchQuery {
    #[serde(default)]
    q: String,
}

async fn search(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Query(query): Query<SearchQuery>,
) -> Result<Json<Vec<PublicUser>>, ApiError> {
    let q = query.q.trim();
    if q.is_empty() || q.len() > 32 {
        return Ok(Json(vec![]));
    }
    let escaped: String = q
        .chars()
        .flat_map(|c| match c {
            '%' | '_' | '\\' => vec!['\\', c],
            c => vec![c],
        })
        .collect();
    let rows = sqlx::query_as::<_, ProfileRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {PROFILE_COLS} FROM users u \
         WHERE u.username LIKE ? ESCAPE '\\' AND u.email_verified_at IS NOT NULL AND u.id != ? \
           AND NOT EXISTS (SELECT 1 FROM relationships r WHERE r.kind = 'blocked' AND \
                ((r.user_id = ? AND r.other_id = u.id) OR (r.user_id = u.id AND r.other_id = ?))) \
         ORDER BY length(u.username), u.username LIMIT 20"
    )))
    .bind(format!("{escaped}%"))
    .bind(&claims.sub)
    .bind(&claims.sub)
    .bind(&claims.sub)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows.iter().map(ProfileRow::public).collect()))
}
