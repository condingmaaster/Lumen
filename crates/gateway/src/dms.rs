//! Direct messages and group DMs (`/dms`).

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, patch, put},
};
use lumen_protocol::{DmChannel, DmKind, ServerFrame};
use serde::Deserialize;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::{
    AppState,
    error::ApiError,
    extract::{ApiJson, AuthUser},
    now_millis,
    ratelimit::DM_CREATE_PER_USER,
    realtime::Audience,
    social::blocked_between,
    spaces::{channel_not_found, forbidden},
    users::{self, user_not_found},
};

/// Including the owner.
pub const MAX_GROUP_MEMBERS: usize = 10;
const MAX_GROUP_NAME_LEN: usize = 100;

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/dms", get(list).post(create))
        .route("/dms/{id}", patch(rename))
        .route("/dms/{id}/recipients/{user_id}", put(add_recipient).delete(remove_recipient))
}

#[derive(sqlx::FromRow)]
struct DmRow {
    id: String,
    kind: String,
    name: Option<String>,
    owner_id: Option<String>,
    last_message_at: Option<i64>,
}

async fn members(db: &SqlitePool, channel_id: &str) -> Result<Vec<String>, ApiError> {
    Ok(sqlx::query_scalar("SELECT user_id FROM dm_members WHERE channel_id = ? ORDER BY joined_at, user_id")
        .bind(channel_id)
        .fetch_all(db)
        .await?)
}

async fn build(db: &SqlitePool, row: DmRow, for_user: &str) -> Result<DmChannel, ApiError> {
    let ids: Vec<String> = members(db, &row.id).await?.into_iter().filter(|m| m != for_user).collect();
    let mut profiles = users::public_users(db, &ids).await?;
    let group = row.kind == "group_dm";
    Ok(DmChannel {
        id: row.id,
        kind: if group { DmKind::GroupDm } else { DmKind::Dm },
        name: if group { row.name } else { None },
        owner_id: if group { row.owner_id } else { None },
        recipients: ids.iter().filter_map(|id| profiles.remove(id)).collect(),
        last_message_at: row.last_message_at,
    })
}

async fn row(db: &SqlitePool, id: &str) -> Result<Option<DmRow>, ApiError> {
    Ok(sqlx::query_as::<_, DmRow>("SELECT id, kind, name, owner_id, last_message_at FROM dm_channels WHERE id = ?")
        .bind(id)
        .fetch_optional(db)
        .await?)
}

/// The DM as seen by `for_user`.
pub async fn dm_view(db: &SqlitePool, id: &str, for_user: &str) -> Result<DmChannel, ApiError> {
    let row = row(db, id).await?.ok_or_else(channel_not_found)?;
    build(db, row, for_user).await
}

/// All DMs of a user, most recently active first.
pub async fn list_dms(db: &SqlitePool, user_id: &str) -> Result<Vec<DmChannel>, ApiError> {
    let rows = sqlx::query_as::<_, DmRow>(
        "SELECT d.id, d.kind, d.name, d.owner_id, d.last_message_at FROM dm_channels d \
         JOIN dm_members m ON m.channel_id = d.id WHERE m.user_id = ? \
         ORDER BY COALESCE(d.last_message_at, d.created_at) DESC, d.id DESC",
    )
    .bind(user_id)
    .fetch_all(db)
    .await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        out.push(build(db, r, user_id).await?);
    }
    Ok(out)
}

/// Ids of the DMs a user belongs to.
pub async fn dm_ids(db: &SqlitePool, user_id: &str) -> Result<Vec<String>, ApiError> {
    Ok(sqlx::query_scalar("SELECT channel_id FROM dm_members WHERE user_id = ?").bind(user_id).fetch_all(db).await?)
}

/// Sends each member their own view of the DM (`recipients` differs per member).
async fn notify(state: &AppState, id: &str, to: &[String], created: bool) -> Result<(), ApiError> {
    for m in to {
        let dm = dm_view(&state.db, id, m).await?;
        let frame = if created { ServerFrame::DmCreate { dm } } else { ServerFrame::DmUpdate { dm } };
        state.hub.send(&Audience::user(m), &frame);
    }
    Ok(())
}

async fn list(State(state): State<Arc<AppState>>, AuthUser(claims): AuthUser) -> Result<Json<Vec<DmChannel>>, ApiError> {
    Ok(Json(list_dms(&state.db, &claims.sub).await?))
}

#[derive(Deserialize)]
struct CreateDm {
    user_ids: Vec<String>,
}

fn blocked() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "user_blocked", "Mit dieser Person ist das nicht möglich.")
}

async fn create(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    ApiJson(req): ApiJson<CreateDm>,
) -> Result<Json<DmChannel>, ApiError> {
    let me = claims.sub.clone();
    let mut others: Vec<String> = Vec::new();
    for id in req.user_ids {
        if id != me && !others.contains(&id) {
            others.push(id);
        }
    }
    if others.is_empty() {
        return Err(ApiError::bad_request("invalid_recipients", "Bitte wähle mindestens eine Person aus."));
    }
    if others.len() + 1 > MAX_GROUP_MEMBERS {
        return Err(ApiError::bad_request("too_many_recipients", "Gruppen haben höchstens 10 Mitglieder."));
    }
    for id in &others {
        if users::public_user(&state.db, id).await?.is_none() {
            return Err(user_not_found());
        }
        if blocked_between(&state.db, &me, id).await? {
            return Err(blocked());
        }
    }
    let now = now_millis();

    if others.len() == 1 {
        let other = &others[0];
        let key = if me < *other { format!("{me}:{other}") } else { format!("{other}:{me}") };
        let existing: Option<String> =
            sqlx::query_scalar("SELECT id FROM dm_channels WHERE dm_key = ?").bind(&key).fetch_optional(&state.db).await?;
        if let Some(id) = existing {
            return Ok(Json(dm_view(&state.db, &id, &me).await?));
        }
        state.limiter.hit(DM_CREATE_PER_USER, &me)?;
        let id = Uuid::now_v7().to_string();
        let mut tx = state.db.begin().await?;
        let inserted = sqlx::query(
            "INSERT INTO dm_channels (id, kind, dm_key, created_at) VALUES (?, 'dm', ?, ?) ON CONFLICT (dm_key) DO NOTHING",
        )
        .bind(&id)
        .bind(&key)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        if inserted.rows_affected() == 0 {
            // Created concurrently.
            tx.rollback().await?;
            let id: String =
                sqlx::query_scalar("SELECT id FROM dm_channels WHERE dm_key = ?").bind(&key).fetch_one(&state.db).await?;
            return Ok(Json(dm_view(&state.db, &id, &me).await?));
        }
        for m in [&me, other] {
            sqlx::query("INSERT INTO dm_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)")
                .bind(&id)
                .bind(m)
                .bind(now)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        notify(&state, &id, &[me.clone(), other.clone()], true).await?;
        return Ok(Json(dm_view(&state.db, &id, &me).await?));
    }

    state.limiter.hit(DM_CREATE_PER_USER, &me)?;
    let id = Uuid::now_v7().to_string();
    let mut tx = state.db.begin().await?;
    sqlx::query("INSERT INTO dm_channels (id, kind, owner_id, created_at) VALUES (?, 'group_dm', ?, ?)")
        .bind(&id)
        .bind(&me)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    let mut all = vec![me.clone()];
    all.extend(others);
    for m in &all {
        sqlx::query("INSERT INTO dm_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)")
            .bind(&id)
            .bind(m)
            .bind(now)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    notify(&state, &id, &all, true).await?;
    Ok(Json(dm_view(&state.db, &id, &me).await?))
}

/// The group DM `id` if `user` is a member; 404 otherwise, 400 for 1:1 DMs.
async fn group_for_member(db: &SqlitePool, id: &str, user: &str) -> Result<(DmRow, Vec<String>), ApiError> {
    let row = row(db, id).await?.ok_or_else(channel_not_found)?;
    let members = members(db, id).await?;
    if !members.iter().any(|m| m == user) {
        return Err(channel_not_found());
    }
    if row.kind != "group_dm" {
        return Err(ApiError::bad_request("not_a_group", "Das geht nur in Gruppen."));
    }
    Ok((row, members))
}

#[derive(Deserialize)]
struct RenameDm {
    name: Option<String>,
}

async fn rename(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(id): Path<String>,
    ApiJson(req): ApiJson<RenameDm>,
) -> Result<Json<DmChannel>, ApiError> {
    let (_, members) = group_for_member(&state.db, &id, &claims.sub).await?;
    let name: Option<String> = req
        .name
        .map(|n| n.chars().filter(|c| !c.is_control()).collect::<String>().trim().to_owned())
        .filter(|n| !n.is_empty());
    if name.as_ref().is_some_and(|n| n.chars().count() > MAX_GROUP_NAME_LEN) {
        return Err(ApiError::bad_request("invalid_name", "Der Name darf höchstens 100 Zeichen lang sein."));
    }
    sqlx::query("UPDATE dm_channels SET name = ? WHERE id = ?").bind(&name).bind(&id).execute(&state.db).await?;
    notify(&state, &id, &members, false).await?;
    Ok(Json(dm_view(&state.db, &id, &claims.sub).await?))
}

async fn add_recipient(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((id, user_id)): Path<(String, String)>,
) -> Result<Json<DmChannel>, ApiError> {
    let me = claims.sub.as_str();
    let _guard = state.social_lock.lock().await;
    let (_, members) = group_for_member(&state.db, &id, me).await?;
    if members.contains(&user_id) {
        return Ok(Json(dm_view(&state.db, &id, me).await?));
    }
    if users::public_user(&state.db, &user_id).await?.is_none() {
        return Err(user_not_found());
    }
    if blocked_between(&state.db, me, &user_id).await? {
        return Err(blocked());
    }
    if members.len() >= MAX_GROUP_MEMBERS {
        return Err(ApiError::bad_request("too_many_recipients", "Gruppen haben höchstens 10 Mitglieder."));
    }
    sqlx::query("INSERT OR IGNORE INTO dm_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)")
        .bind(&id)
        .bind(&user_id)
        .bind(now_millis())
        .execute(&state.db)
        .await?;
    notify(&state, &id, std::slice::from_ref(&user_id), true).await?;
    notify(&state, &id, &members, false).await?;
    let all: Vec<String> = members.iter().cloned().chain([user_id]).collect();
    state.hub.update_members(&id, &all);
    Ok(Json(dm_view(&state.db, &id, me).await?))
}

async fn remove_recipient(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((id, user_id)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    let me = claims.sub.as_str();
    let _guard = state.social_lock.lock().await;
    let (row, members) = group_for_member(&state.db, &id, me).await?;
    if user_id != me && row.owner_id.as_deref() != Some(me) {
        return Err(forbidden());
    }
    if !members.contains(&user_id) {
        return Err(user_not_found());
    }
    let remaining: Vec<String> = members.iter().filter(|m| **m != user_id).cloned().collect();
    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM dm_members WHERE channel_id = ? AND user_id = ?")
        .bind(&id)
        .bind(&user_id)
        .execute(&mut *tx)
        .await?;
    // Files from this group still waiting for them are no longer theirs to fetch; the cleanup removes a file
    // nobody is waiting for any more.
    sqlx::query(
        "DELETE FROM attachment_recipients WHERE user_id = ? AND attachment_id IN \
         (SELECT a.id FROM attachments a JOIN messages m ON m.id = a.message_id WHERE m.channel_id = ?)",
    )
    .bind(&user_id)
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    if remaining.is_empty() {
        // Nobody left: drop the group and its cached messages.
        sqlx::query("DELETE FROM messages WHERE channel_id = ?").bind(&id).execute(&mut *tx).await?;
        // Nobody is left to need them (and they'd no longer be tied to a DM).
        sqlx::query("DELETE FROM tombstones WHERE channel_id = ?").bind(&id).execute(&mut *tx).await?;
        sqlx::query("DELETE FROM dm_channels WHERE id = ?").bind(&id).execute(&mut *tx).await?;
    } else if row.owner_id.as_deref() == Some(user_id.as_str()) {
        // The owner left: the longest-standing member takes over.
        sqlx::query("UPDATE dm_channels SET owner_id = ? WHERE id = ?")
            .bind(&remaining[0])
            .bind(&id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    state.hub.kick_from_channel(&user_id, &id);
    state.hub.update_members(&id, &remaining);
    state.hub.send(&Audience::user(&user_id), &ServerFrame::DmDelete { channel_id: id.clone() });
    if !remaining.is_empty() {
        notify(&state, &id, &remaining, false).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}
