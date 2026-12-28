//! Event cards ("Zusagen"): a title, a start time and an optional place attached to a message,
//! plus who said yes. The event and its RSVPs live and die with the message (ON DELETE CASCADE).
//!
//! Anyone who can write in the channel may create an event (with the message) and say yes or
//! withdraw. RSVPs are idempotent (`PUT` / `DELETE`); every change broadcasts the full list.

use std::{collections::HashMap, sync::Arc};

use axum::{
    Router,
    extract::{Path, State},
    http::StatusCode,
    routing::put,
};
use lumen_protocol::{Event, MAX_EVENT_TEXT_LEN, NewEvent, ServerFrame};
use sqlx::{SqliteConnection, SqlitePool};

use crate::{
    AppState,
    error::ApiError,
    extract::AuthUser,
    messages::writable,
    now_millis,
    ratelimit::MESSAGE_ACTION_PER_USER,
    spaces,
    users::{not_found, placeholders},
};

/// Rejects a start time before 2000 or after 2100 (a typo, not a plan).
const MIN_STARTS_AT: i64 = 946_684_800_000;
const MAX_STARTS_AT: i64 = 4_102_444_800_000;

pub fn routes() -> Router<Arc<AppState>> {
    Router::new().route(
        "/channels/{id}/messages/{mid}/rsvp",
        put(say_yes).delete(withdraw),
    )
}

/// Trims and checks the event of a new message.
pub fn validate(event: NewEvent) -> Result<NewEvent, ApiError> {
    let title = event.title.trim().to_owned();
    let place = event
        .place
        .map(|p| p.trim().to_owned())
        .filter(|p| !p.is_empty());
    if title.is_empty() {
        return Err(ApiError::bad_request(
            "invalid_event",
            "Der Termin braucht einen Titel.",
        ));
    }
    if title.chars().count() > MAX_EVENT_TEXT_LEN
        || place
            .as_ref()
            .is_some_and(|p| p.chars().count() > MAX_EVENT_TEXT_LEN)
    {
        return Err(ApiError::bad_request(
            "invalid_event",
            "Titel und Ort dürfen höchstens 100 Zeichen lang sein.",
        ));
    }
    if !(MIN_STARTS_AT..=MAX_STARTS_AT).contains(&event.starts_at) {
        return Err(ApiError::bad_request(
            "invalid_event",
            "Die Startzeit ist ungültig.",
        ));
    }
    Ok(NewEvent {
        title,
        starts_at: event.starts_at,
        place,
    })
}

/// Stores the (validated) event of a message inside its creating transaction.
pub async fn insert(
    tx: &mut SqliteConnection,
    message_id: &str,
    event: &NewEvent,
) -> Result<(), ApiError> {
    sqlx::query("INSERT INTO events (message_id, title, starts_at, place) VALUES (?, ?, ?, ?)")
        .bind(message_id)
        .bind(&event.title)
        .bind(event.starts_at)
        .bind(&event.place)
        .execute(tx)
        .await?;
    Ok(())
}

/// The events of the given messages, keyed by message id (for hydrating `Message`s).
pub async fn for_messages(
    db: &SqlitePool,
    ids: &[String],
) -> Result<HashMap<String, Event>, ApiError> {
    let mut out: HashMap<String, Event> = HashMap::new();
    for chunk in ids.chunks(500) {
        let sql = format!(
            "SELECT message_id, title, starts_at, place FROM events WHERE message_id IN ({})",
            placeholders(chunk.len())
        );
        let mut q =
            sqlx::query_as::<_, (String, String, i64, Option<String>)>(sqlx::AssertSqlSafe(sql));
        for id in chunk {
            q = q.bind(id);
        }
        for (mid, title, starts_at, place) in q.fetch_all(db).await? {
            out.insert(
                mid,
                Event {
                    title,
                    starts_at,
                    place,
                    rsvp_user_ids: vec![],
                },
            );
        }
        if out.is_empty() {
            continue;
        }
        let sql = format!(
            "SELECT message_id, user_id FROM event_rsvps WHERE message_id IN ({}) ORDER BY created_at, user_id",
            placeholders(chunk.len())
        );
        let mut q = sqlx::query_as::<_, (String, String)>(sqlx::AssertSqlSafe(sql));
        for id in chunk {
            q = q.bind(id);
        }
        for (mid, user_id) in q.fetch_all(db).await? {
            if let Some(e) = out.get_mut(&mid) {
                e.rsvp_user_ids.push(user_id);
            }
        }
    }
    Ok(out)
}

async fn rsvp_change(
    state: &AppState,
    user_id: &str,
    channel_id: String,
    mid: String,
    add: bool,
) -> Result<StatusCode, ApiError> {
    state.limiter.hit(MESSAGE_ACTION_PER_USER, user_id)?;
    // Withdrawing only needs membership (like removing a reaction); saying yes needs write access.
    let scope = if add {
        writable(&state.db, user_id, &channel_id).await?
    } else {
        spaces::resolve(&state.db, user_id, &channel_id).await?
    };
    let has_event: Option<i64> = sqlx::query_scalar(
        "SELECT 1 FROM events e JOIN messages m ON m.id = e.message_id WHERE e.message_id = ? AND m.channel_id = ?",
    )
    .bind(&mid)
    .bind(&channel_id)
    .fetch_optional(&state.db)
    .await?;
    if has_event.is_none() {
        return Err(not_found(
            "event_not_found",
            "Zu dieser Nachricht gibt es keinen Termin.",
        ));
    }
    let changed = if add {
        sqlx::query(
            "INSERT OR IGNORE INTO event_rsvps (message_id, user_id, created_at) VALUES (?, ?, ?)",
        )
        .bind(&mid)
        .bind(user_id)
        .bind(now_millis())
        .execute(&state.db)
        .await?
        .rows_affected()
    } else {
        sqlx::query("DELETE FROM event_rsvps WHERE message_id = ? AND user_id = ?")
            .bind(&mid)
            .bind(user_id)
            .execute(&state.db)
            .await?
            .rows_affected()
    };
    if changed > 0 {
        let rsvp_user_ids = for_messages(&state.db, std::slice::from_ref(&mid))
            .await?
            .remove(&mid)
            .map(|e| e.rsvp_user_ids)
            .unwrap_or_default();
        state.hub.send(
            &scope.audience(),
            &ServerFrame::RsvpUpdate {
                channel_id,
                message_id: mid,
                rsvp_user_ids,
            },
        );
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn say_yes(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((channel_id, mid)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    rsvp_change(&state, &claims.sub, channel_id, mid, true).await
}

async fn withdraw(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((channel_id, mid)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    rsvp_change(&state, &claims.sub, channel_id, mid, false).await
}
