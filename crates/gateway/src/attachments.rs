//! Message attachments: upload (pending until a message claims them), serving, delivery receipts
//! and purging. Files live in `<media_dir>/attachments/<uuid>` only until every recipient's client
//! confirmed it saved a copy (store-and-forward), or [`MAX_WAIT_MS`] at the latest.

use std::{collections::HashMap, path::PathBuf, sync::Arc};

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, FromRequestParts, Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use lumen_protocol::Attachment;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::{
    AppState,
    error::ApiError,
    extract::AuthUser,
    messages::writable,
    now_millis,
    ratelimit::ATTACHMENT_PER_USER,
    users::{not_found, placeholders, sniff_image},
};

pub const MAX_ATTACHMENT_BYTES: usize = 100 * 1024 * 1024;
pub const MAX_ATTACHMENTS_PER_MESSAGE: usize = 10;
const MAX_PENDING_PER_USER: i64 = 30;
/// Sent files of one user still waiting on the server for someone to pick them up.
pub const MAX_WAITING_PER_USER: i64 = 100;
/// Bytes of one user's pending and waiting files together (the per-file cap is 100 MB).
pub const MAX_STORED_BYTES_PER_USER: i64 = 1024 * 1024 * 1024;
/// Uploads one user may have in flight at once: each body is buffered in memory.
const MAX_UPLOADS_IN_FLIGHT: u32 = 3;
/// A file nobody picked up by then is deleted anyway (e.g. a recipient who never comes back),
/// together with its message.
pub const MAX_WAIT_MS: i64 = crate::messages::MESSAGE_TTL_MS;
/// Uploads nobody sent within this time are dropped.
const PENDING_TTL_MS: i64 = 60 * 60 * 1000;
const MAX_FILENAME_LEN: usize = 200;

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route(
            "/channels/{id}/attachments",
            post(upload).layer(DefaultBodyLimit::max(MAX_ATTACHMENT_BYTES + 1024)),
        )
        .route("/attachments/{id}/{filename}", get(serve))
        .route("/attachments/waiting", get(waiting))
        .route("/attachments/{id}/received", post(received))
}

fn dir(state: &AppState) -> PathBuf {
    state.config.media_dir.join("attachments")
}

/// Percent-encodes everything outside the URL-safe set (for paths and Content-Disposition).
pub(crate) fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let Ok(v) = u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("zz"), 16)
        {
            out.push(v);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Keeps a readable name without path separators or control characters.
pub(crate) fn clean_filename(raw: &str) -> String {
    let name: String = raw
        .chars()
        .map(|c| if c.is_control() || matches!(c, '/' | '\\' | ':' | '"' | '<' | '>' | '|' | '?' | '*') { '_' } else { c })
        .collect();
    let name = name.trim().trim_start_matches('.').trim();
    let name: String = name.chars().rev().take(MAX_FILENAME_LEN).collect::<Vec<_>>().into_iter().rev().collect();
    if name.is_empty() { "datei".to_owned() } else { name }
}

pub fn url_for(id: &str, filename: &str) -> String {
    format!("/attachments/{id}/{}", encode(filename))
}

#[derive(sqlx::FromRow)]
pub(crate) struct Row {
    pub id: String,
    pub message_id: Option<String>,
    pub filename: String,
    pub content_type: String,
    pub size: i64,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub large: bool,
    pub expires_at: Option<i64>,
    pub file_gone_at: Option<i64>,
    pub recipient_count: Option<i64>,
    pub delivered: i64,
}

impl Row {
    pub fn view(self) -> Attachment {
        let gone = self.large && (self.file_gone_at.is_some() || self.expires_at.is_some_and(|t| t <= now_millis()));
        Attachment {
            url: url_for(&self.id, &self.filename),
            id: self.id,
            filename: self.filename,
            content_type: self.content_type,
            size: self.size,
            width: self.width,
            height: self.height,
            large: self.large,
            expires_at: self.expires_at.filter(|_| self.large),
            gone,
            delivered: self.large.then_some(self.delivered),
            recipients: self.recipient_count.filter(|_| self.large),
        }
    }
}

/// Columns of [`Row`], for a query over `attachments a`.
pub(crate) const COLS: &str = "a.id, a.message_id, a.filename, a.content_type, a.size, a.width, a.height, a.large, \
    a.expires_at, a.file_gone_at, a.recipient_count, \
    (SELECT COUNT(*) FROM large_deliveries d WHERE d.attachment_id = a.id) AS delivered";

/// Attachments of the given messages, in upload order.
pub async fn for_messages(db: &SqlitePool, ids: &[String]) -> Result<HashMap<String, Vec<Attachment>>, ApiError> {
    let mut out: HashMap<String, Vec<Attachment>> = HashMap::new();
    for chunk in ids.chunks(500) {
        let sql = format!(
            "SELECT {COLS} FROM attachments a WHERE a.message_id IN ({}) ORDER BY a.message_id, a.position",
            placeholders(chunk.len())
        );
        let mut q = sqlx::query_as::<_, Row>(sqlx::AssertSqlSafe(sql));
        for id in chunk {
            q = q.bind(id);
        }
        for r in q.fetch_all(db).await? {
            if let Some(mid) = r.message_id.clone() {
                out.entry(mid).or_default().push(r.view());
            }
        }
    }
    Ok(out)
}

pub fn invalid_attachment() -> ApiError {
    ApiError::bad_request("invalid_attachment", "Ein Anhang ist abgelaufen oder gehört nicht zu diesem Kanal. Lade ihn neu hoch.")
}

/// Claims pending uploads for a new message (inside the message's transaction).
pub async fn claim(
    tx: &mut sqlx::SqliteConnection,
    ids: &[String],
    user_id: &str,
    channel_id: &str,
    message_id: &str,
    now: i64,
) -> Result<(), ApiError> {
    if ids.len() > MAX_ATTACHMENTS_PER_MESSAGE {
        return Err(ApiError::bad_request("too_many_attachments", "Höchstens 10 Anhänge pro Nachricht."));
    }
    for (pos, id) in ids.iter().enumerate() {
        let done = sqlx::query(
            "UPDATE attachments SET message_id = ?, attached_at = ?, position = ? \
             WHERE id = ? AND uploader_id = ? AND channel_id = ? AND attached_at IS NULL AND created_at > ? \
                 AND file_gone_at IS NULL AND (expires_at IS NULL OR expires_at > ?)",
        )
        .bind(message_id)
        .bind(now)
        .bind(pos as i64)
        .bind(id)
        .bind(user_id)
        .bind(channel_id)
        .bind(now - PENDING_TTL_MS)
        .bind(now)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        if done != 1 {
            return Err(invalid_attachment());
        }
        // Everyone who can read the channel except the sender (whose client keeps the original):
        // the DM's members, or every verified user for a space channel.
        sqlx::query(
            "INSERT INTO attachment_recipients (attachment_id, user_id) \
             SELECT ?, user_id FROM dm_members WHERE channel_id = ? AND user_id != ? \
             UNION SELECT ?, id FROM users WHERE email_verified_at IS NOT NULL AND is_bot = 0 AND id != ? \
                 AND EXISTS (SELECT 1 FROM channels WHERE id = ?)",
        )
        .bind(id)
        .bind(channel_id)
        .bind(user_id)
        .bind(id)
        .bind(user_id)
        .bind(channel_id)
        .execute(&mut *tx)
        .await?;
        // Large files in DMs/groups remember how many recipients there are ("angekommen bei 2/3").
        sqlx::query(
            "UPDATE attachments SET recipient_count = \
                 (SELECT COUNT(*) FROM dm_members WHERE channel_id = ? AND user_id != ?) \
             WHERE id = ? AND large = 1 AND NOT EXISTS (SELECT 1 FROM channels WHERE id = ?)",
        )
        .bind(channel_id)
        .bind(user_id)
        .bind(id)
        .bind(channel_id)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

/// Held while an upload body is received. It is an extractor placed before the body one, so the
/// cap applies before a single byte is buffered.
pub(crate) struct UploadSlot {
    state: Arc<AppState>,
    pub user: String,
}

impl FromRequestParts<Arc<AppState>> for UploadSlot {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &Arc<AppState>) -> Result<Self, Self::Rejection> {
        let AuthUser(claims) = AuthUser::from_request_parts(parts, state).await?;
        let mut map = state.uploads_in_flight.lock().unwrap_or_else(|e| e.into_inner());
        let n = map.entry(claims.sub.clone()).or_default();
        if *n >= MAX_UPLOADS_IN_FLIGHT {
            return Err(ApiError::new(
                StatusCode::TOO_MANY_REQUESTS,
                "too_many_parallel_uploads",
                "Es laufen schon drei Uploads. Warte, bis einer fertig ist.",
            ));
        }
        *n += 1;
        Ok(Self { state: state.clone(), user: claims.sub })
    }
}

impl Drop for UploadSlot {
    fn drop(&mut self) {
        let mut map = self.state.uploads_in_flight.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(n) = map.get_mut(&self.user) {
            *n -= 1;
            if *n == 0 {
                map.remove(&self.user);
            }
        }
    }
}

fn too_many_uploads() -> ApiError {
    ApiError::bad_request("too_many_uploads", "Du hast zu viele ungesendete Anhänge. Sende oder entferne erst welche.")
}

fn too_many_waiting() -> ApiError {
    ApiError::bad_request(
        "too_many_waiting",
        "Schon 100 deiner Dateien warten auf dem Server darauf, abgeholt zu werden. Sobald die Empfänger sie geladen haben (spätestens nach 7 Tagen), kannst du wieder welche senden.",
    )
}

fn storage_full() -> ApiError {
    ApiError::bad_request(
        "storage_quota",
        "Deine Dateien auf dem Server belegen schon 1 GB. Sobald die Empfänger sie geladen haben (spätestens nach 7 Tagen) oder wenn du ungesendete Anhänge entfernst, kannst du wieder welche senden.",
    )
}

/// Which of the per-user caps (pending count, waiting count, pending+waiting bytes) a new
/// upload of `size` bytes would break. Advisory; the INSERT in `upload` re-checks atomically.
async fn check_quota(db: &SqlitePool, user: &str, size: i64) -> Result<(), ApiError> {
    let (pending, waiting, bytes): (i64, i64, i64) = sqlx::query_as(
        "SELECT COUNT(*) FILTER (WHERE attached_at IS NULL), COUNT(*) FILTER (WHERE attached_at IS NOT NULL),          COALESCE(SUM(size), 0) FROM attachments WHERE uploader_id = ? AND file_gone_at IS NULL AND large = 0",
    )
    .bind(user)
    .fetch_one(db)
    .await?;
    if pending >= MAX_PENDING_PER_USER {
        return Err(too_many_uploads());
    }
    if waiting >= MAX_WAITING_PER_USER {
        return Err(too_many_waiting());
    }
    if bytes + size > MAX_STORED_BYTES_PER_USER {
        return Err(storage_full());
    }
    Ok(())
}

/// `POST /channels/{id}/attachments` with the raw file as body, `X-Filename` (percent-encoded)
/// and optional `X-Width`/`X-Height` for image layout. Returns the pending attachment.
async fn upload(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    _slot: UploadSlot,
    Path(channel_id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<(StatusCode, Json<Attachment>), ApiError> {
    let user = claims.sub.as_str();
    state.limiter.hit(ATTACHMENT_PER_USER, user)?;
    writable(&state.db, user, &channel_id).await?;
    if body.is_empty() {
        return Err(ApiError::bad_request("empty_file", "Die Datei ist leer."));
    }
    if body.len() > MAX_ATTACHMENT_BYTES {
        return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "file_too_large", "Dateien dürfen höchstens 100 MB groß sein."));
    }
    check_quota(&state.db, user, body.len() as i64).await?;
    let filename = clean_filename(&decode(header_str(&headers, "x-filename").unwrap_or("datei")));
    // Only sniffed images are served inline; everything else is a download.
    let image = sniff_image(&body);
    let content_type = match image {
        Some("png") => "image/png",
        Some("jpg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some(_) => "image/webp",
        None => "application/octet-stream",
    };
    let dim = |name: &str| {
        image.and(header_str(&headers, name)).and_then(|v| v.parse::<i64>().ok()).filter(|v| (1..=20_000).contains(v))
    };
    let (width, height) = (dim("x-width"), dim("x-height"));

    let id = Uuid::now_v7().to_string();
    let dir = dir(&state);
    tokio::fs::create_dir_all(&dir).await.map_err(anyhow::Error::from)?;
    let tmp = dir.join(format!(".{id}.tmp"));
    tokio::fs::write(&tmp, &body).await.map_err(anyhow::Error::from)?;
    tokio::fs::rename(&tmp, dir.join(&id)).await.map_err(anyhow::Error::from)?;
    // Re-check the caps atomically: parallel uploads may all have passed `check_quota`.
    let inserted = sqlx::query(
        "INSERT INTO attachments (id, channel_id, uploader_id, filename, content_type, size, width, height, created_at)          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?          WHERE (SELECT COUNT(*) FROM attachments WHERE uploader_id = ? AND attached_at IS NULL AND large = 0) < ?            AND (SELECT COUNT(*) FROM attachments WHERE uploader_id = ? AND attached_at IS NOT NULL AND file_gone_at IS NULL AND large = 0) < ?            AND (SELECT COALESCE(SUM(size), 0) FROM attachments WHERE uploader_id = ? AND file_gone_at IS NULL AND large = 0) + ? <= ?",
    )
    .bind(&id)
    .bind(&channel_id)
    .bind(user)
    .bind(&filename)
    .bind(content_type)
    .bind(body.len() as i64)
    .bind(width)
    .bind(height)
    .bind(now_millis())
    .bind(user)
    .bind(MAX_PENDING_PER_USER)
    .bind(user)
    .bind(MAX_WAITING_PER_USER)
    .bind(user)
    .bind(body.len() as i64)
    .bind(MAX_STORED_BYTES_PER_USER)
    .execute(&state.db)
    .await?;
    if inserted.rows_affected() == 0 {
        let _ = tokio::fs::remove_file(dir.join(&id)).await;
        check_quota(&state.db, user, body.len() as i64).await?;
        return Err(too_many_uploads());
    }
    let view = Attachment {
        url: url_for(&id, &filename),
        id,
        filename,
        content_type: content_type.to_owned(),
        size: body.len() as i64,
        width,
        height,
        large: false,
        expires_at: None,
        gone: false,
        delivered: None,
        recipients: None,
    };
    Ok((StatusCode::CREATED, Json(view)))
}

/// Unauthenticated like avatars: ids are random UUIDs and only reach channel members.
/// Large files need a download token (`?d=`, see [`crate::large`]) and are streamed with Range support.
async fn serve(
    State(state): State<Arc<AppState>>,
    Path((id, _name)): Path<(String, String)>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Response {
    let missing = || not_found("attachment_not_found", "Dieser Anhang liegt nicht mehr auf dem Server.").into_response();
    if Uuid::parse_str(&id).is_err() {
        return missing();
    }
    let row: Option<(String, String, bool)> =
        match sqlx::query_as(
            "SELECT filename, content_type, large FROM attachments \
             WHERE id = ? AND message_id IS NOT NULL AND file_gone_at IS NULL",
        )
            .bind(&id)
            .fetch_optional(&state.db)
            .await
        {
            Ok(r) => r,
            Err(_) => return ApiError::internal().into_response(),
        };
    let Some((filename, content_type, large)) = row else { return missing() };
    if large {
        return crate::large::serve(&state, &id, &filename, query.get("d").map(String::as_str), &headers).await;
    }
    let Ok(bytes) = tokio::fs::read(dir(&state).join(&id)).await else { return missing() };
    let inline = content_type.starts_with("image/");
    let mut res = bytes.into_response();
    let h = res.headers_mut();
    let ct = if inline { content_type.as_str() } else { "application/octet-stream" };
    h.insert(header::CONTENT_TYPE, HeaderValue::from_str(ct).unwrap_or(HeaderValue::from_static("application/octet-stream")));
    let disposition = format!("{}; filename*=UTF-8''{}", if inline { "inline" } else { "attachment" }, encode(&filename));
    if let Ok(v) = HeaderValue::from_str(&disposition) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=604800, immutable"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'none'; sandbox"));
    h.insert("cross-origin-resource-policy", HeaderValue::from_static("cross-origin"));
    res
}

/// Files waiting on the server for the caller; clients fetch them right after connecting.
async fn waiting(State(state): State<Arc<AppState>>, AuthUser(claims): AuthUser) -> Result<Json<Vec<Attachment>>, ApiError> {
    // Large files are downloaded on demand only (they may be 5 GB).
    let sql = format!(
        "SELECT {COLS} FROM attachments a JOIN attachment_recipients r ON r.attachment_id = a.id \
         WHERE r.user_id = ? AND a.message_id IS NOT NULL AND a.file_gone_at IS NULL AND a.large = 0 \
         ORDER BY a.attached_at LIMIT 500"
    );
    let rows = sqlx::query_as::<_, Row>(sqlx::AssertSqlSafe(sql)).bind(&claims.sub).fetch_all(&state.db).await?;
    Ok(Json(rows.into_iter().map(Row::view).collect()))
}

/// The caller's client saved its copy: they no longer need the server's. Idempotent, and a no-op
/// for anyone who isn't a recipient. The last receipt deletes the file.
async fn received(State(state): State<Arc<AppState>>, AuthUser(claims): AuthUser, Path(id): Path<String>) -> Result<StatusCode, ApiError> {
    // Large files count as delivered only after a complete download (see `large::serve`).
    let done = sqlx::query(
        "DELETE FROM attachment_recipients WHERE attachment_id = ? AND user_id = ? \
         AND NOT EXISTS (SELECT 1 FROM attachments WHERE id = ? AND large = 1)",
    )
        .bind(&id)
        .bind(&claims.sub)
        .bind(&id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if done > 0 {
        let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attachment_recipients WHERE attachment_id = ?")
            .bind(&id)
            .fetch_one(&state.db)
            .await?;
        if left == 0 {
            drop_file(&state.db, &state.config.media_dir.join("attachments"), &id).await?;
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Deletes a delivered (or expired) file but keeps its row for the message.
pub(crate) async fn drop_file(db: &SqlitePool, dir: &std::path::Path, id: &str) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE attachments SET file_gone_at = ? WHERE id = ? AND file_gone_at IS NULL")
        .bind(now_millis())
        .bind(id)
        .execute(db)
        .await?;
    sqlx::query("DELETE FROM attachment_recipients WHERE attachment_id = ?").bind(id).execute(db).await?;
    sqlx::query("DELETE FROM download_tokens WHERE attachment_id = ?").bind(id).execute(db).await?;
    let _ = tokio::fs::remove_file(dir.join(id)).await;
    Ok(())
}

/// Runs [`purge`] in the background, e.g. right after messages were deleted.
pub fn purge_soon(state: &AppState) {
    let db = state.db.clone();
    let media_dir = state.config.media_dir.clone();
    tokio::spawn(async move {
        if let Err(e) = purge(&db, &media_dir).await {
            tracing::warn!("attachment cleanup failed: {e}");
        }
    });
}

/// Deletes rows and files of attachments that are orphaned (message gone) or never sent; deletes
/// just the file of sent ones that everyone picked up or that waited too long; then removes any
/// file in the directory without a live row (e.g. after an account was deleted).
pub async fn purge(db: &SqlitePool, media_dir: &std::path::Path) -> anyhow::Result<()> {
    let now = now_millis();
    let dir = media_dir.join("attachments");
    let doomed: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM attachments WHERE (attached_at IS NOT NULL AND message_id IS NULL) \
         OR (attached_at IS NULL AND created_at <= ?)",
    )
    .bind(now - PENDING_TTL_MS)
    .fetch_all(db)
    .await?;
    for id in &doomed {
        let _ = tokio::fs::remove_file(dir.join(id)).await;
        sqlx::query("DELETE FROM attachments WHERE id = ?").bind(id).execute(db).await?;
    }
    let done: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM attachments a WHERE attached_at IS NOT NULL AND file_gone_at IS NULL \
         AND (attached_at <= ? OR NOT EXISTS (SELECT 1 FROM attachment_recipients r WHERE r.attachment_id = a.id))",
    )
    .bind(now - MAX_WAIT_MS)
    .fetch_all(db)
    .await?;
    for id in &done {
        drop_file(db, &dir, id).await?;
    }
    crate::large::purge(db, &dir, now).await?;
    let Ok(mut entries) = tokio::fs::read_dir(&dir).await else { return Ok(()) };
    let known: std::collections::HashSet<String> =
        sqlx::query_scalar::<_, String>("SELECT id FROM attachments WHERE file_gone_at IS NULL")
            .fetch_all(db)
            .await?
            .into_iter()
            .collect();
    while let Some(entry) = entries.next_entry().await? {
        // `partial/` (large uploads in progress) is cleaned up by `large::purge`.
        if entry.file_type().await.is_ok_and(|t| t.is_dir()) {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let stem = name.trim_start_matches('.').trim_end_matches(".tmp");
        if known.contains(stem) {
            continue;
        }
        // Skip files still being written (uploads in flight).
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
