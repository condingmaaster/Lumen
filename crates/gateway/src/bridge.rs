//! Voice bridge membership: the hub in `integrations/voice-bridge` reports who is in its Discord
//! voice channel and Minecraft group, and Lumen shows them as voice members of the bridged channel.
//!
//! `POST /bridge/voice` with `Authorization: Bearer <LUMEN_BRIDGE_TOKEN>` and the full member list of
//! one channel; every report replaces the previous one. Off (404) without `LUMEN_BRIDGE_TOKEN`.

use std::{collections::HashSet, sync::Arc};

use axum::{
    Router,
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::post,
};
use lumen_protocol::{BridgeMember, BridgeSource, MAX_DISPLAY_NAME_LEN};
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::{
    AppState,
    error::ApiError,
    extract::{ApiJson, bearer_token},
    realtime::Audience,
};

/// Members per channel and report.
pub const MAX_BRIDGE_MEMBERS: usize = 100;
const MAX_AVATAR_URL_LEN: usize = 512;

pub fn routes() -> Router<Arc<AppState>> {
    Router::new().route("/bridge/voice", post(report))
}

#[derive(Deserialize)]
pub struct Report {
    pub channel_id: String,
    pub members: Vec<ReportedMember>,
}

#[derive(Deserialize)]
pub struct ReportedMember {
    pub id: String,
    pub name: String,
    pub source: BridgeSource,
    #[serde(default)]
    pub avatar_url: Option<String>,
}

/// Constant-time compare (hash first, so lengths never differ).
fn token_matches(given: &str, expected: &str) -> bool {
    let (a, b) = (Sha256::digest(given.as_bytes()), Sha256::digest(expected.as_bytes()));
    a.iter().zip(b.iter()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn bad_member() -> ApiError {
    ApiError::bad_request("invalid_member", "Ungültiger Teilnehmer der Sprachbrücke.")
}

/// `bridge:dc:<discord id>` (digits) or `bridge:mc:<uuid>` (lowercase, hyphenated); the prefix must
/// match `source`.
fn valid_id(id: &str, source: BridgeSource) -> bool {
    match source {
        BridgeSource::Discord => id
            .strip_prefix("bridge:dc:")
            .is_some_and(|d| (1..=20).contains(&d.len()) && d.bytes().all(|b| b.is_ascii_digit())),
        BridgeSource::Minecraft => id
            .strip_prefix("bridge:mc:")
            .is_some_and(|u| uuid::Uuid::parse_str(u).is_ok_and(|p| p.hyphenated().to_string() == u)),
    }
}

fn clean_name(raw: &str) -> Option<String> {
    let name: String = raw.chars().filter(|c| !c.is_control()).take(MAX_DISPLAY_NAME_LEN * 2).collect();
    let name = name.trim();
    (!name.is_empty()).then(|| name.to_owned())
}

async fn report(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    ApiJson(req): ApiJson<Report>,
) -> Result<StatusCode, ApiError> {
    let Some(expected) = &state.config.bridge_token else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "not_found", "Nicht gefunden."));
    };
    if !bearer_token(&headers).is_some_and(|t| token_matches(t, expected)) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "forbidden", "Dafür fehlt dir die Berechtigung."));
    }
    let kind: Option<String> =
        sqlx::query_scalar("SELECT kind FROM channels WHERE id = ?").bind(&req.channel_id).fetch_optional(&state.db).await?;
    match kind.as_deref() {
        Some("voice") => {}
        Some(_) => return Err(ApiError::bad_request("not_a_voice_channel", "Das ist kein Sprachkanal.")),
        None => return Err(crate::spaces::channel_not_found()),
    }
    if req.members.len() > MAX_BRIDGE_MEMBERS {
        return Err(ApiError::bad_request("too_many_members", "Zu viele Teilnehmer."));
    }
    let mut seen = HashSet::new();
    let mut members = Vec::with_capacity(req.members.len());
    for m in req.members {
        if !valid_id(&m.id, m.source) {
            return Err(bad_member());
        }
        let name = clean_name(&m.name).ok_or_else(bad_member)?;
        let avatar_url = m.avatar_url.filter(|u| u.starts_with("https://") && u.len() <= MAX_AVATAR_URL_LEN);
        // The same person reported twice (e.g. on two Minecraft servers): keep the first.
        if seen.insert(m.id.clone()) {
            members.push((m.id, BridgeMember { source: m.source, name, avatar_url }));
        }
    }

    // Space voice channel: every member of the space sees it.
    let generation = state.hub.bridge_set(&req.channel_id, members, &Audience::All);
    let state = state.clone();
    tokio::spawn(async move {
        tokio::time::sleep(state.config.bridge_ttl).await;
        state.hub.bridge_expire(&req.channel_id, generation);
    });
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_must_match_their_source() {
        assert!(valid_id("bridge:dc:123456789012345678", BridgeSource::Discord));
        assert!(!valid_id("bridge:dc:12a", BridgeSource::Discord));
        assert!(!valid_id("bridge:dc:", BridgeSource::Discord));
        assert!(!valid_id("bridge:mc:123", BridgeSource::Discord));
        assert!(valid_id("bridge:mc:0f0e0d0c-0b0a-4908-8706-050403020100", BridgeSource::Minecraft));
        assert!(!valid_id("bridge:mc:0F0E0D0C-0B0A-4908-8706-050403020100", BridgeSource::Minecraft));
        assert!(!valid_id("bridge:hub:talk", BridgeSource::Minecraft));
        assert!(!valid_id("0190a000-0000-7000-8000-000000000020", BridgeSource::Minecraft));
    }

    #[test]
    fn token_compare() {
        assert!(token_matches("abc", "abc"));
        assert!(!token_matches("abd", "abc"));
        assert!(!token_matches("", "abc"));
    }
}
