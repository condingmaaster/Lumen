use std::sync::Arc;

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
};
use jsonwebtoken::{EncodingKey, Header, encode};
use serde::{Deserialize, Serialize};

use lumen_protocol::ChannelKind;

use crate::{
    AppState, spaces, users,
    error::ApiError,
    extract::{ApiJson, bearer_token},
};

#[derive(Deserialize)]
pub struct TokenRequest {
    pub room: String,
    /// Only used on the unauthenticated dev path (`LUMEN_DEV=1` + `LUMEN_INSECURE_DEV_TOKENS=1`).
    /// With a login the identity is always the user id.
    pub identity: Option<String>,
}

#[derive(Serialize)]
pub struct TokenResponse {
    pub url: String,
    pub token: String,
}

/// LiveKit access-token claims (HS256, signed with the API secret).
#[derive(Serialize)]
struct Claims<'a> {
    iss: &'a str,
    sub: &'a str,
    name: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    metadata: Option<String>,
    nbf: u64,
    exp: u64,
    video: VideoGrant<'a>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoGrant<'a> {
    room: &'a str,
    room_join: bool,
    can_publish: bool,
    can_subscribe: bool,
}

const TOKEN_TTL_SECS: u64 = 6 * 60 * 60;

fn bad_input() -> ApiError {
    ApiError::bad_request("invalid_request", "Raum und Name müssen 1–64 Zeichen lang sein.")
}

pub async fn issue_token(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    ApiJson(req): ApiJson<TokenRequest>,
) -> Result<Json<TokenResponse>, ApiError> {
    let claims = match bearer_token(&headers) {
        Some(token) => Some(state.jwt.verify(token)?),
        // `insecure_dev_tokens` is only ever true together with LUMEN_DEV=1 (see config).
        None if state.config.insecure_dev_tokens => None,
        None => return Err(ApiError::unauthorized()),
    };
    let Some(lk) = &state.config.livekit else {
        return Err(ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "voice_unavailable",
            "Sprachkanäle sind auf diesem Server nicht eingerichtet.",
        ));
    };
    let (identity, name, metadata) = match claims {
        Some(claims) => {
            // Room = a space voice channel or a DM/group DM the caller belongs to.
            match spaces::resolve(&state.db, &claims.sub, &req.room).await {
                Ok(scope @ (spaces::Scope::Space { kind: ChannelKind::Voice, .. } | spaces::Scope::Dm { .. }))
                    if spaces::check_not_blocked(&state.db, &claims.sub, &scope).await.is_ok() => {}
                _ => {
                    return Err(ApiError::new(
                        StatusCode::FORBIDDEN,
                        "forbidden",
                        "Du hast keinen Zugriff auf diesen Sprachkanal.",
                    ));
                }
            }
            let user = users::public_user(&state.db, &claims.sub).await?.ok_or_else(ApiError::unauthorized)?;
            let name = user.display_name.clone().unwrap_or_else(|| user.username.clone());
            let metadata = serde_json::json!({
                "username": user.username,
                "avatar_url": user.avatar_url,
                "accent_color": user.accent_color,
            })
            .to_string();
            (claims.sub, name, Some(metadata))
        }
        None => {
            let identity = req.identity.clone().ok_or_else(bad_input)?;
            // `bridge:` identities belong to the voice bridge hub (it mints its own tokens).
            if identity.starts_with("bridge:") {
                return Err(bad_input());
            }
            (identity.clone(), identity, None)
        }
    };
    if req.room.is_empty() || identity.is_empty() || req.room.len() > 64 || identity.len() > 64 || name.len() > 128 {
        return Err(bad_input());
    }

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default();
    let claims = Claims {
        iss: &lk.api_key,
        sub: &identity,
        name: &name,
        metadata,
        nbf: now,
        exp: now + TOKEN_TTL_SECS,
        video: VideoGrant { room: &req.room, room_join: true, can_publish: true, can_subscribe: true },
    };
    let key = EncodingKey::from_secret(lk.api_secret.as_bytes()).map_err(anyhow::Error::from)?;
    let token = encode(&Header::default(), &claims, &key).map_err(anyhow::Error::from)?;

    Ok(Json(TokenResponse { url: lk.url.clone(), token }))
}
