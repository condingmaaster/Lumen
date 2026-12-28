//! Soundboard: per-space audio clips, the personal join sound and playing sounds in voice.
//!
//! The server only stores and relays; every client plays a `soundboard_play` frame locally, so
//! sounds are never mixed into anybody's microphone track.

use std::sync::Arc;

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, patch},
};
use lumen_protocol::{
    DEFAULT_SOUND_IDS, MAX_SOUND_BYTES, MAX_SOUND_MS, MAX_SOUND_NAME_LEN, MAX_SOUNDS_PER_SPACE, ServerFrame, Sound,
    double_option,
};
use serde::Deserialize;
use serde_json::json;
use sqlx::SqlitePool;

use crate::{
    AppState,
    error::ApiError,
    extract::{ApiJson, AuthUser},
    now_millis,
    ratelimit::{EMOJI_UPLOAD_PER_USER, SOUNDBOARD_JOIN_PER_USER, SOUNDBOARD_PLAY_PER_USER},
    realtime::Audience,
    spaces,
};

const EXTENSIONS: [&str; 3] = ["mp3", "ogg", "wav"];
const MAX_EMOJI_CHARS: usize = 16;

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route(
            "/spaces/{id}/sounds",
            get(list_sounds).post(create_sound).layer(DefaultBodyLimit::max(MAX_SOUND_BYTES + 1024)),
        )
        .route("/spaces/{id}/sounds/{sid}", patch(update_sound).delete(delete_sound))
        .route("/sounds/{file}", get(serve_sound))
        .route("/me/join-sound", get(get_join_sound).put(put_join_sound))
}

#[derive(sqlx::FromRow)]
struct SoundRow {
    id: String,
    space_id: String,
    name: String,
    emoji: Option<String>,
    volume: i64,
    ext: String,
    duration_ms: i64,
    created_by: Option<String>,
    created_at: i64,
}

const COLS: &str = "id, space_id, name, emoji, volume, ext, duration_ms, created_by, created_at";

impl From<SoundRow> for Sound {
    fn from(r: SoundRow) -> Self {
        Self {
            url: format!("/sounds/{}.{}", r.id, r.ext),
            id: r.id,
            space_id: r.space_id,
            name: r.name,
            emoji: r.emoji,
            volume: r.volume.clamp(0, 100) as u8,
            duration_ms: r.duration_ms.max(0) as u32,
            created_by: r.created_by,
            created_at: r.created_at,
        }
    }
}

async fn sounds_of(db: &SqlitePool, space_id: &str) -> Result<Vec<Sound>, ApiError> {
    let rows: Vec<SoundRow> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {COLS} FROM soundboard_sounds WHERE space_id = ? ORDER BY created_at, id"
    )))
    .bind(space_id)
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().map(Sound::from).collect())
}

async fn publish(state: &AppState, space_id: &str) -> Result<Vec<Sound>, ApiError> {
    let sounds = sounds_of(&state.db, space_id).await?;
    state.hub.send(&Audience::All, &ServerFrame::SoundboardUpdate { space_id: space_id.to_owned(), sounds: sounds.clone() });
    Ok(sounds)
}

fn sound_name(raw: &str) -> Result<String, ApiError> {
    let n = raw.trim();
    if n.is_empty() || n.chars().count() > MAX_SOUND_NAME_LEN || n.chars().any(char::is_control) {
        return Err(ApiError::bad_request("invalid_name", "Der Name muss 1–32 Zeichen lang sein."));
    }
    Ok(n.to_owned())
}

fn sound_emoji(raw: Option<&str>) -> Result<Option<String>, ApiError> {
    let e = raw.map(str::trim).filter(|e| !e.is_empty());
    match e {
        Some(e) if e.chars().count() > MAX_EMOJI_CHARS || e.chars().any(char::is_control) => {
            Err(ApiError::bad_request("invalid_emoji", "Das Emoji ist ungültig."))
        }
        e => Ok(e.map(str::to_owned)),
    }
}

fn sound_volume(v: i64) -> Result<u8, ApiError> {
    u8::try_from(v)
        .ok()
        .filter(|v| *v <= 100)
        .ok_or_else(|| ApiError::bad_request("invalid_volume", "Die Lautstärke muss zwischen 0 und 100 liegen."))
}

/// The bytes decide the type (MP3, OGG or WAV), not the declared content type.
fn sniff_audio(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(b"OggS") {
        Some("ogg")
    } else if b.len() >= 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WAVE" {
        Some("wav")
    } else if b.starts_with(b"ID3") || (b.len() >= 2 && b[0] == 0xFF && b[1] & 0xE0 == 0xE0 && (b[1] >> 1) & 3 != 0) {
        Some("mp3")
    } else {
        None
    }
}

fn content_type_for(ext: &str) -> &'static str {
    match ext {
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        _ => "audio/mpeg",
    }
}

fn not_found() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "sound_not_found", "Dieser Sound wurde nicht gefunden.")
}

async fn list_sounds(
    State(state): State<Arc<AppState>>,
    AuthUser(_): AuthUser,
    Path(space_id): Path<String>,
) -> Result<Json<Vec<Sound>>, ApiError> {
    Ok(Json(sounds_of(&state.db, &space_id).await?))
}

#[derive(Deserialize)]
struct CreateQuery {
    name: String,
    emoji: Option<String>,
    volume: Option<i64>,
    duration_ms: u32,
}

/// `POST /spaces/{id}/sounds?name=…&emoji=…&volume=…&duration_ms=…` with the raw audio file as body.
/// Returns the space's whole soundboard.
async fn create_sound(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(space_id): Path<String>,
    Query(q): Query<CreateQuery>,
    body: Bytes,
) -> Result<(StatusCode, Json<Vec<Sound>>), ApiError> {
    spaces::require_owner(&state.db, &space_id, &claims.sub).await?;
    state.limiter.hit(EMOJI_UPLOAD_PER_USER, &claims.sub)?;
    let name = sound_name(&q.name)?;
    let emoji = sound_emoji(q.emoji.as_deref())?;
    let volume = sound_volume(q.volume.unwrap_or(100))?;
    if body.is_empty() || body.len() > MAX_SOUND_BYTES {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "file_too_large",
            "Ein Sound darf höchstens 512 KB groß sein.",
        ));
    }
    if q.duration_ms == 0 || q.duration_ms > MAX_SOUND_MS {
        return Err(ApiError::bad_request("sound_too_long", "Ein Sound darf höchstens 5,2 Sekunden lang sein."));
    }
    let ext = sniff_audio(&body)
        .ok_or_else(|| ApiError::bad_request("invalid_audio", "Die Datei ist kein unterstütztes Audio (MP3, OGG oder WAV)."))?;

    let id = uuid::Uuid::now_v7().to_string();
    let dir = state.config.media_dir.join("sounds");
    tokio::fs::create_dir_all(&dir).await.map_err(anyhow::Error::from)?;
    let tmp = dir.join(format!(".{id}.tmp"));
    tokio::fs::write(&tmp, &body).await.map_err(anyhow::Error::from)?;
    tokio::fs::rename(&tmp, dir.join(format!("{id}.{ext}"))).await.map_err(anyhow::Error::from)?;
    // The cap is part of the INSERT, so parallel uploads cannot all pass a separate count.
    let res = sqlx::query(
        "INSERT INTO soundboard_sounds (id, space_id, name, emoji, volume, ext, duration_ms, created_by, created_at) \
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM soundboard_sounds WHERE space_id = ?) < ?",
    )
    .bind(&id)
    .bind(&space_id)
    .bind(&name)
    .bind(&emoji)
    .bind(i64::from(volume))
    .bind(ext)
    .bind(i64::from(q.duration_ms))
    .bind(&claims.sub)
    .bind(now_millis())
    .bind(&space_id)
    .bind(MAX_SOUNDS_PER_SPACE as i64)
    .execute(&state.db)
    .await;
    match res {
        Ok(r) if r.rows_affected() == 0 => {
            let _ = tokio::fs::remove_file(dir.join(format!("{id}.{ext}"))).await;
            return Err(ApiError::bad_request("too_many_sounds", "Das Soundboard ist voll (höchstens 48 Sounds)."));
        }
        Ok(_) => {}
        Err(e) => {
            let _ = tokio::fs::remove_file(dir.join(format!("{id}.{ext}"))).await;
            return Err(e.into());
        }
    }
    Ok((StatusCode::CREATED, Json(publish(&state, &space_id).await?)))
}

#[derive(Deserialize)]
struct UpdateSound {
    name: Option<String>,
    #[serde(default, with = "double_option")]
    emoji: Option<Option<String>>,
    volume: Option<i64>,
}

async fn update_sound(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((space_id, sound_id)): Path<(String, String)>,
    ApiJson(req): ApiJson<UpdateSound>,
) -> Result<Json<Vec<Sound>>, ApiError> {
    spaces::require_owner(&state.db, &space_id, &claims.sub).await?;
    let row: Option<SoundRow> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {COLS} FROM soundboard_sounds WHERE id = ? AND space_id = ?"
    )))
    .bind(&sound_id)
    .bind(&space_id)
    .fetch_optional(&state.db)
    .await?;
    let row = row.ok_or_else(not_found)?;
    let name = match &req.name {
        Some(n) => sound_name(n)?,
        None => row.name,
    };
    let emoji = match &req.emoji {
        Some(e) => sound_emoji(e.as_deref())?,
        None => row.emoji,
    };
    let volume = match req.volume {
        Some(v) => i64::from(sound_volume(v)?),
        None => row.volume,
    };
    sqlx::query("UPDATE soundboard_sounds SET name = ?, emoji = ?, volume = ? WHERE id = ?")
        .bind(name)
        .bind(emoji)
        .bind(volume)
        .bind(&sound_id)
        .execute(&state.db)
        .await?;
    Ok(Json(publish(&state, &space_id).await?))
}

async fn delete_sound(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((space_id, sound_id)): Path<(String, String)>,
) -> Result<Json<Vec<Sound>>, ApiError> {
    spaces::require_owner(&state.db, &space_id, &claims.sub).await?;
    let ext: Option<String> = sqlx::query_scalar("SELECT ext FROM soundboard_sounds WHERE id = ? AND space_id = ?")
        .bind(&sound_id)
        .bind(&space_id)
        .fetch_optional(&state.db)
        .await?;
    let ext = ext.ok_or_else(not_found)?;
    sqlx::query("DELETE FROM soundboard_sounds WHERE id = ?").bind(&sound_id).execute(&state.db).await?;
    // Join sounds pointing at it fall back to "none".
    sqlx::query("UPDATE users SET join_sound = NULL WHERE join_sound = ?").bind(&sound_id).execute(&state.db).await?;
    let _ = tokio::fs::remove_file(state.config.media_dir.join("sounds").join(format!("{sound_id}.{ext}"))).await;
    Ok(Json(publish(&state, &space_id).await?))
}

async fn serve_sound(State(state): State<Arc<AppState>>, Path(file): Path<String>) -> Response {
    let missing = || not_found().into_response();
    // Strict `<uuid>.<ext>` so nothing outside the sounds directory can be addressed.
    let Some((stem, ext)) = file.rsplit_once('.') else { return missing() };
    if uuid::Uuid::parse_str(stem).is_err() || !EXTENSIONS.contains(&ext) {
        return missing();
    }
    match tokio::fs::read(state.config.media_dir.join("sounds").join(format!("{stem}.{ext}"))).await {
        Ok(bytes) => {
            let mut res = bytes.into_response();
            let h = res.headers_mut();
            h.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type_for(ext)));
            // The id is part of the URL and the content behind it never changes.
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=31536000, immutable"));
            h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
            h.insert("cross-origin-resource-policy", HeaderValue::from_static("cross-origin"));
            res
        }
        Err(_) => missing(),
    }
}

// ---- join sound ----------------------------------------------------------------------------

async fn get_join_sound(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
) -> Result<Json<serde_json::Value>, ApiError> {
    let sound: Option<Option<String>> =
        sqlx::query_scalar("SELECT join_sound FROM users WHERE id = ?").bind(&claims.sub).fetch_optional(&state.db).await?;
    Ok(Json(json!({ "join_sound": sound.flatten() })))
}

#[derive(Deserialize)]
struct PutJoinSound {
    join_sound: Option<String>,
}

async fn put_join_sound(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    ApiJson(req): ApiJson<PutJoinSound>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if let Some(id) = &req.join_sound
        && !DEFAULT_SOUND_IDS.contains(&id.as_str())
        && !sound_exists(&state.db, id).await?
    {
        return Err(not_found());
    }
    sqlx::query("UPDATE users SET join_sound = ? WHERE id = ?").bind(&req.join_sound).bind(&claims.sub).execute(&state.db).await?;
    Ok(Json(json!({ "join_sound": req.join_sound })))
}

async fn sound_exists(db: &SqlitePool, id: &str) -> Result<bool, ApiError> {
    let hit: Option<i64> = sqlx::query_scalar("SELECT 1 FROM soundboard_sounds WHERE id = ?").bind(id).fetch_optional(db).await?;
    Ok(hit.is_some())
}

// ---- playing -------------------------------------------------------------------------------

/// A user in a voice channel plays a sound: everyone connected to that channel plays it locally.
/// Plays over the rate limit are dropped silently.
pub async fn play(state: &AppState, user: &str, channel_id: &str, sound_id: &str) -> Result<(), ApiError> {
    let Some(members) = state.hub.voice_peers(user, channel_id) else {
        return Err(ApiError::bad_request("not_in_voice", "Du bist in diesem Sprachkanal nicht verbunden."));
    };
    if state.limiter.hit(SOUNDBOARD_PLAY_PER_USER, user).is_err() {
        return Ok(());
    }
    if !DEFAULT_SOUND_IDS.contains(&sound_id) && !sound_exists(&state.db, sound_id).await? {
        return Err(not_found());
    }
    state.hub.send(
        &Audience::Users(members),
        &ServerFrame::SoundboardPlay { channel_id: channel_id.to_owned(), sound_id: sound_id.to_owned(), user_id: user.to_owned() },
    );
    Ok(())
}

/// Called when a user newly joined a voice channel: plays their join sound for the others.
/// Has its own, slower limit (so a join does not eat the first manual play): hopping between
/// channels cannot spam, a limited join sound is skipped and the join itself still works.
pub async fn play_join_sound(state: &AppState, user: &str, channel_id: &str) {
    let sound: Result<Option<Option<String>>, _> =
        sqlx::query_scalar("SELECT join_sound FROM users WHERE id = ?").bind(user).fetch_optional(&state.db).await;
    let Ok(Some(Some(sound_id))) = sound else { return };
    let Some(members) = state.hub.voice_peers(user, channel_id) else { return };
    if state.limiter.hit(SOUNDBOARD_JOIN_PER_USER, user).is_err() {
        return;
    }
    let others = members.into_iter().filter(|m| m != user).collect();
    state.hub.send(
        &Audience::Users(others),
        &ServerFrame::SoundboardPlay { channel_id: channel_id.to_owned(), sound_id, user_id: user.to_owned() },
    );
}
