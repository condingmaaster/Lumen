//! Custom emoji and stickers per space. Anyone can use them everywhere (all extras are free);
//! only the space owner uploads, renames and deletes. Files live in
//! `<media_dir>/{emojis,stickers}/<id>.<ext>` and never change, so they are served immutable.

use std::sync::Arc;

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, patch},
};
use lumen_protocol::{
    CustomEmoji, MAX_EMOJI_BYTES, MAX_EMOJIS_PER_SPACE, MAX_STICKER_BYTES, MAX_STICKERS_PER_SPACE, ServerFrame, Sticker,
};
use serde::Deserialize;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::{
    AppState,
    error::ApiError,
    extract::{ApiJson, AuthUser},
    now_millis,
    ratelimit::EMOJI_UPLOAD_PER_USER,
    realtime::Audience,
    spaces::require_owner,
    users::{not_found, sniff_image},
};

const MAX_STICKER_EMOJI_LEN: usize = 16;

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route(
            "/spaces/{id}/emojis",
            get(list_emojis).post(create_emoji).layer(DefaultBodyLimit::max(MAX_EMOJI_BYTES + 1024)),
        )
        .route("/spaces/{id}/emojis/{eid}", patch(rename_emoji).delete(delete_emoji))
        .route(
            "/spaces/{id}/stickers",
            get(list_stickers).post(create_sticker).layer(DefaultBodyLimit::max(MAX_STICKER_BYTES + 1024)),
        )
        .route("/spaces/{id}/stickers/{sid}", patch(update_sticker).delete(delete_sticker))
        .route("/media/emojis/{file}", get(serve_emoji))
        .route("/media/stickers/{file}", get(serve_sticker))
}

// ---- loading ---------------------------------------------------------------------------------

/// (id, name, ext, animated)
type EmojiRow = (String, String, String, bool);
/// (id, name, emoji, ext, animated)
type StickerRow = (String, String, Option<String>, String, bool);

pub async fn emojis_of(db: &SqlitePool, space_id: &str) -> Result<Vec<CustomEmoji>, ApiError> {
    let rows: Vec<EmojiRow> =
        sqlx::query_as("SELECT id, name, ext, animated FROM emojis WHERE space_id = ? ORDER BY name, id")
            .bind(space_id)
            .fetch_all(db)
            .await?;
    Ok(rows
        .into_iter()
        .map(|(id, name, ext, animated)| CustomEmoji {
            url: format!("/media/emojis/{id}.{ext}"),
            id,
            space_id: space_id.to_owned(),
            name,
            animated,
        })
        .collect())
}

pub async fn stickers_of(db: &SqlitePool, space_id: &str) -> Result<Vec<Sticker>, ApiError> {
    let rows: Vec<StickerRow> =
        sqlx::query_as("SELECT id, name, emoji, ext, animated FROM stickers WHERE space_id = ? ORDER BY name, id")
            .bind(space_id)
            .fetch_all(db)
            .await?;
    Ok(rows
        .into_iter()
        .map(|(id, name, emoji, ext, animated)| Sticker {
            url: format!("/media/stickers/{id}.{ext}"),
            id,
            space_id: space_id.to_owned(),
            name,
            emoji,
            animated,
        })
        .collect())
}

/// Whether `content` is exactly one sticker marker `<sticker:id>`; returns the id.
pub fn sticker_marker(content: &str) -> Option<&str> {
    let id = content.strip_prefix("<sticker:")?.strip_suffix('>')?;
    (Uuid::parse_str(id).is_ok_and(|u| u.to_string() == id)).then_some(id)
}

pub async fn sticker_exists(db: &SqlitePool, id: &str) -> Result<bool, ApiError> {
    let found: Option<i64> = sqlx::query_scalar("SELECT 1 FROM stickers WHERE id = ?").bind(id).fetch_optional(db).await?;
    Ok(found.is_some())
}

/// `c:<emoji id>` reaction key (syntax only).
pub fn custom_reaction_id(key: &str) -> Option<&str> {
    let id = key.strip_prefix("c:")?;
    (Uuid::parse_str(id).is_ok_and(|u| u.to_string() == id)).then_some(id)
}

pub async fn emoji_exists(db: &SqlitePool, id: &str) -> Result<bool, ApiError> {
    let found: Option<i64> = sqlx::query_scalar("SELECT 1 FROM emojis WHERE id = ?").bind(id).fetch_optional(db).await?;
    Ok(found.is_some())
}

// ---- validation ------------------------------------------------------------------------------

fn invalid_name() -> ApiError {
    ApiError::bad_request("invalid_name", "Der Name darf nur aus a–z, 0–9 und _ bestehen und muss 2 bis 32 Zeichen lang sein.")
}

fn name_taken() -> ApiError {
    ApiError::new(StatusCode::CONFLICT, "name_taken", "Diesen Namen gibt es in diesem Space schon.")
}

fn clean_name(raw: &str) -> Result<String, ApiError> {
    let name = raw.trim().to_ascii_lowercase();
    let ok = (2..=32).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
    if ok { Ok(name) } else { Err(invalid_name()) }
}

fn invalid_emoji_image() -> ApiError {
    ApiError::bad_request("invalid_image", "Die Datei ist kein unterstütztes Bild (PNG, GIF oder WebP).")
}

fn too_large(message: &'static str) -> ApiError {
    ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "file_too_large", message)
}

/// Whether the file has more than one frame (GIF, APNG, animated WebP).
fn is_animated(ext: &str, b: &[u8]) -> bool {
    let find = |needle: &[u8]| b.windows(needle.len()).any(|w| w == needle);
    match ext {
        "gif" => b.windows(3).filter(|w| w == b"\x21\xF9\x04").count() > 1,
        "webp" => find(b"ANIM"),
        // The animation control chunk comes before the first image data.
        "png" => match (b.windows(4).position(|w| w == b"acTL"), b.windows(4).position(|w| w == b"IDAT")) {
            (Some(a), Some(d)) => a < d,
            _ => false,
        },
        _ => false,
    }
}

/// Image bytes of an upload: type from the magic bytes (never the header), size checked.
fn image_of(body: &Bytes, max: usize, too_big: &'static str) -> Result<(&'static str, bool), ApiError> {
    if body.len() > max {
        return Err(too_large(too_big));
    }
    let ext = sniff_image(body).ok_or_else(invalid_emoji_image)?;
    if ext == "jpg" {
        return Err(invalid_emoji_image());
    }
    Ok((ext, is_animated(ext, body)))
}

async fn write_file(state: &AppState, dir: &str, id: &str, ext: &str, body: &[u8]) -> Result<(), ApiError> {
    let dir = state.config.media_dir.join(dir);
    tokio::fs::create_dir_all(&dir).await.map_err(anyhow::Error::from)?;
    let tmp = dir.join(format!(".{id}.tmp"));
    tokio::fs::write(&tmp, body).await.map_err(anyhow::Error::from)?;
    tokio::fs::rename(&tmp, dir.join(format!("{id}.{ext}"))).await.map_err(anyhow::Error::from)?;
    Ok(())
}

async fn remove_file(state: &AppState, dir: &str, id: &str, ext: &str) {
    let _ = tokio::fs::remove_file(state.config.media_dir.join(dir).join(format!("{id}.{ext}"))).await;
}

fn is_unique_violation(e: &sqlx::Error) -> bool {
    e.as_database_error().is_some_and(|d| d.is_unique_violation())
}

// ---- emoji -----------------------------------------------------------------------------------

#[derive(Deserialize)]
struct NameQuery {
    name: String,
    /// Stickers only.
    #[serde(default)]
    emoji: Option<String>,
}

#[derive(Deserialize)]
struct Rename {
    #[serde(default)]
    name: Option<String>,
    /// Stickers only: `Some("")` clears the related emoji.
    #[serde(default)]
    emoji: Option<String>,
}

async fn publish_emojis(state: &AppState, space_id: &str) -> Result<Vec<CustomEmoji>, ApiError> {
    let emojis = emojis_of(&state.db, space_id).await?;
    state.hub.send(&Audience::All, &ServerFrame::EmojiUpdate { space_id: space_id.to_owned(), emojis: emojis.clone() });
    Ok(emojis)
}

async fn publish_stickers(state: &AppState, space_id: &str) -> Result<Vec<Sticker>, ApiError> {
    let stickers = stickers_of(&state.db, space_id).await?;
    state.hub.send(&Audience::All, &ServerFrame::StickerUpdate { space_id: space_id.to_owned(), stickers: stickers.clone() });
    Ok(stickers)
}

async fn list_emojis(
    State(state): State<Arc<AppState>>,
    AuthUser(_): AuthUser,
    Path(space_id): Path<String>,
) -> Result<Json<Vec<CustomEmoji>>, ApiError> {
    Ok(Json(emojis_of(&state.db, &space_id).await?))
}

async fn create_emoji(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(space_id): Path<String>,
    Query(q): Query<NameQuery>,
    body: Bytes,
) -> Result<(StatusCode, Json<CustomEmoji>), ApiError> {
    require_owner(&state.db, &space_id, &claims.sub).await?;
    state.limiter.hit(EMOJI_UPLOAD_PER_USER, &claims.sub)?;
    let name = clean_name(&q.name)?;
    let (ext, animated) = image_of(&body, MAX_EMOJI_BYTES, "Ein Emoji darf höchstens 256 KB groß sein.")?;
    let id = Uuid::now_v7().to_string();
    // The row first: the unique name decides races, and a file without a row is never served.
    // The cap is part of the INSERT, so parallel uploads cannot all pass a separate count.
    let inserted = sqlx::query(
        "INSERT INTO emojis (id, space_id, name, ext, animated, created_by, created_at) \
         SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM emojis WHERE space_id = ?) < ?",
    )
    .bind(&id)
    .bind(&space_id)
    .bind(&name)
    .bind(ext)
    .bind(animated)
    .bind(&claims.sub)
    .bind(now_millis())
    .bind(&space_id)
    .bind(MAX_EMOJIS_PER_SPACE as i64)
    .execute(&state.db)
    .await
    .map_err(|e| if is_unique_violation(&e) { name_taken() } else { e.into() })?;
    if inserted.rows_affected() == 0 {
        return Err(ApiError::bad_request("too_many_emojis", "Ein Space hat höchstens 100 eigene Emojis."));
    }
    if let Err(e) = write_file(&state, "emojis", &id, ext, &body).await {
        sqlx::query("DELETE FROM emojis WHERE id = ?").bind(&id).execute(&state.db).await?;
        return Err(e);
    }
    let emojis = publish_emojis(&state, &space_id).await?;
    let created = emojis.into_iter().find(|e| e.id == id).ok_or_else(ApiError::internal)?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn rename_emoji(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((space_id, eid)): Path<(String, String)>,
    ApiJson(req): ApiJson<Rename>,
) -> Result<Json<Vec<CustomEmoji>>, ApiError> {
    require_owner(&state.db, &space_id, &claims.sub).await?;
    let name = clean_name(req.name.as_deref().unwrap_or_default())?;
    let done = sqlx::query("UPDATE emojis SET name = ? WHERE id = ? AND space_id = ?")
        .bind(&name)
        .bind(&eid)
        .bind(&space_id)
        .execute(&state.db)
        .await
        .map_err(|e| if is_unique_violation(&e) { name_taken() } else { e.into() })?;
    if done.rows_affected() == 0 {
        return Err(not_found("emoji_not_found", "Dieses Emoji gibt es nicht."));
    }
    Ok(Json(publish_emojis(&state, &space_id).await?))
}

async fn delete_emoji(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((space_id, eid)): Path<(String, String)>,
) -> Result<Json<Vec<CustomEmoji>>, ApiError> {
    require_owner(&state.db, &space_id, &claims.sub).await?;
    let ext: Option<String> = sqlx::query_scalar("DELETE FROM emojis WHERE id = ? AND space_id = ? RETURNING ext")
        .bind(&eid)
        .bind(&space_id)
        .fetch_optional(&state.db)
        .await?;
    let Some(ext) = ext else { return Err(not_found("emoji_not_found", "Dieses Emoji gibt es nicht.")) };
    remove_file(&state, "emojis", &eid, &ext).await;
    Ok(Json(publish_emojis(&state, &space_id).await?))
}

// ---- stickers --------------------------------------------------------------------------------

/// `None` = no related emoji. Anything with letters, digits or spaces is not an emoji.
fn clean_sticker_emoji(raw: &str) -> Result<Option<String>, ApiError> {
    let e = raw.trim();
    if e.is_empty() {
        return Ok(None);
    }
    let bad = e.chars().count() > MAX_STICKER_EMOJI_LEN
        || e.is_ascii()
        || e.chars().any(|c| c.is_whitespace() || c.is_control() || c.is_alphanumeric());
    if bad {
        return Err(ApiError::bad_request("invalid_emoji", "Das ist kein gültiges Emoji."));
    }
    Ok(Some(e.to_owned()))
}

async fn list_stickers(
    State(state): State<Arc<AppState>>,
    AuthUser(_): AuthUser,
    Path(space_id): Path<String>,
) -> Result<Json<Vec<Sticker>>, ApiError> {
    Ok(Json(stickers_of(&state.db, &space_id).await?))
}

async fn create_sticker(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(space_id): Path<String>,
    Query(q): Query<NameQuery>,
    body: Bytes,
) -> Result<(StatusCode, Json<Sticker>), ApiError> {
    require_owner(&state.db, &space_id, &claims.sub).await?;
    state.limiter.hit(EMOJI_UPLOAD_PER_USER, &claims.sub)?;
    let name = clean_name(&q.name)?;
    let emoji = clean_sticker_emoji(q.emoji.as_deref().unwrap_or_default())?;
    let (ext, animated) = image_of(&body, MAX_STICKER_BYTES, "Ein Sticker darf höchstens 512 KB groß sein.")?;
    let id = Uuid::now_v7().to_string();
    let inserted = sqlx::query(
        "INSERT INTO stickers (id, space_id, name, emoji, ext, animated, created_by, created_at) \
         SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM stickers WHERE space_id = ?) < ?",
    )
    .bind(&id)
    .bind(&space_id)
    .bind(&name)
    .bind(&emoji)
    .bind(ext)
    .bind(animated)
    .bind(&claims.sub)
    .bind(now_millis())
    .bind(&space_id)
    .bind(MAX_STICKERS_PER_SPACE as i64)
    .execute(&state.db)
    .await
    .map_err(|e| if is_unique_violation(&e) { name_taken() } else { e.into() })?;
    if inserted.rows_affected() == 0 {
        return Err(ApiError::bad_request("too_many_stickers", "Ein Space hat höchstens 60 Sticker."));
    }
    if let Err(e) = write_file(&state, "stickers", &id, ext, &body).await {
        sqlx::query("DELETE FROM stickers WHERE id = ?").bind(&id).execute(&state.db).await?;
        return Err(e);
    }
    let stickers = publish_stickers(&state, &space_id).await?;
    let created = stickers.into_iter().find(|s| s.id == id).ok_or_else(ApiError::internal)?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn update_sticker(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((space_id, sid)): Path<(String, String)>,
    ApiJson(req): ApiJson<Rename>,
) -> Result<Json<Vec<Sticker>>, ApiError> {
    require_owner(&state.db, &space_id, &claims.sub).await?;
    let exists: Option<i64> = sqlx::query_scalar("SELECT 1 FROM stickers WHERE id = ? AND space_id = ?")
        .bind(&sid)
        .bind(&space_id)
        .fetch_optional(&state.db)
        .await?;
    if exists.is_none() {
        return Err(not_found("sticker_not_found", "Diesen Sticker gibt es nicht."));
    }
    // Both checked first: a bad emoji must not leave the new name saved but never announced.
    let name = req.name.as_deref().map(clean_name).transpose()?;
    let emoji = req.emoji.as_deref().map(clean_sticker_emoji).transpose()?;
    if let Some(name) = name {
        sqlx::query("UPDATE stickers SET name = ? WHERE id = ?")
            .bind(name)
            .bind(&sid)
            .execute(&state.db)
            .await
            .map_err(|e| if is_unique_violation(&e) { name_taken() } else { e.into() })?;
    }
    if let Some(emoji) = emoji {
        sqlx::query("UPDATE stickers SET emoji = ? WHERE id = ?")
            .bind(emoji)
            .bind(&sid)
            .execute(&state.db)
            .await?;
    }
    Ok(Json(publish_stickers(&state, &space_id).await?))
}

async fn delete_sticker(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((space_id, sid)): Path<(String, String)>,
) -> Result<Json<Vec<Sticker>>, ApiError> {
    require_owner(&state.db, &space_id, &claims.sub).await?;
    let ext: Option<String> = sqlx::query_scalar("DELETE FROM stickers WHERE id = ? AND space_id = ? RETURNING ext")
        .bind(&sid)
        .bind(&space_id)
        .fetch_optional(&state.db)
        .await?;
    let Some(ext) = ext else { return Err(not_found("sticker_not_found", "Diesen Sticker gibt es nicht.")) };
    remove_file(&state, "stickers", &sid, &ext).await;
    Ok(Json(publish_stickers(&state, &space_id).await?))
}

// ---- serving ---------------------------------------------------------------------------------

async fn serve(state: &AppState, dir: &str, file: &str) -> Response {
    let missing = || not_found("not_found", "Nicht gefunden.").into_response();
    // Strict `<uuid>.<ext>` so nothing outside the media directory can be addressed.
    let Some((stem, ext)) = file.rsplit_once('.') else { return missing() };
    let content_type = match ext {
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return missing(),
    };
    if Uuid::parse_str(stem).is_err() {
        return missing();
    }
    match tokio::fs::read(state.config.media_dir.join(dir).join(format!("{stem}.{ext}"))).await {
        Ok(bytes) => {
            let mut res = bytes.into_response();
            let h: &mut HeaderMap = res.headers_mut();
            h.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=31536000, immutable"));
            h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
            h.insert("cross-origin-resource-policy", HeaderValue::from_static("cross-origin"));
            res
        }
        Err(_) => missing(),
    }
}

async fn serve_emoji(State(state): State<Arc<AppState>>, Path(file): Path<String>) -> Response {
    serve(&state, "emojis", &file).await
}

async fn serve_sticker(State(state): State<Arc<AppState>>, Path(file): Path<String>) -> Response {
    serve(&state, "stickers", &file).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_markers() {
        assert_eq!(clean_name(" Party_Parrot ").unwrap(), "party_parrot");
        assert!(clean_name("a").is_err());
        assert!(clean_name("mit-bindestrich").is_err());
        assert!(clean_name(&"x".repeat(33)).is_err());
        let id = "0190a000-0000-7000-8000-000000000001";
        assert_eq!(sticker_marker(&format!("<sticker:{id}>")), Some(id));
        assert_eq!(sticker_marker(&format!("<sticker:{id}> hi")), None);
        assert_eq!(custom_reaction_id(&format!("c:{id}")), Some(id));
        assert_eq!(custom_reaction_id("c:../etc"), None);
    }

    #[test]
    fn animation_detection() {
        let png = b"\x89PNG\r\n\x1a\n\0\0\0\x08acTL\0\0\0\x01\0\0\0\0IDAT";
        assert!(is_animated("png", png));
        assert!(!is_animated("png", b"\x89PNG\r\n\x1a\n\0\0\0\rIHDRIDAT"));
        assert!(is_animated("webp", b"RIFF\0\0\0\0WEBPVP8XANIM"));
        assert!(!is_animated("webp", b"RIFF\0\0\0\0WEBPVP8 "));
    }
}
