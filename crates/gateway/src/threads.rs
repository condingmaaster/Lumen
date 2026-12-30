//! Threads: side conversations hanging off one message of a space text channel.
//!
//! A thread is a `channels` row with kind `thread`, `parent_id` (the text channel) and
//! `root_message_id` (at most one thread per message). Its messages are ordinary messages with
//! `channel_id = thread id`, so sending, editing, deleting, reactions, pins, polls, events,
//! attachments and typing work unchanged; access is the parent's (`spaces::resolve` treats a
//! thread like a text channel). Threads have no category, so channel lists never contain them.
//!
//! - Anyone who may write in the parent starts one (`POST /channels/{id}/messages/{mid}/thread`).
//! - Its creator and the space owner rename (`PATCH /threads/{id}`) and delete it (`DELETE`).
//! - Deleting the root message keeps the thread (`root_deleted`). Once the purge removed all of
//!   its messages and its root, and it had no activity for 7 days, the thread goes too.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
};
use lumen_protocol::{MAX_THREAD_NAME_LEN, Message, ServerFrame, THREAD_NAME_FROM_ROOT_LEN, Thread};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::{
    AppState,
    error::ApiError,
    extract::{ApiJson, AuthUser},
    messages::{self, MESSAGE_TTL_MS},
    now_millis,
    ratelimit::MESSAGE_ACTION_PER_USER,
    realtime::Audience,
    spaces::{self, forbidden},
};

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/channels/{id}/messages/{mid}/thread", post(create))
        .route("/threads/{id}", get(get_one).patch(rename).delete(remove))
}

// ---- loading -------------------------------------------------------------------------------

const THREAD_SELECT: &str = "SELECT c.id, c.space_id, c.parent_id, c.root_message_id, c.name, c.creator_id, \
     COALESCE(c.created_at, 0), c.last_message_at, \
     (SELECT COUNT(*) FROM messages m WHERE m.channel_id = c.id AND m.created_at > ?) AS message_count, \
     NOT EXISTS (SELECT 1 FROM messages r WHERE r.id = c.root_message_id AND r.created_at > ?) AS root_deleted \
     FROM channels c WHERE c.kind = 'thread'";

type ThreadRow = (String, String, String, String, String, Option<String>, i64, Option<i64>, i64, bool);

fn to_thread(r: ThreadRow) -> Thread {
    let (id, space_id, parent_id, root_message_id, name, creator_id, created_at, last_message_at, message_count, root_deleted) = r;
    Thread { id, space_id, parent_id, root_message_id, name, creator_id, created_at, message_count, last_message_at, root_deleted }
}

/// All threads of a space, oldest first.
pub async fn threads_of(db: &SqlitePool, space_id: &str) -> Result<Vec<Thread>, ApiError> {
    let min = now_millis() - MESSAGE_TTL_MS;
    let rows: Vec<ThreadRow> =
        sqlx::query_as(sqlx::AssertSqlSafe(format!("{THREAD_SELECT} AND c.space_id = ? ORDER BY c.created_at, c.id")))
            .bind(min)
            .bind(min)
            .bind(space_id)
            .fetch_all(db)
            .await?;
    Ok(rows.into_iter().map(to_thread).collect())
}

/// The thread with this id, if `id` is one.
pub async fn find(db: &SqlitePool, id: &str) -> Result<Option<Thread>, ApiError> {
    let min = now_millis() - MESSAGE_TTL_MS;
    let row: Option<ThreadRow> = sqlx::query_as(sqlx::AssertSqlSafe(format!("{THREAD_SELECT} AND c.id = ?")))
        .bind(min)
        .bind(min)
        .bind(id)
        .fetch_optional(db)
        .await?;
    Ok(row.map(to_thread))
}

fn thread_not_found() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "thread_not_found", "Dieser Thread wurde nicht gefunden.")
}

/// The thread, if the caller may see it (every verified user is a space member).
async fn visible(db: &SqlitePool, user_id: &str, id: &str) -> Result<Thread, ApiError> {
    let thread = find(db, id).await?.ok_or_else(thread_not_found)?;
    spaces::resolve(db, user_id, &thread.id).await?;
    Ok(thread)
}

// ---- hooks from messages.rs ----------------------------------------------------------------

/// A message was posted in `channel_id`: if that is a thread, remember the activity and tell everyone.
pub async fn on_message(state: &AppState, channel_id: &str, at: i64) -> Result<(), ApiError> {
    let touched = sqlx::query("UPDATE channels SET last_message_at = MAX(COALESCE(last_message_at, 0), ?) WHERE id = ? AND kind = 'thread'")
        .bind(at)
        .bind(channel_id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if touched > 0 {
        broadcast_update(state, channel_id).await?;
    }
    Ok(())
}

/// The threads a user's messages are in or hang off (before `DELETE /me/messages` removes them).
pub async fn touched_by_author(db: &SqlitePool, user_id: &str) -> Result<Vec<String>, ApiError> {
    Ok(sqlx::query_scalar(
        "SELECT id FROM channels WHERE kind = 'thread' AND (id IN (SELECT channel_id FROM messages WHERE author_id = ?) \
         OR root_message_id IN (SELECT id FROM messages WHERE author_id = ?))",
    )
    .bind(user_id)
    .bind(user_id)
    .fetch_all(db)
    .await?)
}

/// Sends the current state (reply count, `root_deleted`) of these threads to everyone.
pub async fn broadcast_updates(state: &AppState, ids: &[String]) -> Result<(), ApiError> {
    for id in ids {
        broadcast_update(state, id).await?;
    }
    Ok(())
}

/// Message `message_id` in `channel_id` was deleted: a thread it was in (count) or that hangs off
/// it (`root_deleted`) changed.
pub async fn on_message_deleted(state: &AppState, channel_id: &str, message_id: &str) -> Result<(), ApiError> {
    let ids: Vec<String> =
        sqlx::query_scalar("SELECT id FROM channels WHERE kind = 'thread' AND (id = ? OR root_message_id = ?)")
            .bind(channel_id)
            .bind(message_id)
            .fetch_all(&state.db)
            .await?;
    for id in ids {
        broadcast_update(state, &id).await?;
    }
    Ok(())
}

async fn broadcast_update(state: &AppState, id: &str) -> Result<(), ApiError> {
    if let Some(thread) = find(&state.db, id).await? {
        state.hub.send(&Audience::All, &ServerFrame::ThreadUpdate { thread });
    }
    Ok(())
}

/// Deletes the threads of channel `parent_id` with their messages (the channel itself is going).
pub async fn delete_children(tx: &mut sqlx::SqliteConnection, parent_id: &str) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT OR REPLACE INTO tombstones (message_id, channel_id, deleted_at) SELECT id, channel_id, ? FROM messages \
         WHERE channel_id IN (SELECT id FROM channels WHERE kind = 'thread' AND parent_id = ?)",
    )
    .bind(now_millis())
    .bind(parent_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM messages WHERE channel_id IN (SELECT id FROM channels WHERE kind = 'thread' AND parent_id = ?)")
        .bind(parent_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM channels WHERE kind = 'thread' AND parent_id = ?").bind(parent_id).execute(&mut *tx).await?;
    Ok(())
}

/// Purge step: threads whose messages and root are all gone and that saw nothing for 7 days.
/// Clients learn about it on their next READY (the thread is missing from `Space::threads`).
pub async fn purge(db: &SqlitePool) -> anyhow::Result<()> {
    sqlx::query(
        "DELETE FROM channels WHERE kind = 'thread' \
         AND COALESCE(last_message_at, created_at, 0) <= ? \
         AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.channel_id = channels.id) \
         AND NOT EXISTS (SELECT 1 FROM messages r WHERE r.id = channels.root_message_id)",
    )
    .bind(now_millis() - MESSAGE_TTL_MS)
    .execute(db)
    .await?;
    Ok(())
}

// ---- names ---------------------------------------------------------------------------------

/// Control characters stripped, whitespace runs collapsed; `None` when blank.
fn clean_name(raw: &str) -> Result<Option<String>, ApiError> {
    let clean: String = raw.chars().map(|c| if crate::auth::validate::is_hidden(c) { ' ' } else { c }).collect();
    let name = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.chars().count() > MAX_THREAD_NAME_LEN {
        return Err(ApiError::bad_request("invalid_name", "Der Thread-Name darf höchstens 60 Zeichen lang sein."));
    }
    Ok((!name.is_empty()).then_some(name))
}

/// Default name: the start of the root message's text, else "Thread".
fn name_from_root(content: &str) -> String {
    let clean: String = content.chars().map(|c| if crate::auth::validate::is_hidden(c) { ' ' } else { c }).collect();
    let words = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    let short: String = words.chars().take(THREAD_NAME_FROM_ROOT_LEN).collect();
    let short = short.trim();
    if short.is_empty() { "Thread".to_owned() } else { short.to_owned() }
}

// ---- REST ----------------------------------------------------------------------------------

#[derive(Deserialize)]
struct CreateThread {
    /// Blank or absent: taken from the root message.
    #[serde(default)]
    name: Option<String>,
}

/// Threads per space at once.
const MAX_THREADS: i64 = 1000;

/// `POST /channels/{id}/messages/{mid}/thread` `{name?}` → 201 `Thread`. 409 `thread_exists` if
/// the message already has one, 400 in DMs, voice channels and threads.
async fn create(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((channel_id, mid)): Path<(String, String)>,
    ApiJson(req): ApiJson<CreateThread>,
) -> Result<(StatusCode, Json<Thread>), ApiError> {
    state.limiter.hit(MESSAGE_ACTION_PER_USER, &claims.sub)?;
    let scope = messages::writable(&state.db, &claims.sub, &channel_id).await?;
    let spaces::Scope::Space { space_id, .. } = scope else {
        return Err(ApiError::bad_request("threads_unsupported", "In Direktnachrichten gibt es keine Threads."));
    };
    let kind: Option<String> =
        sqlx::query_scalar("SELECT kind FROM channels WHERE id = ?").bind(&channel_id).fetch_optional(&state.db).await?;
    if kind.as_deref() != Some("text") {
        return Err(ApiError::bad_request("threads_unsupported", "Hier kann kein Thread gestartet werden."));
    }
    let root = messages::load(&state.db, &channel_id, &mid).await?;
    // Every thread goes into each READY and space update; quiet ones leave after 7 days.
    let threads: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM channels WHERE space_id = ? AND kind = 'thread'")
        .bind(&space_id)
        .fetch_one(&state.db)
        .await?;
    if threads >= MAX_THREADS {
        return Err(ApiError::bad_request("too_many_threads", "Hier gibt es gerade zu viele Threads. Alte verschwinden nach 7 Tagen Ruhe."));
    }
    let name = match req.name.as_deref().map(clean_name).transpose()?.flatten() {
        Some(n) => n,
        None => name_from_root(&root.content),
    };
    let id = Uuid::now_v7().to_string();
    // The parent is checked again in the insert itself: a channel deleted since would leave an orphan.
    let inserted = sqlx::query(
        "INSERT INTO channels (id, space_id, category_id, kind, name, topic, position, parent_id, root_message_id, creator_id, created_at) \
         SELECT ?, ?, NULL, 'thread', ?, NULL, 0, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM channels WHERE id = ? AND kind = 'text') \
         ON CONFLICT DO NOTHING",
    )
    .bind(&id)
    .bind(&space_id)
    .bind(&name)
    .bind(&channel_id)
    .bind(&mid)
    .bind(&claims.sub)
    .bind(now_millis())
    .bind(&channel_id)
    .execute(&state.db)
    .await?
    .rows_affected();
    if inserted == 0 {
        let exists: Option<String> =
            sqlx::query_scalar("SELECT id FROM channels WHERE root_message_id = ?").bind(&mid).fetch_optional(&state.db).await?;
        return Err(match exists {
            Some(_) => ApiError::new(StatusCode::CONFLICT, "thread_exists", "Zu dieser Nachricht gibt es schon einen Thread."),
            None => ApiError::bad_request("threads_unsupported", "Hier kann kein Thread gestartet werden."),
        });
    }
    let thread = find(&state.db, &id).await?.ok_or_else(ApiError::internal)?;
    state.hub.send(&Audience::All, &ServerFrame::ThreadCreate { thread: thread.clone() });
    Ok((StatusCode::CREATED, Json(thread)))
}

#[derive(Serialize)]
struct ThreadOut {
    thread: Thread,
    /// The root message, `null` once it was deleted or purged.
    root: Option<Message>,
}

/// `GET /threads/{id}` → `{thread, root}`.
async fn get_one(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(id): Path<String>,
) -> Result<Json<ThreadOut>, ApiError> {
    let thread = visible(&state.db, &claims.sub, &id).await?;
    let root = if thread.root_deleted { None } else { messages::load(&state.db, &thread.parent_id, &thread.root_message_id).await.ok() };
    Ok(Json(ThreadOut { thread, root }))
}

/// Creator or space owner.
async fn require_manager(db: &SqlitePool, user_id: &str, thread: &Thread) -> Result<(), ApiError> {
    if thread.creator_id.as_deref() == Some(user_id) || spaces::space_owner(db, &thread.space_id).await? == user_id {
        Ok(())
    } else {
        Err(forbidden())
    }
}

#[derive(Deserialize)]
struct RenameThread {
    name: String,
}

/// `PATCH /threads/{id}` `{name}` → `Thread`.
async fn rename(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(id): Path<String>,
    ApiJson(req): ApiJson<RenameThread>,
) -> Result<Json<Thread>, ApiError> {
    state.limiter.hit(MESSAGE_ACTION_PER_USER, &claims.sub)?;
    let thread = visible(&state.db, &claims.sub, &id).await?;
    require_manager(&state.db, &claims.sub, &thread).await?;
    let name = clean_name(&req.name)?.ok_or_else(|| ApiError::bad_request("invalid_name", "Der Thread braucht einen Namen."))?;
    if name == thread.name {
        return Ok(Json(thread));
    }
    sqlx::query("UPDATE channels SET name = ? WHERE id = ?").bind(&name).bind(&id).execute(&state.db).await?;
    let thread = find(&state.db, &id).await?.ok_or_else(thread_not_found)?;
    state.hub.send(&Audience::All, &ServerFrame::ThreadUpdate { thread: thread.clone() });
    Ok(Json(thread))
}

/// `DELETE /threads/{id}` → 204. Its messages go with it (with tombstones, so offline clients
/// drop their copies too).
async fn remove(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    state.limiter.hit(MESSAGE_ACTION_PER_USER, &claims.sub)?;
    let thread = visible(&state.db, &claims.sub, &id).await?;
    require_manager(&state.db, &claims.sub, &thread).await?;
    let mut tx = state.db.begin().await?;
    sqlx::query("INSERT OR REPLACE INTO tombstones (message_id, channel_id, deleted_at) SELECT id, channel_id, ? FROM messages WHERE channel_id = ?")
        .bind(now_millis())
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM messages WHERE channel_id = ?").bind(&id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM channels WHERE id = ? AND kind = 'thread'").bind(&id).execute(&mut *tx).await?;
    tx.commit().await?;
    crate::attachments::purge_soon(&state);
    state.hub.send(
        &Audience::All,
        &ServerFrame::ThreadDelete { thread_id: thread.id, parent_id: thread.parent_id, space_id: thread.space_id },
    );
    Ok(StatusCode::NO_CONTENT)
}
