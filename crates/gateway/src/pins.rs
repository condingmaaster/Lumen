//! Pinned messages ("Anheften"), at most 50 per channel.
//!
//! In DMs and group DMs every member may pin and unpin; in space channels whoever may manage the
//! message (`messages::may_manage`: its author or the space owner, there are no roles yet). Pins
//! live as long as their message (ON DELETE CASCADE), so at most as long as the 7-day relay cache.
//! Pinning a pinned message or unpinning one that is not pinned changes nothing and sends no frame.

use std::{collections::HashMap, sync::Arc};

use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, put},
};
use lumen_protocol::{Message, ServerFrame};

use crate::{
    AppState,
    error::ApiError,
    extract::AuthUser,
    messages::{self, MESSAGE_COLS, MESSAGE_TTL_MS, MessageRow},
    now_millis,
    ratelimit::MESSAGE_ACTION_PER_USER,
    spaces::{self, Scope, forbidden},
    users::placeholders,
};

pub const MAX_PINS_PER_CHANNEL: i64 = 50;

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/channels/{id}/pins", get(list))
        .route("/channels/{id}/pins/{mid}", put(pin).delete(unpin))
}

/// The channel's pinned messages, newest pin first.
async fn list(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(channel_id): Path<String>,
) -> Result<Json<Vec<Message>>, ApiError> {
    spaces::resolve(&state.db, &claims.sub, &channel_id).await?;
    let order: Vec<String> = sqlx::query_scalar(
        "SELECT message_id FROM pins WHERE channel_id = ? ORDER BY pinned_at DESC, message_id DESC",
    )
    .bind(&channel_id)
    .fetch_all(&state.db)
    .await?;
    if order.is_empty() {
        return Ok(Json(vec![]));
    }
    // Like the message list: nothing past the 7 days, even before the hourly purge got to it.
    let sql = format!(
        "SELECT {MESSAGE_COLS} FROM messages WHERE channel_id = ? AND created_at > ? AND id IN ({})",
        placeholders(order.len())
    );
    let mut q = sqlx::query_as::<_, MessageRow>(sqlx::AssertSqlSafe(sql))
        .bind(&channel_id)
        .bind(now_millis() - MESSAGE_TTL_MS);
    for id in &order {
        q = q.bind(id);
    }
    let rank: HashMap<&str, usize> = order
        .iter()
        .enumerate()
        .map(|(i, id)| (id.as_str(), i))
        .collect();
    let mut pinned = messages::hydrate(&state.db, q.fetch_all(&state.db).await?).await?;
    pinned.sort_by_key(|m| rank.get(m.id.as_str()).copied().unwrap_or(usize::MAX));
    Ok(Json(pinned))
}

/// Whether `user_id` may pin or unpin this message: any member in DMs, see `messages::may_manage` in spaces.
async fn may_pin(
    state: &AppState,
    user_id: &str,
    scope: &Scope,
    row: &MessageRow,
) -> Result<bool, ApiError> {
    Ok(scope.is_dm() || messages::may_manage(&state.db, user_id, scope, row).await?)
}

async fn pin_change(
    state: &AppState,
    user_id: &str,
    channel_id: String,
    mid: String,
    pin: bool,
) -> Result<StatusCode, ApiError> {
    state.limiter.hit(MESSAGE_ACTION_PER_USER, user_id)?;
    let scope = if pin {
        messages::writable(&state.db, user_id, &channel_id).await?
    } else {
        spaces::resolve(&state.db, user_id, &channel_id).await?
    };
    let row = messages::message_row(&state.db, &channel_id, &mid).await?;
    if !may_pin(state, user_id, &scope, &row).await? {
        return Err(forbidden());
    }
    let changed = if pin {
        // The cap is part of the statement, so parallel pins cannot all pass a separate count.
        let changed = sqlx::query(
            "INSERT INTO pins (message_id, channel_id, pinned_by, pinned_at) SELECT ?, ?, ?, ? \
             WHERE (SELECT COUNT(*) FROM pins WHERE channel_id = ?) < ? \
             ON CONFLICT (message_id) DO NOTHING",
        )
        .bind(&mid)
        .bind(&channel_id)
        .bind(user_id)
        .bind(now_millis())
        .bind(&channel_id)
        .bind(MAX_PINS_PER_CHANNEL)
        .execute(&state.db)
        .await?
        .rows_affected();
        if changed == 0 {
            // Nothing written: either it was pinned already, or the channel is full.
            let has: Option<i64> = sqlx::query_scalar("SELECT 1 FROM pins WHERE message_id = ?")
                .bind(&mid)
                .fetch_optional(&state.db)
                .await?;
            if has.is_none() {
                return Err(ApiError::bad_request(
                    "pin_limit",
                    "In diesem Kanal sind schon 50 Nachrichten angeheftet. Löse zuerst eine andere.",
                ));
            }
        }
        changed
    } else {
        sqlx::query("DELETE FROM pins WHERE message_id = ?")
            .bind(&mid)
            .execute(&state.db)
            .await?
            .rows_affected()
    };
    if changed > 0 {
        state.hub.send(
            &scope.audience(),
            &ServerFrame::PinUpdate {
                channel_id,
                message_id: mid,
                pinned: pin,
            },
        );
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn pin(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((channel_id, mid)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    pin_change(&state, &claims.sub, channel_id, mid, true).await
}

async fn unpin(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((channel_id, mid)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    pin_change(&state, &claims.sub, channel_id, mid, false).await
}
