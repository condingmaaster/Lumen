//! Voice channel status ("Sprachkanal-Status"): a short text on a space voice channel, like
//! Discord's voice channel status ("Bauen am Spawn").
//!
//! Anyone connected to the channel (a Lumen user, not a bridge member) may set or clear it; the
//! space owner (channel management) may also clear it without being connected. It is live state
//! like the voice states themselves: kept in the hub's memory, cleared when the last Lumen user
//! leaves (and by a restart, which empties every channel anyway). The current value rides along in
//! `Channel.voice_status` of every space snapshot (READY, `GET /spaces`, `space_update`); changes
//! go out as `voice_status_update`.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Path, State},
    routing::put,
};
use lumen_protocol::{ChannelKind, MAX_VOICE_STATUS_LEN};
use serde::{Deserialize, Serialize};

use crate::{
    AppState,
    error::ApiError,
    extract::{ApiJson, AuthUser},
    ratelimit::MESSAGE_ACTION_PER_USER,
    spaces::{self, Scope},
};

pub fn routes() -> Router<Arc<AppState>> {
    Router::new().route("/channels/{id}/voice-status", put(set).delete(clear))
}

#[derive(Deserialize)]
struct SetStatus {
    /// Empty (after trimming) or null clears.
    #[serde(default)]
    status: Option<String>,
}

#[derive(Serialize)]
struct StatusResponse {
    channel_id: String,
    status: Option<String>,
}

/// Control characters dropped, trimmed; empty means "clear".
pub fn clean_status(raw: &str) -> Result<Option<String>, ApiError> {
    let s: String = raw.chars().map(|c| if crate::auth::validate::is_hidden(c) { ' ' } else { c }).collect();
    let s = s.trim();
    if s.chars().count() > MAX_VOICE_STATUS_LEN {
        return Err(ApiError::bad_request(
            "invalid_voice_status",
            "Der Status darf höchstens 60 Zeichen lang sein.",
        ));
    }
    Ok((!s.is_empty()).then(|| s.to_owned()))
}

async fn set(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(channel_id): Path<String>,
    ApiJson(req): ApiJson<SetStatus>,
) -> Result<Json<StatusResponse>, ApiError> {
    let status = clean_status(req.status.as_deref().unwrap_or(""))?;
    apply(&state, &claims.sub, &channel_id, status).await
}

async fn clear(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(channel_id): Path<String>,
) -> Result<Json<StatusResponse>, ApiError> {
    apply(&state, &claims.sub, &channel_id, None).await
}

async fn apply(
    state: &AppState,
    user: &str,
    channel_id: &str,
    status: Option<String>,
) -> Result<Json<StatusResponse>, ApiError> {
    state.limiter.hit(MESSAGE_ACTION_PER_USER, user)?;
    let scope = spaces::resolve(&state.db, user, channel_id).await?;
    let Scope::Space { space_id, kind: ChannelKind::Voice } = &scope else {
        return Err(ApiError::bad_request("not_a_voice_channel", "Das ist kein Sprachkanal."));
    };
    let audience = scope.audience();
    if !state.hub.set_voice_status(user, channel_id, status.clone(), false, &audience) {
        // Not connected: only a channel manager may still clear it.
        let owner = status.is_none() && spaces::space_owner(&state.db, space_id).await? == user;
        if !owner || !state.hub.set_voice_status(user, channel_id, None, true, &audience) {
            return Err(ApiError::new(
                axum::http::StatusCode::FORBIDDEN,
                "not_in_voice",
                "Den Status kann nur setzen, wer gerade in diesem Sprachkanal ist.",
            ));
        }
    }
    Ok(Json(StatusResponse { channel_id: channel_id.to_owned(), status }))
}
