//! Friends and blocks (`/friends`, `/blocks`).
//!
//! Storage: directed rows in `relationships`. A pending request is `(A,B,outgoing)` +
//! `(B,A,incoming)`, a friendship is `friend` both ways, a block is one `blocked` row on the
//! blocker's side.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, put},
};
use lumen_protocol::{Friend, FriendKind, ServerFrame};
use serde::Deserialize;
use sqlx::SqlitePool;

use crate::{
    AppState,
    error::ApiError,
    extract::{ApiJson, AuthUser},
    now_millis,
    ratelimit::FRIEND_REQUEST_PER_USER,
    realtime::Audience,
    users::{self, user_not_found},
};

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/friends", get(list).post(request))
        .route("/friends/{user_id}", put(accept).delete(remove))
        .route("/blocks/{user_id}", put(block).delete(unblock))
}

fn kind_from_str(s: &str) -> FriendKind {
    match s {
        "friend" => FriendKind::Friend,
        "incoming" => FriendKind::Incoming,
        "outgoing" => FriendKind::Outgoing,
        _ => FriendKind::Blocked,
    }
}

fn kind_str(k: FriendKind) -> &'static str {
    match k {
        FriendKind::Friend => "friend",
        FriendKind::Incoming => "incoming",
        FriendKind::Outgoing => "outgoing",
        FriendKind::Blocked => "blocked",
    }
}

/// `user_id`'s relationship row towards `other_id`.
pub async fn relation(db: &SqlitePool, user_id: &str, other_id: &str) -> Result<Option<(FriendKind, i64)>, ApiError> {
    let row: Option<(String, i64)> =
        sqlx::query_as("SELECT kind, since FROM relationships WHERE user_id = ? AND other_id = ?")
            .bind(user_id)
            .bind(other_id)
            .fetch_optional(db)
            .await?;
    Ok(row.map(|(k, s)| (kind_from_str(&k), s)))
}

/// True if either user blocked the other.
pub async fn blocked_between(db: &SqlitePool, a: &str, b: &str) -> Result<bool, ApiError> {
    let row: Option<i64> = sqlx::query_scalar(
        "SELECT 1 FROM relationships WHERE kind = 'blocked' AND \
         ((user_id = ? AND other_id = ?) OR (user_id = ? AND other_id = ?))",
    )
    .bind(a)
    .bind(b)
    .bind(b)
    .bind(a)
    .fetch_optional(db)
    .await?;
    Ok(row.is_some())
}

pub async fn list_friends(db: &SqlitePool, user_id: &str) -> Result<Vec<Friend>, ApiError> {
    let rows: Vec<(String, String, i64)> =
        sqlx::query_as("SELECT other_id, kind, since FROM relationships WHERE user_id = ? ORDER BY since")
            .bind(user_id)
            .fetch_all(db)
            .await?;
    let ids: Vec<String> = rows.iter().map(|r| r.0.clone()).collect();
    let mut profiles = users::public_users(db, &ids).await?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, kind, since)| {
            profiles.remove(&id).map(|user| Friend { user, kind: kind_from_str(&kind), since })
        })
        .collect())
}

async fn set(db: &SqlitePool, user_id: &str, other_id: &str, kind: FriendKind, since: i64) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT INTO relationships (user_id, other_id, kind, since) VALUES (?, ?, ?, ?) \
         ON CONFLICT (user_id, other_id) DO UPDATE SET kind = excluded.kind, since = excluded.since",
    )
    .bind(user_id)
    .bind(other_id)
    .bind(kind_str(kind))
    .bind(since)
    .execute(db)
    .await?;
    Ok(())
}

/// Sends `friend_update` with `user_id`'s view of `other_id` to `user_id`; returns that view.
async fn notify_update(state: &AppState, user_id: &str, other_id: &str) -> Result<Option<Friend>, ApiError> {
    let Some((kind, since)) = relation(&state.db, user_id, other_id).await? else { return Ok(None) };
    let Some(user) = users::public_user(&state.db, other_id).await? else { return Ok(None) };
    let friend = Friend { user, kind, since };
    state.hub.send(&Audience::user(user_id), &ServerFrame::FriendUpdate { friend: friend.clone() });
    Ok(Some(friend))
}

fn notify_remove(state: &AppState, user_id: &str, other_id: &str) {
    state.hub.send(&Audience::user(user_id), &ServerFrame::FriendRemove { user_id: other_id.to_owned() });
}

async fn list(State(state): State<Arc<AppState>>, AuthUser(claims): AuthUser) -> Result<Json<Vec<Friend>>, ApiError> {
    Ok(Json(list_friends(&state.db, &claims.sub).await?))
}

#[derive(Deserialize)]
struct FriendRequest {
    username: String,
}

fn blocked_error() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "user_blocked", "Mit dieser Person ist das nicht möglich.")
}

async fn request(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    ApiJson(req): ApiJson<FriendRequest>,
) -> Result<Json<Friend>, ApiError> {
    let me = claims.sub.as_str();
    state.limiter.hit(FRIEND_REQUEST_PER_USER, me)?;
    let _guard = state.social_lock.lock().await;
    let other: Option<String> =
        sqlx::query_scalar("SELECT id FROM users WHERE username = ? AND email_verified_at IS NOT NULL AND is_bot = 0")
            .bind(req.username.trim())
            .fetch_optional(&state.db)
            .await?;
    let other = other.ok_or_else(user_not_found)?;
    if other == me {
        return Err(ApiError::bad_request("cannot_friend_self", "Du kannst dich nicht selbst hinzufügen."));
    }
    if blocked_between(&state.db, me, &other).await? {
        return Err(blocked_error());
    }
    let now = now_millis();
    match relation(&state.db, me, &other).await?.map(|r| r.0) {
        Some(FriendKind::Friend | FriendKind::Outgoing) => {}
        Some(FriendKind::Incoming) => {
            set(&state.db, me, &other, FriendKind::Friend, now).await?;
            set(&state.db, &other, me, FriendKind::Friend, now).await?;
            notify_update(&state, &other, me).await?;
        }
        _ => {
            set(&state.db, me, &other, FriendKind::Outgoing, now).await?;
            set(&state.db, &other, me, FriendKind::Incoming, now).await?;
            notify_update(&state, &other, me).await?;
        }
    }
    notify_update(&state, me, &other).await?.map(Json).ok_or_else(user_not_found)
}

async fn accept(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(other): Path<String>,
) -> Result<Json<Friend>, ApiError> {
    let me = claims.sub.as_str();
    let _guard = state.social_lock.lock().await;
    match relation(&state.db, me, &other).await?.map(|r| r.0) {
        Some(FriendKind::Incoming) => {}
        Some(FriendKind::Friend) => {
            return notify_update(&state, me, &other).await?.map(Json).ok_or_else(user_not_found);
        }
        _ => {
            return Err(ApiError::new(
                StatusCode::NOT_FOUND,
                "no_friend_request",
                "Es gibt keine Freundschaftsanfrage von dieser Person.",
            ));
        }
    }
    let now = now_millis();
    set(&state.db, me, &other, FriendKind::Friend, now).await?;
    set(&state.db, &other, me, FriendKind::Friend, now).await?;
    notify_update(&state, &other, me).await?;
    notify_update(&state, me, &other).await?.map(Json).ok_or_else(user_not_found)
}

/// Deletes the non-block rows between the two users; notifies each side that lost a row.
async fn unfriend(state: &AppState, me: &str, other: &str) -> Result<(), ApiError> {
    for (a, b) in [(me, other), (other, me)] {
        let res = sqlx::query("DELETE FROM relationships WHERE user_id = ? AND other_id = ? AND kind != 'blocked'")
            .bind(a)
            .bind(b)
            .execute(&state.db)
            .await?;
        if res.rows_affected() > 0 {
            notify_remove(state, a, b);
        }
    }
    Ok(())
}

async fn remove(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(other): Path<String>,
) -> Result<StatusCode, ApiError> {
    let _guard = state.social_lock.lock().await;
    unfriend(&state, &claims.sub, &other).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn block(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(other): Path<String>,
) -> Result<StatusCode, ApiError> {
    let me = claims.sub.as_str();
    if other == me {
        return Err(ApiError::bad_request("cannot_block_self", "Du kannst dich nicht selbst blockieren."));
    }
    if users::public_user(&state.db, &other).await?.is_none() {
        return Err(user_not_found());
    }
    let _guard = state.social_lock.lock().await;
    unfriend(&state, me, &other).await?;
    set(&state.db, me, &other, FriendKind::Blocked, now_millis()).await?;
    notify_update(&state, me, &other).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn unblock(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(other): Path<String>,
) -> Result<StatusCode, ApiError> {
    let res = sqlx::query("DELETE FROM relationships WHERE user_id = ? AND other_id = ? AND kind = 'blocked'")
        .bind(&claims.sub)
        .bind(&other)
        .execute(&state.db)
        .await?;
    if res.rows_affected() > 0 {
        notify_remove(&state, &claims.sub, &other);
    }
    Ok(StatusCode::NO_CONTENT)
}
