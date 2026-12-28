//! Read receipts in DMs and group DMs (WhatsApp-style ticks).
//!
//! Per member and DM there is one marker row: the newest message id their client received
//! (`delivered`) and the newest one they saw (`read`), never a row per message. Markers only move
//! forward (UUID v7 ids sort by time). Broadcasts to the other members are coalesced per member
//! and DM to at most one per `config.receipt_interval`.
//!
//! "Lesebestätigungen senden" is reciprocal: a user with it off stores no read marker and gets
//! everyone else's markers with the read part blanked; delivered works either way.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use lumen_protocol::{ReadState, ServerFrame};
use sqlx::SqlitePool;

use crate::{
    AppState,
    error::ApiError,
    now_millis,
    ratelimit::RECEIPT_PER_USER,
    realtime::Audience,
    spaces::{self, Scope},
};

/// Above this many tracked (user, channel) pairs, idle ones are pruned.
const PRUNE_THRESHOLD: usize = 4096;

struct Slot {
    sent: Instant,
    /// A trailing broadcast is already scheduled.
    armed: bool,
}

/// Broadcast throttle per (user, channel).
#[derive(Default)]
pub struct Receipts {
    slots: Mutex<HashMap<(String, String), Slot>>,
}

impl Receipts {
    /// `Ok(None)`: broadcast now. `Ok(Some(wait))`: a trailing broadcast was armed, fire it after `wait`.
    /// `Err(())`: one is already armed and will pick up the newest marker.
    fn claim(&self, key: (String, String), interval: Duration) -> Result<Option<Duration>, ()> {
        let mut slots = self.slots.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        if slots.len() > PRUNE_THRESHOLD {
            slots.retain(|_, s| s.armed || now.duration_since(s.sent) < interval);
        }
        match slots.get_mut(&key) {
            Some(s) if s.armed => Err(()),
            Some(s) if now.duration_since(s.sent) < interval => {
                s.armed = true;
                Ok(Some(interval - now.duration_since(s.sent)))
            }
            _ => {
                slots.insert(key, Slot { sent: now, armed: false });
                Ok(None)
            }
        }
    }

    fn fired(&self, key: &(String, String)) {
        let mut slots = self.slots.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(s) = slots.get_mut(key) {
            s.armed = false;
            s.sent = Instant::now();
        }
    }
}

/// Whether the user shares read receipts (and so may see others').
pub async fn receipts_on(db: &SqlitePool, user_id: &str) -> Result<bool, ApiError> {
    let on: Option<bool> =
        sqlx::query_scalar("SELECT read_receipts FROM users WHERE id = ?").bind(user_id).fetch_optional(db).await?;
    Ok(on.unwrap_or(true))
}

/// Blanks the read part for a viewer who has read receipts turned off.
fn strip(mut s: ReadState) -> ReadState {
    s.read_id = None;
    s.read_at = None;
    s
}

type MarkerRow = (String, String, Option<String>, Option<i64>, Option<String>, Option<i64>);

fn state_of((channel_id, user_id, delivered_id, delivered_at, read_id, read_at): MarkerRow) -> ReadState {
    ReadState { channel_id, user_id, delivered_id, delivered_at, read_id, read_at }
}

/// The other members' markers in all of `user_id`'s DMs (for READY).
pub async fn states_for(db: &SqlitePool, user_id: &str) -> Result<Vec<ReadState>, ApiError> {
    let rows: Vec<MarkerRow> = sqlx::query_as(
        "SELECT r.channel_id, r.user_id, r.delivered_id, r.delivered_at, r.read_id, r.read_at FROM read_markers r \
         JOIN dm_members m ON m.channel_id = r.channel_id AND m.user_id = ? WHERE r.user_id <> ?",
    )
    .bind(user_id)
    .bind(user_id)
    .fetch_all(db)
    .await?;
    let on = receipts_on(db, user_id).await?;
    Ok(rows.into_iter().map(state_of).map(|s| if on { s } else { strip(s) }).collect())
}

/// `mark_delivered` / `mark_read`. Unknown or already purged message ids are ignored, so a client
/// cannot push its marker past messages that exist.
pub async fn mark(state: &Arc<AppState>, user: &str, channel_id: &str, message_id: &str, read: bool) -> Result<(), ApiError> {
    state.limiter.hit(RECEIPT_PER_USER, user)?;
    let scope = spaces::resolve(&state.db, user, channel_id).await?;
    if !matches!(scope, Scope::Dm { .. }) {
        return Err(ApiError::bad_request("not_a_dm", "Lesebestätigungen gibt es nur in Direktnachrichten."));
    }
    spaces::check_not_blocked(&state.db, user, &scope).await?;
    let exists: Option<i64> = sqlx::query_scalar("SELECT 1 FROM messages WHERE id = ? AND channel_id = ?")
        .bind(message_id)
        .bind(channel_id)
        .fetch_optional(&state.db)
        .await?;
    if exists.is_none() {
        return Ok(());
    }
    let read = read && receipts_on(&state.db, user).await?;
    let now = now_millis();
    // Read implies delivered. Each column only ever moves to a larger id; nothing moved = 0 rows.
    let moved = sqlx::query(
        "INSERT INTO read_markers (channel_id, user_id, delivered_id, delivered_at, read_id, read_at) \
         VALUES (?, ?, ?, ?, ?, ?) \
         ON CONFLICT (channel_id, user_id) DO UPDATE SET \
             delivered_id = CASE WHEN excluded.delivered_id > COALESCE(delivered_id, '') THEN excluded.delivered_id ELSE delivered_id END, \
             delivered_at = CASE WHEN excluded.delivered_id > COALESCE(delivered_id, '') THEN excluded.delivered_at ELSE delivered_at END, \
             read_id = CASE WHEN excluded.read_id > COALESCE(read_id, '') THEN excluded.read_id ELSE read_id END, \
             read_at = CASE WHEN excluded.read_id > COALESCE(read_id, '') THEN excluded.read_at ELSE read_at END \
         WHERE excluded.delivered_id > COALESCE(delivered_id, '') OR excluded.read_id > COALESCE(read_id, '')",
    )
    .bind(channel_id)
    .bind(user)
    .bind(message_id)
    .bind(now)
    .bind(read.then_some(message_id))
    .bind(read.then_some(now))
    .execute(&state.db)
    .await?
    .rows_affected();
    if moved > 0 {
        schedule(state, user, channel_id).await;
    }
    Ok(())
}

/// Broadcasts the user's marker now, or once the interval since the last one is over.
pub async fn schedule(state: &Arc<AppState>, user: &str, channel_id: &str) {
    let key = (user.to_owned(), channel_id.to_owned());
    match state.receipts.claim(key.clone(), state.config.receipt_interval) {
        Err(()) => {}
        Ok(None) => publish(state, user, channel_id).await,
        Ok(Some(wait)) => {
            let state = state.clone();
            tokio::spawn(async move {
                tokio::time::sleep(wait).await;
                state.receipts.fired(&key);
                publish(&state, &key.0, &key.1).await;
            });
        }
    }
}

/// Sends the stored marker to the DM's other members; those with read receipts off get it without
/// the read part.
async fn publish(state: &AppState, user: &str, channel_id: &str) {
    if let Err(e) = try_publish(state, user, channel_id).await {
        tracing::warn!("read receipt broadcast failed: {}", e.code);
    }
}

async fn try_publish(state: &AppState, user: &str, channel_id: &str) -> Result<(), ApiError> {
    let row: Option<MarkerRow> = sqlx::query_as(
        "SELECT channel_id, user_id, delivered_id, delivered_at, read_id, read_at FROM read_markers \
         WHERE channel_id = ? AND user_id = ?",
    )
    .bind(channel_id)
    .bind(user)
    .fetch_optional(&state.db)
    .await?;
    // Gone with the membership (left the group) in the meantime.
    let Some(row) = row else { return Ok(()) };
    let members: Vec<(String, bool)> = sqlx::query_as(
        "SELECT m.user_id, u.read_receipts FROM dm_members m JOIN users u ON u.id = m.user_id \
         WHERE m.channel_id = ? AND m.user_id <> ?",
    )
    .bind(channel_id)
    .bind(user)
    .fetch_all(&state.db)
    .await?;
    let (on, off): (Vec<_>, Vec<_>) = members.into_iter().partition(|(_, on)| *on);
    let full = state_of(row);
    if !off.is_empty() {
        let frame = ServerFrame::ReadState(strip(full.clone()));
        state.hub.send(&Audience::Users(off.into_iter().map(|(id, _)| id).collect()), &frame);
    }
    if !on.is_empty() {
        state.hub.send(&Audience::Users(on.into_iter().map(|(id, _)| id).collect()), &ServerFrame::ReadState(full));
    }
    Ok(())
}

/// The setting changed. Turning it off forgets the user's read markers (the others see those
/// messages as delivered again); either way the user's own sockets get every marker of their DMs
/// again, with or without the read part.
pub async fn setting_changed(state: &Arc<AppState>, user: &str, on: bool) -> Result<(), ApiError> {
    if !on {
        let cleared: Vec<String> = sqlx::query_scalar(
            "UPDATE read_markers SET read_id = NULL, read_at = NULL WHERE user_id = ? AND read_id IS NOT NULL \
             RETURNING channel_id",
        )
        .bind(user)
        .fetch_all(&state.db)
        .await?;
        for channel_id in cleared {
            schedule(state, user, &channel_id).await;
        }
    }
    let me = Audience::user(user);
    for s in states_for(&state.db, user).await? {
        state.hub.send(&me, &ServerFrame::ReadState(s));
    }
    Ok(())
}
