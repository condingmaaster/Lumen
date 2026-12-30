//! Polls ("Umfragen"): a question with 2–10 answer options attached to a message, plus who voted
//! for which. The poll, its options and votes live and die with the message (ON DELETE CASCADE).
//!
//! Anyone who can write in the channel may create a poll (with the message) and vote; unvoting
//! only needs membership. Votes are idempotent (`PUT` / `DELETE`); in a single-choice poll a vote
//! replaces my previous one. The author can close the poll (no more votes). Every change
//! broadcasts the full poll.

use std::{collections::HashMap, sync::Arc};

use axum::{
    Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{post, put},
};
use lumen_protocol::{
    MAX_POLL_OPTION_LEN, MAX_POLL_OPTIONS, MAX_POLL_QUESTION_LEN, MIN_POLL_OPTIONS, NewPoll, Poll,
    PollOption, ServerFrame,
};
use sqlx::{SqliteConnection, SqlitePool};

use crate::{
    AppState,
    error::ApiError,
    extract::AuthUser,
    messages::writable,
    now_millis,
    ratelimit::MESSAGE_ACTION_PER_USER,
    spaces::{self, Scope, forbidden},
    users::{not_found, placeholders},
};

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route(
            "/channels/{id}/messages/{mid}/poll/votes/{option}",
            put(vote).delete(unvote),
        )
        .route("/channels/{id}/messages/{mid}/poll/close", post(close))
}

fn invalid(message: &'static str) -> ApiError {
    ApiError::bad_request("invalid_poll", message)
}

/// Line breaks and other hidden characters become spaces (a poll line is one line), then trimmed.
fn clean_text(raw: &str) -> String {
    let s: String = raw.chars().map(|c| if crate::auth::validate::is_hidden(c) { ' ' } else { c }).collect();
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Trims and checks the poll of a new message.
pub fn validate(poll: NewPoll) -> Result<NewPoll, ApiError> {
    let question = clean_text(&poll.question);
    if question.is_empty() {
        return Err(invalid("Die Umfrage braucht eine Frage."));
    }
    if question.chars().count() > MAX_POLL_QUESTION_LEN {
        return Err(invalid("Die Frage darf höchstens 300 Zeichen lang sein."));
    }
    let options: Vec<String> = poll
        .options
        .into_iter()
        .map(|o| clean_text(&o))
        .collect();
    if !(MIN_POLL_OPTIONS..=MAX_POLL_OPTIONS).contains(&options.len()) {
        return Err(invalid("Eine Umfrage hat 2 bis 10 Antworten."));
    }
    if options.iter().any(|o| o.is_empty()) {
        return Err(invalid("Antworten dürfen nicht leer sein."));
    }
    if options
        .iter()
        .any(|o| o.chars().count() > MAX_POLL_OPTION_LEN)
    {
        return Err(invalid("Antworten dürfen höchstens 80 Zeichen lang sein."));
    }
    if options.iter().enumerate().any(|(i, o)| options[..i].iter().any(|p| p.to_lowercase() == o.to_lowercase())) {
        return Err(invalid("Zwei Antworten sind gleich."));
    }
    Ok(NewPoll {
        question,
        options,
        multi: poll.multi,
    })
}

/// Stores the (validated) poll of a message inside its creating transaction.
pub async fn insert(
    tx: &mut SqliteConnection,
    message_id: &str,
    poll: &NewPoll,
) -> Result<(), ApiError> {
    sqlx::query("INSERT INTO polls (message_id, question, multi) VALUES (?, ?, ?)")
        .bind(message_id)
        .bind(&poll.question)
        .bind(poll.multi)
        .execute(&mut *tx)
        .await?;
    for (idx, text) in poll.options.iter().enumerate() {
        sqlx::query("INSERT INTO poll_options (message_id, idx, text) VALUES (?, ?, ?)")
            .bind(message_id)
            .bind(idx as i64)
            .bind(text)
            .execute(&mut *tx)
            .await?;
    }
    Ok(())
}

/// The polls of the given messages, keyed by message id (for hydrating `Message`s).
pub async fn for_messages(
    db: &SqlitePool,
    ids: &[String],
) -> Result<HashMap<String, Poll>, ApiError> {
    let mut out: HashMap<String, Poll> = HashMap::new();
    for chunk in ids.chunks(500) {
        let sql = format!(
            "SELECT message_id, question, multi, closed_at IS NOT NULL FROM polls WHERE message_id IN ({})",
            placeholders(chunk.len())
        );
        let mut q = sqlx::query_as::<_, (String, String, bool, bool)>(sqlx::AssertSqlSafe(sql));
        for id in chunk {
            q = q.bind(id);
        }
        let mut found = false;
        for (mid, question, multi, closed) in q.fetch_all(db).await? {
            found = true;
            out.insert(
                mid,
                Poll {
                    question,
                    multi,
                    closed,
                    options: vec![],
                },
            );
        }
        if !found {
            continue;
        }
        let sql = format!(
            "SELECT message_id, text FROM poll_options WHERE message_id IN ({}) ORDER BY message_id, idx",
            placeholders(chunk.len())
        );
        let mut q = sqlx::query_as::<_, (String, String)>(sqlx::AssertSqlSafe(sql));
        for id in chunk {
            q = q.bind(id);
        }
        for (mid, text) in q.fetch_all(db).await? {
            if let Some(p) = out.get_mut(&mid) {
                p.options.push(PollOption {
                    text,
                    voter_ids: vec![],
                });
            }
        }
        let sql = format!(
            "SELECT message_id, idx, user_id FROM poll_votes WHERE message_id IN ({}) ORDER BY created_at, user_id",
            placeholders(chunk.len())
        );
        let mut q = sqlx::query_as::<_, (String, i64, String)>(sqlx::AssertSqlSafe(sql));
        for id in chunk {
            q = q.bind(id);
        }
        for (mid, idx, user_id) in q.fetch_all(db).await? {
            if let Some(o) = out
                .get_mut(&mid)
                .and_then(|p| p.options.get_mut(idx as usize))
            {
                o.voter_ids.push(user_id);
            }
        }
    }
    Ok(out)
}

/// The poll of a message in this channel: (multi, closed, number of options, author id).
async fn poll_meta(
    db: &SqlitePool,
    channel_id: &str,
    mid: &str,
) -> Result<(bool, bool, i64, String), ApiError> {
    sqlx::query_as::<_, (bool, bool, i64, String)>(
        "SELECT p.multi, p.closed_at IS NOT NULL, \
         (SELECT COUNT(*) FROM poll_options o WHERE o.message_id = p.message_id), m.author_id \
         FROM polls p JOIN messages m ON m.id = p.message_id WHERE p.message_id = ? AND m.channel_id = ?",
    )
    .bind(mid)
    .bind(channel_id)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| {
        not_found(
            "poll_not_found",
            "Zu dieser Nachricht gibt es keine Umfrage.",
        )
    })
}

fn closed_error() -> ApiError {
    ApiError::bad_request("poll_closed", "Die Umfrage ist beendet.")
}

/// Sends the full poll to everyone in the channel.
async fn broadcast(
    state: &AppState,
    scope: &Scope,
    channel_id: String,
    mid: String,
) -> Result<(), ApiError> {
    if let Some(poll) = for_messages(&state.db, std::slice::from_ref(&mid))
        .await?
        .remove(&mid)
    {
        state.hub.send(
            &scope.audience(),
            &ServerFrame::PollUpdate {
                channel_id,
                message_id: mid,
                poll,
            },
        );
    }
    Ok(())
}

async fn vote_change(
    state: &AppState,
    user_id: &str,
    channel_id: String,
    mid: String,
    option: i64,
    add: bool,
) -> Result<StatusCode, ApiError> {
    state.limiter.hit(MESSAGE_ACTION_PER_USER, user_id)?;
    // Unvoting only needs membership (like removing a reaction); voting needs write access.
    let scope = if add {
        writable(&state.db, user_id, &channel_id).await?
    } else {
        spaces::resolve(&state.db, user_id, &channel_id).await?
    };
    let (multi, closed, count, _) = poll_meta(&state.db, &channel_id, &mid).await?;
    if !(0..count).contains(&option) {
        return Err(not_found(
            "poll_option_not_found",
            "Diese Antwort gibt es nicht.",
        ));
    }
    if closed {
        return Err(closed_error());
    }
    // Every statement re-checks that the poll is still open, so a vote racing the author's close
    // cannot slip in after it.
    let mut tx = state.db.begin().await?;
    let mut changed = 0;
    if add {
        if !multi {
            changed += sqlx::query(
                "DELETE FROM poll_votes WHERE message_id = ? AND user_id = ? AND idx <> ? AND EXISTS (SELECT 1 FROM polls WHERE message_id = ? AND closed_at IS NULL)",
            )
            .bind(&mid)
            .bind(user_id)
            .bind(option)
            .bind(&mid)
            .execute(&mut *tx)
            .await?
            .rows_affected();
        }
        changed += sqlx::query(
            "INSERT OR IGNORE INTO poll_votes (message_id, idx, user_id, created_at) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM polls WHERE message_id = ? AND closed_at IS NULL)",
        )
        .bind(&mid)
        .bind(option)
        .bind(user_id)
        .bind(now_millis())
        .bind(&mid)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    } else {
        changed += sqlx::query(
            "DELETE FROM poll_votes WHERE message_id = ? AND idx = ? AND user_id = ? AND EXISTS (SELECT 1 FROM polls WHERE message_id = ? AND closed_at IS NULL)",
        )
        .bind(&mid)
        .bind(option)
        .bind(user_id)
        .bind(&mid)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    }
    tx.commit().await?;
    if changed > 0 {
        broadcast(state, &scope, channel_id, mid).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn vote(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((channel_id, mid, option)): Path<(String, String, i64)>,
) -> Result<StatusCode, ApiError> {
    vote_change(&state, &claims.sub, channel_id, mid, option, true).await
}

async fn unvote(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((channel_id, mid, option)): Path<(String, String, i64)>,
) -> Result<StatusCode, ApiError> {
    vote_change(&state, &claims.sub, channel_id, mid, option, false).await
}

/// Closes the poll (author only, idempotent): votes stay, no new ones.
async fn close(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((channel_id, mid)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    state.limiter.hit(MESSAGE_ACTION_PER_USER, &claims.sub)?;
    let scope = spaces::resolve(&state.db, &claims.sub, &channel_id).await?;
    let (_, closed, _, author_id) = poll_meta(&state.db, &channel_id, &mid).await?;
    if author_id != claims.sub {
        return Err(forbidden());
    }
    if !closed {
        sqlx::query("UPDATE polls SET closed_at = ? WHERE message_id = ? AND closed_at IS NULL")
            .bind(now_millis())
            .bind(&mid)
            .execute(&state.db)
            .await?;
        broadcast(&state, &scope, channel_id, mid).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}
