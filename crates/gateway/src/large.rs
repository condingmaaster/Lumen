//! Large files: attachments above the normal 100 MB cap, up to 5 GB (see [`LargeFileConfig`]).
//!
//! - Uploaded in chunks (`POST /channels/{id}/uploads`, `PUT /uploads/{id}?offset=`,
//!   `POST /uploads/{id}/finish`), written straight to `<media>/attachments/partial/<session>`, never
//!   held in memory as a whole. Every chunk carries its SHA-256; `finish` re-reads the assembled file,
//!   checks size and every chunk hash and stores the SHA-256 of the whole file. An interrupted upload
//!   resumes from `GET /uploads/{id}` (`received`); sessions idle for an hour are dropped.
//! - Stored for [`LargeFileConfig::ttl_ms`] (24 h) at most, then the sweep deletes the file; serving and
//!   sending check `expires_at` themselves, so a late sweep never extends that.
//! - Own per-user limits: files stored at once (deleting one frees the slot) and bytes per rolling
//!   24 h (not refunded by deleting). They never count against the normal 1 GB attachment quota.
//!   Uploads are refused when the media disk would drop below the free-space reserve.
//! - Downloaded through a per-user token link (`POST /attachments/{id}/download`) with Range support.
//!   A download that reached the last byte counts as delivered; once every recipient has it the file
//!   is deleted, like normal attachments.
//!
//! [`LargeFileConfig`]: crate::config::LargeFileConfig

use std::{
    io::SeekFrom,
    path::{Path as FsPath, PathBuf},
    sync::Arc,
};

use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use lumen_protocol::{Attachment, ServerFrame};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use uuid::Uuid;

use crate::{
    AppState,
    attachments::{COLS, Row, UploadSlot, url_for},
    error::ApiError,
    extract::{ApiJson, AuthUser},
    messages::writable,
    now_millis,
    ratelimit::ATTACHMENT_PER_USER,
    spaces,
    users::not_found,
};

/// Size of every chunk but the last. Far below the reverse proxy's ~100 MB body limit.
pub const CHUNK_SIZE: i64 = 8 * 1024 * 1024;
/// Upload sessions without progress for this long are dropped with their partial file.
pub const SESSION_IDLE_MS: i64 = 60 * 60 * 1000;
/// The rolling window of the daily byte budget.
pub const BUDGET_WINDOW_MS: i64 = 24 * 60 * 60 * 1000;
/// Read size when streaming a download.
const READ_BUF: usize = 256 * 1024;

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/channels/{id}/uploads", post(start))
        .route(
            "/uploads/{id}",
            get(status).put(chunk).delete(cancel).layer(DefaultBodyLimit::max(CHUNK_SIZE as usize + 1024)),
        )
        .route("/uploads/{id}/finish", post(finish))
        .route("/attachments/large", get(mine))
        .route("/attachments/{id}", axum::routing::delete(remove))
        .route("/attachments/{id}/download", post(download_link))
}

fn partial_dir(state: &AppState) -> PathBuf {
    state.config.media_dir.join("attachments").join("partial")
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Free bytes for unprivileged writers on the filesystem holding `path` (`None` if unknown).
#[cfg(unix)]
pub fn free_bytes(path: &FsPath) -> Option<i64> {
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    // SAFETY: `c` is a valid NUL-terminated path and `st` a properly sized out-parameter.
    let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c.as_ptr(), &mut st) } != 0 {
        return None;
    }
    #[allow(clippy::unnecessary_cast)]
    Some((st.f_bavail as u64).saturating_mul(st.f_frsize as u64).min(i64::MAX as u64) as i64)
}

#[cfg(not(unix))]
pub fn free_bytes(_path: &FsPath) -> Option<i64> {
    None
}

/// An error with a message built at runtime (limits come from the config) and extra fields.
fn error(status: StatusCode, code: &str, message: String, extra: serde_json::Value) -> Response {
    let mut body = json!({ "error": code, "message": message });
    if let (Some(b), Some(e)) = (body.as_object_mut(), extra.as_object()) {
        b.extend(e.clone());
    }
    (status, Json(body)).into_response()
}

fn gb(bytes: i64) -> String {
    let gb = bytes as f64 / (1024.0 * 1024.0 * 1024.0);
    if gb >= 1.0 { format!("{} GB", format!("{gb:.1}").trim_end_matches(".0").replace('.', ",")) } else { format!("{} MB", bytes / (1024 * 1024)) }
}

fn server_full() -> Response {
    error(
        StatusCode::INSUFFICIENT_STORAGE,
        "server_full",
        "Auf dem Lumen-Server ist gerade nicht genug Platz für diese Datei. Versuche es später noch einmal.".into(),
        json!({}),
    )
}

fn upload_not_found() -> ApiError {
    not_found("upload_not_found", "Dieser Upload ist abgelaufen. Starte ihn neu.")
}

fn busy() -> ApiError {
    ApiError::new(StatusCode::CONFLICT, "upload_busy", "Dieser Upload wird gerade schon bearbeitet.")
}

/// One request per session at a time (chunk or finish).
struct Busy<'a> {
    state: &'a AppState,
    id: String,
}

impl<'a> Busy<'a> {
    fn take(state: &'a AppState, id: &str) -> Result<Self, ApiError> {
        let mut set = state.large_busy.lock().unwrap_or_else(|e| e.into_inner());
        if !set.insert(id.to_owned()) {
            return Err(busy());
        }
        Ok(Self { state, id: id.to_owned() })
    }
}

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.state.large_busy.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.id);
    }
}

#[derive(sqlx::FromRow)]
struct Session {
    id: String,
    channel_id: String,
    filename: String,
    size: i64,
    chunk_size: i64,
    received: i64,
    chunk_hashes: String,
}

#[derive(Serialize)]
struct SessionView {
    id: String,
    size: i64,
    chunk_size: i64,
    received: i64,
}

impl From<&Session> for SessionView {
    fn from(s: &Session) -> Self {
        Self { id: s.id.clone(), size: s.size, chunk_size: s.chunk_size, received: s.received }
    }
}

async fn session(db: &SqlitePool, id: &str, user: &str) -> Result<Session, ApiError> {
    sqlx::query_as::<_, Session>(
        "SELECT id, channel_id, filename, size, chunk_size, received, chunk_hashes FROM large_uploads \
         WHERE id = ? AND user_id = ? AND finished_at IS NULL",
    )
    .bind(id)
    .bind(user)
    .fetch_optional(db)
    .await?
    .ok_or_else(upload_not_found)
}

/// Large files the user has on the server now (counting uploads in progress), for the files limit.
async fn stored_count(db: &SqlitePool, user: &str, now: i64) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT (SELECT COUNT(*) FROM attachments WHERE uploader_id = ? AND large = 1 AND file_gone_at IS NULL \
                 AND expires_at > ?) \
              + (SELECT COUNT(*) FROM large_uploads WHERE user_id = ? AND finished_at IS NULL)",
    )
    .bind(user)
    .bind(now)
    .bind(user)
    .fetch_one(db)
    .await
}

#[derive(Deserialize)]
struct StartBody {
    filename: String,
    size: i64,
}

/// `POST /channels/{id}/uploads` `{filename, size}` → 201 `{id, size, chunk_size, received}`.
/// Errors: `large_count_limit` (409, the client offers to delete stored files), `large_daily_limit`
/// (429, with `retry_at`), `file_too_large` (413), `server_full` (507).
async fn start(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(channel_id): Path<String>,
    ApiJson(body): ApiJson<StartBody>,
) -> Result<Response, ApiError> {
    let user = claims.sub.as_str();
    let cfg = &state.config.large_files;
    state.limiter.hit(ATTACHMENT_PER_USER, user)?;
    writable(&state.db, user, &channel_id).await?;
    if body.size <= 0 {
        return Err(ApiError::bad_request("empty_file", "Die Datei ist leer."));
    }
    if body.size > cfg.max_file_bytes {
        return Ok(error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "file_too_large",
            format!("Dateien dürfen höchstens {} groß sein.", gb(cfg.max_file_bytes)),
            json!({}),
        ));
    }
    let now = now_millis();

    // Disk reserve: what is free now, minus what running uploads will still write, minus this file.
    let dir = partial_dir(&state);
    tokio::fs::create_dir_all(&dir).await.map_err(anyhow::Error::from)?;
    if let Some(free) = free_bytes(&dir) {
        let pending: i64 =
            sqlx::query_scalar("SELECT COALESCE(SUM(size - received), 0) FROM large_uploads WHERE finished_at IS NULL")
                .fetch_one(&state.db)
                .await?;
        if free - pending - body.size < cfg.disk_reserve_bytes {
            tracing::warn!("large upload refused: {free} bytes free, {pending} pending, {} requested", body.size);
            return Ok(server_full());
        }
    }

    let id = Uuid::now_v7().to_string();
    let filename = crate::attachments::clean_filename(&body.filename);
    // Both limits are checked in the INSERT itself, so parallel starts can't overshoot.
    let inserted = sqlx::query(
        "INSERT INTO large_uploads (id, user_id, channel_id, filename, size, chunk_size, created_at, updated_at) \
         SELECT ?, ?, ?, ?, ?, ?, ?, ? \
         WHERE (SELECT COUNT(*) FROM attachments WHERE uploader_id = ? AND large = 1 AND file_gone_at IS NULL \
                    AND expires_at > ?) \
             + (SELECT COUNT(*) FROM large_uploads WHERE user_id = ? AND finished_at IS NULL) < ? \
           AND (SELECT COALESCE(SUM(size), 0) FROM large_uploads WHERE user_id = ? \
                    AND (finished_at IS NULL OR finished_at > ?)) + ? <= ?",
    )
    .bind(&id)
    .bind(user)
    .bind(&channel_id)
    .bind(&filename)
    .bind(body.size)
    .bind(CHUNK_SIZE)
    .bind(now)
    .bind(now)
    .bind(user)
    .bind(now)
    .bind(user)
    .bind(cfg.max_files_per_user)
    .bind(user)
    .bind(now - BUDGET_WINDOW_MS)
    .bind(body.size)
    .bind(cfg.daily_bytes_per_user)
    .execute(&state.db)
    .await?;
    if inserted.rows_affected() == 0 {
        if stored_count(&state.db, user, now).await? >= cfg.max_files_per_user {
            return Ok(error(
                StatusCode::CONFLICT,
                "large_count_limit",
                "Auf dem Lumen-Server liegt schon die maximale Anzahl großer Dateien von dir. \
                 Möchtest du welche löschen, um weitere hochzuladen?"
                    .into(),
                json!({ "max_files": cfg.max_files_per_user }),
            ));
        }
        // When enough of the window's uploads have aged out for this one to fit.
        let rows: Vec<(i64, Option<i64>)> = sqlx::query_as(
            "SELECT size, finished_at FROM large_uploads WHERE user_id = ? AND (finished_at IS NULL OR finished_at > ?) \
             ORDER BY finished_at IS NULL, finished_at",
        )
        .bind(user)
        .bind(now - BUDGET_WINDOW_MS)
        .fetch_all(&state.db)
        .await?;
        let total: i64 = rows.iter().map(|r| r.0).sum();
        let mut used = total;
        let mut retry_at = None;
        for (size, finished) in &rows {
            let Some(finished) = finished else { break };
            used -= size;
            if used + body.size <= cfg.daily_bytes_per_user {
                retry_at = Some(finished + BUDGET_WINDOW_MS);
                break;
            }
        }
        let message = if body.size > cfg.daily_bytes_per_user {
            format!("Du kannst pro Tag höchstens {} an großen Dateien hochladen.", gb(cfg.daily_bytes_per_user))
        } else {
            format!(
                "Du hast heute schon {} an großen Dateien hochgeladen (höchstens {} pro 24 Stunden). \
                 Später geht wieder mehr.",
                gb(total),
                gb(cfg.daily_bytes_per_user)
            )
        };
        return Ok(error(StatusCode::TOO_MANY_REQUESTS, "large_daily_limit", message, json!({ "retry_at": retry_at })));
    }
    let created = tokio::fs::File::create(dir.join(&id)).await;
    if let Err(e) = created {
        sqlx::query("DELETE FROM large_uploads WHERE id = ?").bind(&id).execute(&state.db).await?;
        return Err(anyhow::Error::from(e).into());
    }
    let view = SessionView { id, size: body.size, chunk_size: CHUNK_SIZE, received: 0 };
    Ok((StatusCode::CREATED, Json(view)).into_response())
}

/// `GET /uploads/{id}` → `{id, size, chunk_size, received}`: where to resume after a network drop.
async fn status(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(id): Path<String>,
) -> Result<Json<SessionView>, ApiError> {
    let s = session(&state.db, &id, &claims.sub).await?;
    Ok(Json((&s).into()))
}

#[derive(Deserialize)]
struct ChunkQuery {
    offset: i64,
}

/// `PUT /uploads/{id}?offset=N` with the raw chunk as body and `X-Chunk-Sha256` (hex). `offset` must be
/// the current `received` (409 `wrong_offset` with `received` otherwise); every chunk is `chunk_size`
/// long except the last. → `{received}`.
async fn chunk(
    State(state): State<Arc<AppState>>,
    slot: UploadSlot,
    Path(id): Path<String>,
    Query(q): Query<ChunkQuery>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ApiError> {
    let user = slot.user.clone();
    let _busy = Busy::take(&state, &id)?;
    let s = session(&state.db, &id, &user).await?;
    if q.offset != s.received {
        return Ok(error(
            StatusCode::CONFLICT,
            "wrong_offset",
            "Dieser Teil passt nicht zum Stand des Uploads.".into(),
            json!({ "received": s.received }),
        ));
    }
    let expected = s.chunk_size.min(s.size - s.received);
    if expected <= 0 || body.len() as i64 != expected {
        return Err(ApiError::bad_request("bad_chunk", "Dieser Teil der Datei hat die falsche Größe."));
    }
    let hash = hex(&Sha256::digest(&body));
    let claimed = headers.get("x-chunk-sha256").and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase();
    if claimed != hash {
        return Err(ApiError::bad_request("chunk_corrupt", "Ein Teil der Datei kam beschädigt an. Er wird neu gesendet."));
    }
    let path = partial_dir(&state).join(&s.id);
    if let Some(free) = free_bytes(&path)
        && free - expected < state.config.large_files.disk_reserve_bytes
    {
        tracing::warn!("large upload chunk refused: only {free} bytes free");
        return Ok(server_full());
    }
    let write = async {
        let mut f = tokio::fs::OpenOptions::new().write(true).open(&path).await?;
        // Anything past `received` is a leftover of an interrupted write: overwrite it.
        f.set_len(s.received as u64).await?;
        f.seek(SeekFrom::Start(s.received as u64)).await?;
        f.write_all(&body).await?;
        f.flush().await?;
        std::io::Result::Ok(())
    };
    if let Err(e) = write.await {
        if e.kind() == std::io::ErrorKind::NotFound {
            sqlx::query("DELETE FROM large_uploads WHERE id = ?").bind(&s.id).execute(&state.db).await?;
            return Err(upload_not_found());
        }
        return Err(anyhow::Error::from(e).into());
    }
    let received = s.received + expected;
    sqlx::query(
        "UPDATE large_uploads SET received = ?, chunk_hashes = chunk_hashes || ?, updated_at = ? \
         WHERE id = ? AND received = ?",
    )
    .bind(received)
    .bind(&hash)
    .bind(now_millis())
    .bind(&s.id)
    .bind(s.received)
    .execute(&state.db)
    .await?;
    Ok(Json(json!({ "received": received })).into_response())
}

/// `DELETE /uploads/{id}`: abandons an upload in progress.
async fn cancel(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let _busy = Busy::take(&state, &id)?;
    let s = session(&state.db, &id, &claims.sub).await?;
    sqlx::query("DELETE FROM large_uploads WHERE id = ? AND finished_at IS NULL").bind(&s.id).execute(&state.db).await?;
    let _ = tokio::fs::remove_file(partial_dir(&state).join(&s.id)).await;
    Ok(StatusCode::NO_CONTENT)
}

/// Re-reads the assembled file: its size, every chunk's SHA-256 against what the client sent, and
/// the SHA-256 of the whole file (returned).
fn verify(path: &FsPath, size: i64, chunk_size: i64, chunk_hashes: &str) -> std::io::Result<Option<String>> {
    use std::io::Read;
    let mut f = std::fs::File::open(path)?;
    if f.metadata()?.len() != size as u64 {
        return Ok(None);
    }
    let mut whole = Sha256::new();
    let mut buf = vec![0u8; READ_BUF];
    let mut left = size;
    let mut index = 0usize;
    while left > 0 {
        let mut part = Sha256::new();
        let mut chunk_left = chunk_size.min(left);
        left -= chunk_left;
        while chunk_left > 0 {
            let n = (chunk_left as usize).min(buf.len());
            f.read_exact(&mut buf[..n])?;
            part.update(&buf[..n]);
            whole.update(&buf[..n]);
            chunk_left -= n as i64;
        }
        let expected = chunk_hashes.get(index * 64..(index + 1) * 64);
        if expected != Some(hex(&part.finalize()).as_str()) {
            return Ok(None);
        }
        index += 1;
    }
    if chunk_hashes.len() != index * 64 {
        return Ok(None);
    }
    Ok(Some(hex(&whole.finalize())))
}

/// `POST /uploads/{id}/finish` → 201 `Attachment` (pending like a normal upload: send it with a message
/// within an hour). Checks size and SHA-256 (`upload_corrupt`, 422: the upload is dropped).
async fn finish(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(id): Path<String>,
) -> Result<(StatusCode, Json<Attachment>), ApiError> {
    let user = claims.sub.as_str();
    let _busy = Busy::take(&state, &id)?;
    let s = match session(&state.db, &id, user).await {
        Ok(s) => s,
        // A retried finish (the first answer got lost): hand back the attachment it already became.
        Err(e) => return finished_before(&state, &id, user).await?.ok_or(e).map(|a| (StatusCode::CREATED, Json(a))),
    };
    if s.received != s.size {
        return Err(ApiError::new(StatusCode::CONFLICT, "upload_incomplete", "Die Datei ist noch nicht vollständig hochgeladen."));
    }
    let partial = partial_dir(&state).join(&s.id);
    let (p, size, chunk_size, hashes) = (partial.clone(), s.size, s.chunk_size, s.chunk_hashes.clone());
    let sha = tokio::task::spawn_blocking(move || verify(&p, size, chunk_size, &hashes))
        .await
        .map_err(anyhow::Error::from)?
        .map_err(anyhow::Error::from)?;
    let Some(sha) = sha else {
        sqlx::query("DELETE FROM large_uploads WHERE id = ?").bind(&s.id).execute(&state.db).await?;
        let _ = tokio::fs::remove_file(&partial).await;
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "upload_corrupt",
            "Die Datei kam beschädigt auf dem Server an. Bitte lade sie noch einmal hoch.",
        ));
    };
    let now = now_millis();
    let att_id = Uuid::now_v7().to_string();
    tokio::fs::rename(&partial, state.config.media_dir.join("attachments").join(&att_id))
        .await
        .map_err(anyhow::Error::from)?;
    let expires_at = now + state.config.large_files.ttl_ms;
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "INSERT INTO attachments (id, channel_id, uploader_id, filename, content_type, size, created_at, large, \
             expires_at, sha256) VALUES (?, ?, ?, ?, 'application/octet-stream', ?, ?, 1, ?, ?)",
    )
    .bind(&att_id)
    .bind(&s.channel_id)
    .bind(user)
    .bind(&s.filename)
    .bind(s.size)
    .bind(now)
    .bind(expires_at)
    .bind(&sha)
    .execute(&mut *tx)
    .await?;
    // The session stays as the ledger of the daily budget.
    sqlx::query("UPDATE large_uploads SET finished_at = ?, chunk_hashes = '', attachment_id = ? WHERE id = ?")
        .bind(now)
        .bind(&att_id)
        .bind(&s.id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let view = Attachment {
        url: url_for(&att_id, &s.filename),
        id: att_id,
        filename: s.filename,
        content_type: "application/octet-stream".into(),
        size: s.size,
        width: None,
        height: None,
        large: true,
        expires_at: Some(expires_at),
        gone: false,
        delivered: Some(0),
        recipients: None,
    };
    Ok((StatusCode::CREATED, Json(view)))
}

/// The still pending attachment a finished upload session of `user` became, if any.
async fn finished_before(state: &AppState, id: &str, user: &str) -> Result<Option<Attachment>, ApiError> {
    let row: Option<(String, String, i64, i64)> = sqlx::query_as(
        "SELECT a.id, a.filename, a.size, a.expires_at FROM large_uploads u JOIN attachments a ON a.id = u.attachment_id \
         WHERE u.id = ? AND u.user_id = ? AND u.finished_at IS NOT NULL AND a.message_id IS NULL \
           AND a.file_gone_at IS NULL",
    )
    .bind(id)
    .bind(user)
    .fetch_optional(&state.db)
    .await?;
    Ok(row.map(|(att_id, filename, size, expires_at)| Attachment {
        url: url_for(&att_id, &filename),
        id: att_id,
        filename,
        content_type: "application/octet-stream".into(),
        size,
        width: None,
        height: None,
        large: true,
        expires_at: Some(expires_at),
        gone: false,
        delivered: Some(0),
        recipients: None,
    }))
}

#[derive(Serialize)]
struct StoredFile {
    attachment: Attachment,
    channel_id: String,
    message_id: Option<String>,
    created_at: i64,
    /// Every known recipient has it (DMs/groups only): deleting loses nothing.
    delivered_to_all: bool,
}

#[derive(Serialize)]
struct Stored {
    files: Vec<StoredFile>,
    /// Own uploads in progress (they count against `max_files` too).
    uploads_in_progress: i64,
    max_files: i64,
}

/// `GET /attachments/large`: the caller's large files on the server now (for the "delete some?" dialog).
async fn mine(State(state): State<Arc<AppState>>, AuthUser(claims): AuthUser) -> Result<Json<Stored>, ApiError> {
    let now = now_millis();
    let sql = format!(
        "SELECT {COLS}, a.channel_id, a.created_at FROM attachments a \
         WHERE a.uploader_id = ? AND a.large = 1 AND a.file_gone_at IS NULL AND a.expires_at > ? \
         ORDER BY a.created_at"
    );
    let rows = sqlx::query(sqlx::AssertSqlSafe(sql)).bind(&claims.sub).bind(now).fetch_all(&state.db).await?;
    let mut files = Vec::with_capacity(rows.len());
    for r in rows {
        use sqlx::{FromRow, Row as _};
        let channel_id: String = r.try_get("channel_id")?;
        let created_at: i64 = r.try_get("created_at")?;
        let row = Row::from_row(&r)?;
        let message_id = row.message_id.clone();
        let delivered_to_all = row.recipient_count.is_some_and(|n| row.delivered >= n);
        files.push(StoredFile { attachment: row.view(), channel_id, message_id, created_at, delivered_to_all });
    }
    let uploads_in_progress: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM large_uploads WHERE user_id = ? AND finished_at IS NULL")
            .bind(&claims.sub)
            .fetch_one(&state.db)
            .await?;
    Ok(Json(Stored { files, uploads_in_progress, max_files: state.config.large_files.max_files_per_user }))
}

/// Tells the channel that an attachment of this message changed (delivered, deleted).
async fn broadcast_message(state: &AppState, channel_id: &str, message_id: &str, as_user: &str) {
    let Ok(scope) = spaces::resolve(&state.db, as_user, channel_id).await else { return };
    if let Ok(message) = crate::messages::load(&state.db, channel_id, message_id).await {
        state.hub.send(&scope.audience(), &ServerFrame::MessageUpdate { message });
    }
}

/// `DELETE /attachments/{id}`: the uploader deletes one of their large files from the server right
/// away. The message keeps showing it (as no longer available).
async fn remove(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT channel_id, message_id FROM attachments WHERE id = ? AND uploader_id = ? AND large = 1",
    )
    .bind(&id)
    .bind(&claims.sub)
    .fetch_optional(&state.db)
    .await?;
    let Some((channel_id, message_id)) = row else {
        return Err(not_found("attachment_not_found", "Diese Datei liegt nicht mehr auf dem Server."));
    };
    let dir = state.config.media_dir.join("attachments");
    match message_id {
        Some(mid) => {
            crate::attachments::drop_file(&state.db, &dir, &id).await?;
            broadcast_message(&state, &channel_id, &mid, &claims.sub).await;
        }
        None => {
            sqlx::query("DELETE FROM attachments WHERE id = ?").bind(&id).execute(&state.db).await?;
            let _ = tokio::fs::remove_file(dir.join(&id)).await;
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /attachments/{id}/download` → `{url, expires_at}`: a download link for this user (relative to
/// the gateway, valid until the file expires). 404 once the file is gone.
async fn download_link(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let now = now_millis();
    let gone = || not_found("attachment_not_found", "Diese Datei liegt nicht mehr auf dem Server.");
    let row: Option<(String, String, i64)> = sqlx::query_as(
        "SELECT channel_id, filename, expires_at FROM attachments \
         WHERE id = ? AND large = 1 AND message_id IS NOT NULL AND file_gone_at IS NULL AND expires_at > ?",
    )
    .bind(&id)
    .bind(now)
    .fetch_optional(&state.db)
    .await?;
    let Some((channel_id, filename, expires_at)) = row else { return Err(gone()) };
    // Only people who can read the channel.
    let scope = spaces::resolve(&state.db, &claims.sub, &channel_id).await.map_err(|_| gone())?;
    spaces::check_not_blocked(&state.db, &claims.sub, &scope).await?;
    let (token, hash) = crate::auth::tokens::new_token();
    sqlx::query("INSERT INTO download_tokens (token, attachment_id, user_id, expires_at) VALUES (?, ?, ?, ?)")
        .bind(hex(&hash))
        .bind(&id)
        .bind(&claims.sub)
        .bind(expires_at)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "url": format!("{}?d={token}", url_for(&id, &filename)), "expires_at": expires_at })))
}

/// `bytes=a-b`, `bytes=a-` or `bytes=-n` → inclusive range; `Err` = unsatisfiable. Several ranges are
/// ignored (whole file).
fn parse_range(value: &str, size: u64) -> Result<Option<(u64, u64)>, ()> {
    let Some(spec) = value.trim().strip_prefix("bytes=") else { return Ok(None) };
    if spec.contains(',') {
        return Ok(None);
    }
    let (a, b) = spec.split_once('-').ok_or(())?;
    let (a, b) = (a.trim(), b.trim());
    let range = if a.is_empty() {
        let n: u64 = b.parse().map_err(|_| ())?;
        if n == 0 {
            return Err(());
        }
        (size.saturating_sub(n), size - 1)
    } else {
        let start: u64 = a.parse().map_err(|_| ())?;
        let end = if b.is_empty() { size - 1 } else { b.parse::<u64>().map_err(|_| ())?.min(size - 1) };
        (start, end)
    };
    if size == 0 || range.0 > range.1 || range.0 >= size {
        return Err(());
    }
    Ok(Some(range))
}

/// Serves a large file for a download token (see [`crate::attachments`]'s `serve`). A response that
/// streams the file's last byte records the token's user as delivered.
pub async fn serve(state: &Arc<AppState>, id: &str, filename: &str, token: Option<&str>, headers: &HeaderMap) -> Response {
    let now = now_millis();
    let denied = || {
        not_found("download_link_invalid", "Dieser Download-Link gilt nicht (mehr). Lade die Datei über Lumen herunter.")
            .into_response()
    };
    let Some(token) = token else { return denied() };
    let hash = hex(&crate::auth::tokens::hash_token(token));
    let row: Option<(String, String, String)> = match sqlx::query_as(
        "SELECT t.user_id, a.uploader_id, a.channel_id FROM download_tokens t \
         JOIN attachments a ON a.id = t.attachment_id \
         WHERE t.token = ? AND t.attachment_id = ? AND t.expires_at > ? AND a.expires_at > ?",
    )
    .bind(&hash)
    .bind(id)
    .bind(now)
    .bind(now)
    .fetch_optional(&state.db)
    .await
    {
        Ok(r) => r,
        Err(_) => return ApiError::internal().into_response(),
    };
    let Some((user, uploader, channel_id)) = row else { return denied() };
    // Access is checked again on every request: someone who left the group or was blocked since the
    // link was made can't keep downloading.
    let allowed = match spaces::resolve(&state.db, &user, &channel_id).await {
        Ok(scope) => spaces::check_not_blocked(&state.db, &user, &scope).await.is_ok(),
        Err(_) => false,
    };
    if !allowed {
        return denied();
    }
    let path = state.config.media_dir.join("attachments").join(id);
    let Ok(mut file) = tokio::fs::File::open(&path).await else {
        return not_found("attachment_not_found", "Diese Datei liegt nicht mehr auf dem Server.").into_response();
    };
    let Ok(size) = file.metadata().await.map(|m| m.len()) else { return ApiError::internal().into_response() };

    let range = match headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        Some(v) => match parse_range(v, size) {
            Ok(r) => r,
            Err(()) => {
                let mut res = StatusCode::RANGE_NOT_SATISFIABLE.into_response();
                if let Ok(v) = HeaderValue::from_str(&format!("bytes */{size}")) {
                    res.headers_mut().insert(header::CONTENT_RANGE, v);
                }
                return res;
            }
        },
        None => None,
    };
    let (start, end) = range.unwrap_or((0, size.saturating_sub(1)));
    let len = if size == 0 { 0 } else { end - start + 1 };
    if start > 0 && file.seek(SeekFrom::Start(start)).await.is_err() {
        return ApiError::internal().into_response();
    }

    // Every fully sent response extends the link's gap-free coverage (`served`); the download counts
    // as delivered once that reaches the end, also when a resumed download fetched the rest.
    let on_done: Option<Box<dyn FnOnce() + Send>> = (user != uploader && size > 0).then(|| {
        let (state, id, user) = (state.clone(), id.to_owned(), user.clone());
        Box::new(move || {
            tokio::spawn(async move {
                if let Err(e) = extend_coverage(&state, &id, &user, &hash, start, end, size).await {
                    tracing::warn!("recording a large-file delivery failed: {e:?}");
                }
            });
        }) as Box<dyn FnOnce() + Send>
    });
    struct Dl {
        file: tokio::fs::File,
        left: u64,
        on_done: Option<Box<dyn FnOnce() + Send>>,
    }
    let stream = futures_util::stream::unfold(Some(Dl { file, left: len, on_done }), |st| async move {
        let mut st = st?;
        if st.left == 0 {
            return None;
        }
        let n = (st.left as usize).min(READ_BUF);
        let mut buf = vec![0u8; n];
        match st.file.read_exact(&mut buf).await {
            Ok(_) => {
                st.left -= n as u64;
                // The last chunk is handed to the body here; with a Content-Length the body is not
                // polled again afterwards, so this is the last moment to notice.
                if st.left == 0
                    && let Some(done) = st.on_done.take()
                {
                    done();
                }
                Some((Ok::<_, std::io::Error>(Bytes::from(buf)), Some(st)))
            }
            Err(e) => Some((Err(e), None)),
        }
    });

    let mut res = Body::from_stream(stream).into_response();
    *res.status_mut() = if range.is_some() { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK };
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/octet-stream"));
    h.insert(header::CONTENT_LENGTH, HeaderValue::from(len));
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if range.is_some()
        && let Ok(v) = HeaderValue::from_str(&format!("bytes {start}-{end}/{size}"))
    {
        h.insert(header::CONTENT_RANGE, v);
    }
    let disposition = format!("attachment; filename*=UTF-8''{}", crate::attachments::encode(filename));
    if let Ok(v) = HeaderValue::from_str(&disposition) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'none'; sandbox"));
    h.insert("cross-origin-resource-policy", HeaderValue::from_static("cross-origin"));
    res
}

/// A response for `start..=end` went out completely: extend the link's gap-free coverage if it
/// continues it, and record the delivery once the whole file is covered.
async fn extend_coverage(
    state: &AppState,
    id: &str,
    user: &str,
    token_hash: &str,
    start: u64,
    end: u64,
    size: u64,
) -> Result<(), ApiError> {
    let served: Option<i64> = sqlx::query_scalar(
        "UPDATE download_tokens SET served = MAX(served, ?) WHERE token = ? AND served >= ? RETURNING served",
    )
    .bind((end + 1) as i64)
    .bind(token_hash)
    .bind(start as i64)
    .fetch_optional(&state.db)
    .await?;
    if served.is_some_and(|s| s as u64 >= size) {
        record_delivery(state, id, user).await?;
    }
    Ok(())
}

/// `user` downloaded the whole file: remember it, and delete the file once every recipient has it.
pub async fn record_delivery(state: &AppState, id: &str, user: &str) -> Result<(), ApiError> {
    let new = sqlx::query("INSERT OR IGNORE INTO large_deliveries (attachment_id, user_id, delivered_at) VALUES (?, ?, ?)")
        .bind(id)
        .bind(user)
        .bind(now_millis())
        .execute(&state.db)
        .await?
        .rows_affected()
        > 0;
    if !new {
        return Ok(());
    }
    sqlx::query("DELETE FROM attachment_recipients WHERE attachment_id = ? AND user_id = ?")
        .bind(id)
        .bind(user)
        .execute(&state.db)
        .await?;
    let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attachment_recipients WHERE attachment_id = ?")
        .bind(id)
        .fetch_one(&state.db)
        .await?;
    if left == 0 {
        crate::attachments::drop_file(&state.db, &state.config.media_dir.join("attachments"), id).await?;
    }
    let row: Option<(String, Option<String>, String)> =
        sqlx::query_as("SELECT channel_id, message_id, uploader_id FROM attachments WHERE id = ?")
            .bind(id)
            .fetch_optional(&state.db)
            .await?;
    if let Some((channel_id, Some(mid), uploader)) = row {
        broadcast_message(state, &channel_id, &mid, &uploader).await;
    }
    Ok(())
}

/// Part of `attachments::purge`: expired large files, idle upload sessions (and partial files without
/// one), budget entries older than the window, expired download tokens.
pub async fn purge(db: &SqlitePool, dir: &FsPath, now: i64) -> anyhow::Result<()> {
    let expired: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM attachments WHERE large = 1 AND file_gone_at IS NULL AND expires_at <= ?",
    )
    .bind(now)
    .fetch_all(db)
    .await?;
    for id in &expired {
        crate::attachments::drop_file(db, dir, id).await?;
    }
    sqlx::query("DELETE FROM download_tokens WHERE expires_at <= ?").bind(now).execute(db).await?;

    let partial = dir.join("partial");
    let idle: Vec<String> =
        sqlx::query_scalar("SELECT id FROM large_uploads WHERE finished_at IS NULL AND updated_at <= ?")
            .bind(now - SESSION_IDLE_MS)
            .fetch_all(db)
            .await?;
    for id in &idle {
        let _ = tokio::fs::remove_file(partial.join(id)).await;
        sqlx::query("DELETE FROM large_uploads WHERE id = ? AND finished_at IS NULL").bind(id).execute(db).await?;
    }
    sqlx::query("DELETE FROM large_uploads WHERE finished_at IS NOT NULL AND finished_at <= ?")
        .bind(now - BUDGET_WINDOW_MS)
        .execute(db)
        .await?;

    let Ok(mut entries) = tokio::fs::read_dir(&partial).await else { return Ok(()) };
    let live: std::collections::HashSet<String> =
        sqlx::query_scalar::<_, String>("SELECT id FROM large_uploads WHERE finished_at IS NULL")
            .fetch_all(db)
            .await?
            .into_iter()
            .collect();
    while let Some(entry) = entries.next_entry().await? {
        let name = entry.file_name().to_string_lossy().into_owned();
        if live.contains(&name) {
            continue;
        }
        // A session being created right now may not be visible yet.
        let fresh = entry
            .metadata()
            .await
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age.as_secs() < 600);
        if !fresh {
            let _ = tokio::fs::remove_file(entry.path()).await;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-99", 1000), Ok(Some((0, 99))));
        assert_eq!(parse_range("bytes=900-", 1000), Ok(Some((900, 999))));
        assert_eq!(parse_range("bytes=-100", 1000), Ok(Some((900, 999))));
        assert_eq!(parse_range("bytes=990-5000", 1000), Ok(Some((990, 999))));
        assert_eq!(parse_range("bytes=1000-", 1000), Err(()));
        assert_eq!(parse_range("bytes=5-2", 1000), Err(()));
        assert_eq!(parse_range("bytes=0-1,5-6", 1000), Ok(None));
        assert_eq!(parse_range("items=0-1", 1000), Ok(None));
    }

    #[test]
    fn sizes() {
        assert_eq!(gb(5 * 1024 * 1024 * 1024), "5 GB");
        assert_eq!(gb(10 * 1024 * 1024 * 1024 + 512 * 1024 * 1024), "10,5 GB");
        assert_eq!(gb(300 * 1024 * 1024), "300 MB");
    }
}
