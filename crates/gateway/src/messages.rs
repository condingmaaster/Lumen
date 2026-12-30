//! Relay-cache messages (max 7 days), edits, deletes with tombstones, reactions.

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{delete, get, patch, put},
};
use lumen_protocol::{
    AuthorPurge, ChannelKind, MAX_MESSAGE_LEN, Message, NewEvent, NewPoll, REPLY_PREVIEW_LEN, Reaction, ReplyPreview,
    ServerFrame, Tombstone,
};
use serde::Deserialize;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::{
    AppState,
    attachments,
    emoji,
    error::ApiError,
    events,
    polls,
    extract::{ApiJson, AuthUser},
    now_millis,
    ratelimit::{BURST_PER_USER, MESSAGE_ACTION_PER_USER, MESSAGE_PER_USER},
    realtime::Audience,
    spaces::{self, Scope, forbidden},
    users::{self, not_found, placeholders},
};

const DAY_MS: i64 = 24 * 60 * 60 * 1000;
pub const MESSAGE_TTL_MS: i64 = 7 * DAY_MS;
pub const TOMBSTONE_TTL_MS: i64 = 30 * DAY_MS;
const MAX_REACTIONS_PER_MESSAGE: i64 = 20;

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/channels/{id}/messages", get(list).post(create))
        .route("/channels/{id}/messages/{mid}", patch(edit).delete(remove))
        .route("/channels/{id}/messages/{mid}/reactions/{emoji}", put(react).delete(unreact))
        .route("/me/messages", delete(remove_all))
}

/// Drops cached messages older than 7 days and tombstones older than 30 days.
pub async fn purge(db: &SqlitePool) -> anyhow::Result<()> {
    let now = now_millis();
    sqlx::query("DELETE FROM messages WHERE created_at <= ?").bind(now - MESSAGE_TTL_MS).execute(db).await?;
    sqlx::query("DELETE FROM tombstones WHERE deleted_at <= ?").bind(now - TOMBSTONE_TTL_MS).execute(db).await?;
    crate::threads::purge(db).await?;
    Ok(())
}

/// Every "delete all my messages" so far (latest per user).
pub async fn author_purges(db: &SqlitePool) -> Result<Vec<AuthorPurge>, ApiError> {
    let rows: Vec<(String, i64)> = sqlx::query_as("SELECT user_id, purged_at FROM author_purges").fetch_all(db).await?;
    Ok(rows.into_iter().map(|(user_id, purged_at)| AuthorPurge { user_id, purged_at }).collect())
}

/// Deletes all of the caller's messages on the server and tells every client (now, and on their
/// next READY) to drop its local copies too. Other people's messages stay.
async fn remove_all(State(state): State<Arc<AppState>>, AuthUser(claims): AuthUser) -> Result<StatusCode, ApiError> {
    state.limiter.hit(MESSAGE_ACTION_PER_USER, &claims.sub)?;
    let now = now_millis();
    let threads = crate::threads::touched_by_author(&state.db, &claims.sub).await?;
    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM messages WHERE author_id = ?").bind(&claims.sub).execute(&mut *tx).await?;
    sqlx::query("INSERT OR REPLACE INTO author_purges (user_id, purged_at) VALUES (?, ?)")
        .bind(&claims.sub)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    attachments::purge_soon(&state);
    state.hub.send(&Audience::All, &ServerFrame::MessagesPurged { user_id: claims.sub, purged_at: now });
    // Reply counts and `root_deleted` of the threads these messages were in or hung off.
    if let Err(e) = crate::threads::broadcast_updates(&state, &threads).await {
        tracing::warn!("thread updates after purge failed: {e:?}");
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Tombstones in the user's channels deleted after `since`; none without `since` (a fresh
/// client has nothing to delete). Space channels and threads count even once deleted themselves
/// (every user is in the space), so an offline client drops their messages too.
pub async fn tombstones_since(db: &SqlitePool, user_id: &str, since: Option<i64>) -> Result<Vec<Tombstone>, ApiError> {
    let Some(since) = since else { return Ok(vec![]) };
    let rows: Vec<(String, String, i64)> = sqlx::query_as(
        "SELECT channel_id, message_id, deleted_at FROM tombstones \
         WHERE deleted_at > ? AND (channel_id NOT IN (SELECT id FROM dm_channels) \
             OR channel_id IN (SELECT channel_id FROM dm_members WHERE user_id = ?)) \
         ORDER BY deleted_at",
    )
    .bind(since)
    .bind(user_id)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(channel_id, message_id, deleted_at)| Tombstone { channel_id, message_id, deleted_at })
        .collect())
}

// ---- hydration -----------------------------------------------------------------------------

#[derive(sqlx::FromRow, Clone)]
pub(crate) struct MessageRow {
    id: String,
    channel_id: String,
    author_id: String,
    content: String,
    reply_to_id: Option<String>,
    created_at: i64,
    edited_at: Option<i64>,
}

pub(crate) const MESSAGE_COLS: &str = "id, channel_id, author_id, content, reply_to_id, created_at, edited_at";

async fn reactions_for(db: &SqlitePool, ids: &[String]) -> Result<HashMap<String, Vec<Reaction>>, ApiError> {
    let mut out: HashMap<String, Vec<Reaction>> = HashMap::new();
    for chunk in ids.chunks(500) {
        let sql = format!(
            "SELECT message_id, emoji, user_id, burst FROM reactions WHERE message_id IN ({}) \
             ORDER BY message_id, created_at, user_id",
            placeholders(chunk.len())
        );
        let mut q = sqlx::query_as::<_, (String, String, String, bool)>(sqlx::AssertSqlSafe(sql));
        for id in chunk {
            q = q.bind(id);
        }
        for (mid, emoji, user_id, burst) in q.fetch_all(db).await? {
            let list = out.entry(mid).or_default();
            let r = match list.iter().position(|r| r.emoji == emoji) {
                Some(i) => &mut list[i],
                None => {
                    list.push(Reaction { emoji, user_ids: vec![], burst_user_ids: vec![] });
                    list.last_mut().expect("just pushed")
                }
            };
            if burst {
                r.burst_user_ids.push(user_id.clone());
            }
            r.user_ids.push(user_id);
        }
    }
    Ok(out)
}

/// Which of `ids` are pinned.
async fn pinned_of(db: &SqlitePool, ids: &[String]) -> Result<HashSet<String>, ApiError> {
    let mut out = HashSet::new();
    for chunk in ids.chunks(500) {
        let sql = format!("SELECT message_id FROM pins WHERE message_id IN ({})", placeholders(chunk.len()));
        let mut q = sqlx::query_scalar::<_, String>(sqlx::AssertSqlSafe(sql));
        for id in chunk {
            q = q.bind(id);
        }
        out.extend(q.fetch_all(db).await?);
    }
    Ok(out)
}

/// Turns rows into full `Message`s (authors, reply previews, reactions, pinned), in the given order.
/// `nonce` is `null`.
pub(crate) async fn hydrate(db: &SqlitePool, rows: Vec<MessageRow>) -> Result<Vec<Message>, ApiError> {
    let reply_ids: Vec<String> = rows.iter().filter_map(|r| r.reply_to_id.clone()).collect();
    let mut replies: HashMap<String, MessageRow> = HashMap::new();
    for chunk in reply_ids.chunks(500) {
        let sql = format!("SELECT {MESSAGE_COLS} FROM messages WHERE id IN ({})", placeholders(chunk.len()));
        let mut q = sqlx::query_as::<_, MessageRow>(sqlx::AssertSqlSafe(sql));
        for id in chunk {
            q = q.bind(id);
        }
        for r in q.fetch_all(db).await? {
            replies.insert(r.id.clone(), r);
        }
    }
    let mut author_ids: Vec<String> = rows.iter().map(|r| r.author_id.clone()).collect();
    author_ids.extend(replies.values().map(|r| r.author_id.clone()));
    author_ids.sort();
    author_ids.dedup();
    let authors = users::public_users(db, &author_ids).await?;
    let ids: Vec<String> = rows.iter().map(|r| r.id.clone()).collect();
    let mut reactions = reactions_for(db, &ids).await?;
    let mut files = attachments::for_messages(db, &ids).await?;
    let pinned = pinned_of(db, &ids).await?;
    let mut event_cards = events::for_messages(db, &ids).await?;
    let mut poll_cards = polls::for_messages(db, &ids).await?;

    Ok(rows
        .into_iter()
        .filter_map(|r| {
            let author = authors.get(&r.author_id)?.clone();
            let reply_to = r.reply_to_id.as_ref().and_then(|rid| replies.get(rid)).and_then(|rep| {
                Some(ReplyPreview {
                    id: rep.id.clone(),
                    author: authors.get(&rep.author_id)?.clone(),
                    content: rep.content.chars().take(REPLY_PREVIEW_LEN).collect(),
                })
            });
            Some(Message {
                reactions: reactions.remove(&r.id).unwrap_or_default(),
                attachments: files.remove(&r.id).unwrap_or_default(),
                pinned: pinned.contains(&r.id),
                event: event_cards.remove(&r.id),
                poll: poll_cards.remove(&r.id),
                id: r.id,
                channel_id: r.channel_id,
                author,
                content: r.content,
                nonce: None,
                reply_to,
                created_at: r.created_at,
                edited_at: r.edited_at,
            })
        })
        .collect())
}

pub(crate) async fn message_row(db: &SqlitePool, channel_id: &str, id: &str) -> Result<MessageRow, ApiError> {
    sqlx::query_as::<_, MessageRow>(sqlx::AssertSqlSafe(format!("SELECT {MESSAGE_COLS} FROM messages WHERE id = ? AND channel_id = ?")))
        .bind(id)
        .bind(channel_id)
        .fetch_optional(db)
        .await?
        .ok_or_else(message_not_found)
}

pub(crate) async fn load(db: &SqlitePool, channel_id: &str, id: &str) -> Result<Message, ApiError> {
    let row = message_row(db, channel_id, id).await?;
    hydrate(db, vec![row]).await?.pop().ok_or_else(message_not_found)
}

fn message_not_found() -> ApiError {
    not_found("message_not_found", "Diese Nachricht wurde nicht gefunden.")
}

/// Who may manage someone's message (delete it; pin it in a space channel): its author, and in space
/// channels the space owner (there are no roles yet).
pub(crate) async fn may_manage(db: &SqlitePool, user_id: &str, scope: &Scope, row: &MessageRow) -> Result<bool, ApiError> {
    Ok(row.author_id == user_id
        || match scope {
            Scope::Space { space_id, .. } => spaces::space_owner(db, space_id).await? == user_id,
            Scope::Dm { .. } => false,
        })
}

// ---- shared operations (REST + WS) -----------------------------------------------------------

/// `allow_empty`: the message carries attachments, an event or a poll, so text is optional.
fn validate_content(content: &str, allow_empty: bool) -> Result<(), ApiError> {
    if content.trim().is_empty() && !allow_empty {
        return Err(ApiError::bad_request("empty_message", "Die Nachricht ist leer."));
    }
    if content.chars().count() > MAX_MESSAGE_LEN {
        return Err(ApiError::bad_request("message_too_long", "Die Nachricht darf höchstens 4000 Zeichen lang sein."));
    }
    Ok(())
}

/// Resolves a channel the user may *write* to: text channels and DMs (not voice channels,
/// not 1:1 DMs with a block in either direction).
pub async fn writable(db: &SqlitePool, user_id: &str, channel_id: &str) -> Result<Scope, ApiError> {
    let scope = spaces::resolve(db, user_id, channel_id).await?;
    if let Scope::Space { kind: ChannelKind::Voice, .. } = scope {
        return Err(ApiError::bad_request("not_a_text_channel", "In Sprachkanäle kann nicht geschrieben werden."));
    }
    spaces::check_not_blocked(db, user_id, &scope).await?;
    Ok(scope)
}

/// Stores and delivers a new message. The author's sockets get the frame with `nonce`,
/// everyone else with `nonce: null`. Returns the message as the author sees it.
#[allow(clippy::too_many_arguments)]
pub async fn send(
    state: &AppState,
    user_id: &str,
    channel_id: &str,
    content: String,
    nonce: Option<String>,
    reply_to: Option<String>,
    attachment_ids: Vec<String>,
    event: Option<NewEvent>,
    poll: Option<NewPoll>,
) -> Result<Message, ApiError> {
    send_inner(state, user_id, channel_id, content, nonce, reply_to, attachment_ids, event, poll, true).await
}

/// [`send`] for server-side authors (the Discord mirror bot): plain text, no per-user rate limit,
/// so catching up on a batch of posts is not throttled.
pub async fn send_as_bot(state: &AppState, bot_id: &str, channel_id: &str, content: String) -> Result<Message, ApiError> {
    send_inner(state, bot_id, channel_id, content, None, None, vec![], None, None, false).await
}

#[allow(clippy::too_many_arguments)]
async fn send_inner(
    state: &AppState,
    user_id: &str,
    channel_id: &str,
    content: String,
    nonce: Option<String>,
    reply_to: Option<String>,
    attachment_ids: Vec<String>,
    event: Option<NewEvent>,
    poll: Option<NewPoll>,
    rate_limited: bool,
) -> Result<Message, ApiError> {
    validate_content(&content, !attachment_ids.is_empty() || event.is_some() || poll.is_some())?;
    if event.is_some() && poll.is_some() {
        return Err(ApiError::bad_request("invalid_poll", "Eine Nachricht kann nicht Termin und Umfrage zugleich sein."));
    }
    let event = event.map(events::validate).transpose()?;
    let poll = poll.map(polls::validate).transpose()?;
    if attachment_ids.len() > attachments::MAX_ATTACHMENTS_PER_MESSAGE {
        return Err(ApiError::bad_request("too_many_attachments", "Höchstens 10 Anhänge pro Nachricht."));
    }
    if nonce.as_ref().is_some_and(|n| n.len() > 64) {
        return Err(ApiError::bad_request("invalid_nonce", "Die Nonce darf höchstens 64 Zeichen lang sein."));
    }
    if rate_limited {
        state.limiter.hit(MESSAGE_PER_USER, user_id)?;
    }
    let scope = writable(&state.db, user_id, channel_id).await?;
    if let Some(sticker) = emoji::sticker_marker(&content)
        && !emoji::sticker_exists(&state.db, sticker).await?
    {
        return Err(ApiError::bad_request("invalid_sticker", "Diesen Sticker gibt es nicht (mehr)."));
    }
    if let Some(rid) = &reply_to {
        let exists: Option<i64> = sqlx::query_scalar("SELECT 1 FROM messages WHERE id = ? AND channel_id = ?")
            .bind(rid)
            .bind(channel_id)
            .fetch_optional(&state.db)
            .await?;
        if exists.is_none() {
            return Err(ApiError::bad_request(
                "invalid_reply",
                "Die Nachricht, auf die du antwortest, ist nicht (mehr) verfügbar.",
            ));
        }
    }
    let row = MessageRow {
        id: Uuid::now_v7().to_string(),
        channel_id: channel_id.to_owned(),
        author_id: user_id.to_owned(),
        content,
        reply_to_id: reply_to,
        created_at: now_millis(),
        edited_at: None,
    };
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "INSERT INTO messages (id, channel_id, author_id, content, reply_to_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&row.id)
    .bind(&row.channel_id)
    .bind(&row.author_id)
    .bind(&row.content)
    .bind(&row.reply_to_id)
    .bind(row.created_at)
    .execute(&mut *tx)
    .await?;
    attachments::claim(&mut tx, &attachment_ids, user_id, channel_id, &row.id, row.created_at).await?;
    if let Some(event) = &event {
        events::insert(&mut tx, &row.id, event).await?;
    }
    if let Some(poll) = &poll {
        polls::insert(&mut tx, &row.id, poll).await?;
    }
    tx.commit().await?;
    let created_at = row.created_at;
    if scope.is_dm() {
        sqlx::query("UPDATE dm_channels SET last_message_at = ? WHERE id = ?")
            .bind(row.created_at)
            .bind(channel_id)
            .execute(&state.db)
            .await?;
    }
    let mut message = hydrate(&state.db, vec![row]).await?.pop().ok_or_else(ApiError::internal)?;
    let others = ServerFrame::MessageCreate { message: message.clone() };
    message.nonce = nonce;
    let mine = ServerFrame::MessageCreate { message: message.clone() };
    state.hub.send_split(&scope.audience(), user_id, &mine, &others);
    if !scope.is_dm() {
        // After the message itself, so clients already have it when the reply count moves. The message
        // is stored and sent by now: a failure here must not make the sender retry it.
        if let Err(e) = crate::threads::on_message(state, channel_id, created_at).await {
            tracing::warn!("thread update after message failed: {e:?}");
        }
    }
    Ok(message)
}

// ---- REST ----------------------------------------------------------------------------------

#[derive(Deserialize)]
struct ListQuery {
    before: Option<String>,
    after: Option<String>,
    limit: Option<i64>,
}

/// `before`/`after` are message ids (UUID v7, so they sort by time). Without `after` the
/// newest `limit` messages (before `before`) are returned; with `after` the oldest ones after it.
/// Always ascending.
async fn list(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(channel_id): Path<String>,
    Query(q): Query<ListQuery>,
) -> Result<Json<Vec<Message>>, ApiError> {
    spaces::resolve(&state.db, &claims.sub, &channel_id).await?;
    let limit = q.limit.unwrap_or(50).clamp(1, 100);
    let min_created = now_millis() - MESSAGE_TTL_MS;
    let mut sql = format!("SELECT {MESSAGE_COLS} FROM messages WHERE channel_id = ? AND created_at > ?");
    if q.before.is_some() {
        sql.push_str(" AND id < ?");
    }
    if q.after.is_some() {
        sql.push_str(" AND id > ?");
    }
    let ascending = q.after.is_some() && q.before.is_none();
    sql.push_str(if ascending { " ORDER BY id ASC LIMIT ?" } else { " ORDER BY id DESC LIMIT ?" });
    let mut query = sqlx::query_as::<_, MessageRow>(sqlx::AssertSqlSafe(sql)).bind(&channel_id).bind(min_created);
    if let Some(b) = &q.before {
        query = query.bind(b);
    }
    if let Some(a) = &q.after {
        query = query.bind(a);
    }
    let mut rows = query.bind(limit).fetch_all(&state.db).await?;
    if !ascending {
        rows.reverse();
    }
    Ok(Json(hydrate(&state.db, rows).await?))
}

#[derive(Deserialize)]
struct CreateMessage {
    content: String,
    nonce: Option<String>,
    reply_to: Option<String>,
    #[serde(default)]
    attachments: Vec<String>,
    event: Option<NewEvent>,
    poll: Option<NewPoll>,
}

async fn create(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(channel_id): Path<String>,
    ApiJson(req): ApiJson<CreateMessage>,
) -> Result<Json<Message>, ApiError> {
    Ok(Json(send(&state, &claims.sub, &channel_id, req.content, req.nonce, req.reply_to, req.attachments, req.event, req.poll).await?))
}

#[derive(Deserialize)]
struct EditMessage {
    content: String,
}

async fn edit(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((channel_id, mid)): Path<(String, String)>,
    ApiJson(req): ApiJson<EditMessage>,
) -> Result<Json<Message>, ApiError> {
    state.limiter.hit(MESSAGE_ACTION_PER_USER, &claims.sub)?;
    let scope = spaces::resolve(&state.db, &claims.sub, &channel_id).await?;
    let row = message_row(&state.db, &channel_id, &mid).await?;
    if row.author_id != claims.sub {
        return Err(forbidden());
    }
    // Like sending: once blocked, no new text reaches the other side of a DM.
    spaces::check_not_blocked(&state.db, &claims.sub, &scope).await?;
    let has_files: Option<i64> = sqlx::query_scalar(
        "SELECT 1 FROM attachments WHERE message_id = ?1 UNION ALL SELECT 1 FROM events WHERE message_id = ?1 UNION ALL SELECT 1 FROM polls WHERE message_id = ?1 LIMIT 1",
    )
        .bind(&mid)
        .fetch_optional(&state.db)
        .await?;
    validate_content(&req.content, has_files.is_some())?;
    sqlx::query("UPDATE messages SET content = ?, edited_at = ? WHERE id = ?")
        .bind(&req.content)
        .bind(now_millis())
        .bind(&mid)
        .execute(&state.db)
        .await?;
    let message = load(&state.db, &channel_id, &mid).await?;
    state.hub.send(&scope.audience(), &ServerFrame::MessageUpdate { message: message.clone() });
    Ok(Json(message))
}

async fn remove(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((channel_id, mid)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    state.limiter.hit(MESSAGE_ACTION_PER_USER, &claims.sub)?;
    let scope = spaces::resolve(&state.db, &claims.sub, &channel_id).await?;
    let row = message_row(&state.db, &channel_id, &mid).await?;
    if !may_manage(&state.db, &claims.sub, &scope, &row).await? {
        return Err(forbidden());
    }
    let mut tx = state.db.begin().await?;
    // Its pin and reactions go with it (ON DELETE CASCADE); `message_delete` also means unpinned.
    sqlx::query("DELETE FROM messages WHERE id = ?").bind(&mid).execute(&mut *tx).await?;
    sqlx::query("INSERT OR REPLACE INTO tombstones (message_id, channel_id, deleted_at) VALUES (?, ?, ?)")
        .bind(&mid)
        .bind(&channel_id)
        .bind(now_millis())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    attachments::purge_soon(&state);
    let in_space = !scope.is_dm();
    state.hub.send(&scope.audience(), &ServerFrame::MessageDelete { channel_id: channel_id.clone(), message_id: mid.clone() });
    if in_space {
        crate::threads::on_message_deleted(&state, &channel_id, &mid).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

fn valid_emoji(e: &str) -> bool {
    let n = e.chars().count();
    (1..=16).contains(&n)
        && e.len() <= 64
        && !e.chars().any(|c| c.is_whitespace() || c.is_control())
        && !e.is_ascii()
}

async fn reaction_change(
    state: &AppState,
    user_id: &str,
    channel_id: String,
    mid: String,
    emoji: String,
    add: bool,
    burst: bool,
) -> Result<StatusCode, ApiError> {
    // A custom emoji may have been deleted since it was added; only adding needs it to exist.
    let valid = match emoji::custom_reaction_id(&emoji) {
        Some(id) => !add || emoji::emoji_exists(&state.db, id).await?,
        None => valid_emoji(&emoji),
    };
    if !valid {
        return Err(ApiError::bad_request("invalid_emoji", "Das ist kein gültiges Emoji."));
    }
    state.limiter.hit(MESSAGE_ACTION_PER_USER, user_id)?;
    if add && burst {
        state.limiter.hit(BURST_PER_USER, user_id)?;
    }
    let scope = if add {
        writable(&state.db, user_id, &channel_id).await?
    } else {
        spaces::resolve(&state.db, user_id, &channel_id).await?
    };
    message_row(&state.db, &channel_id, &mid).await?;
    let changed = if add {
        // An existing normal reaction becomes a super one; never the other way round. The cap on
        // distinct emojis is part of the statement, so parallel adds cannot all pass a separate count.
        let changed = sqlx::query(
            "INSERT INTO reactions (message_id, emoji, user_id, created_at, burst) \
             SELECT ?, ?, ?, ?, ? \
             WHERE (SELECT COUNT(DISTINCT emoji) FROM reactions WHERE message_id = ? AND emoji != ?) < ? \
             ON CONFLICT (message_id, emoji, user_id) DO UPDATE SET burst = excluded.burst WHERE burst < excluded.burst",
        )
        .bind(&mid)
        .bind(&emoji)
        .bind(user_id)
        .bind(now_millis())
        .bind(burst)
        .bind(&mid)
        .bind(&emoji)
        .bind(MAX_REACTIONS_PER_MESSAGE)
        .execute(&state.db)
        .await?
        .rows_affected();
        if changed == 0 {
            // Nothing written: either the reaction was already there as is, or the cap kept it out.
            let has: Option<i64> = sqlx::query_scalar("SELECT 1 FROM reactions WHERE message_id = ? AND emoji = ? AND user_id = ?")
                .bind(&mid)
                .bind(&emoji)
                .bind(user_id)
                .fetch_optional(&state.db)
                .await?;
            if has.is_none() {
                return Err(ApiError::bad_request("too_many_reactions", "Diese Nachricht hat schon zu viele Reaktionen."));
            }
        }
        changed
    } else {
        sqlx::query("DELETE FROM reactions WHERE message_id = ? AND emoji = ? AND user_id = ?")
            .bind(&mid)
            .bind(&emoji)
            .bind(user_id)
            .execute(&state.db)
            .await?
            .rows_affected()
    };
    if changed > 0 {
        let reactions = reactions_for(&state.db, std::slice::from_ref(&mid)).await?.remove(&mid).unwrap_or_default();
        state.hub.send(&scope.audience(), &ServerFrame::ReactionUpdate { channel_id, message_id: mid, reactions });
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct ReactQuery {
    /// `?burst=true`: a super reaction.
    #[serde(default)]
    burst: bool,
}

async fn react(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((channel_id, mid, emoji)): Path<(String, String, String)>,
    Query(q): Query<ReactQuery>,
) -> Result<StatusCode, ApiError> {
    reaction_change(&state, &claims.sub, channel_id, mid, emoji, true, q.burst).await
}

async fn unreact(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((channel_id, mid, emoji)): Path<(String, String, String)>,
) -> Result<StatusCode, ApiError> {
    reaction_change(&state, &claims.sub, channel_id, mid, emoji, false, false).await
}
