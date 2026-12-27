//! Short-lived HS256 access tokens.

use axum::http::StatusCode;
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation, errors::ErrorKind};
use serde::{Deserialize, Serialize};

use crate::error::ApiError;

pub const ACCESS_TOKEN_TTL_SECS: u64 = 15 * 60;
const ISSUER: &str = "lumen";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccessClaims {
    /// User id.
    pub sub: String,
    /// Username at the time of issue.
    pub name: String,
    /// Session id the token was issued for.
    pub sid: String,
    pub iss: String,
    pub iat: u64,
    pub exp: u64,
}

pub struct JwtKeys {
    encoding: EncodingKey,
    decoding: DecodingKey,
    validation: Validation,
}

impl JwtKeys {
    pub fn new(secret: &[u8]) -> anyhow::Result<Self> {
        let mut validation = Validation::new(Algorithm::HS256);
        validation.set_issuer(&[ISSUER]);
        validation.set_required_spec_claims(&["exp", "sub", "iss"]);
        validation.leeway = 30;
        Ok(Self {
            encoding: EncodingKey::from_secret(secret)?,
            decoding: DecodingKey::from_secret(secret)?,
            validation,
        })
    }

    pub fn issue(&self, user_id: &str, username: &str, session_id: &str) -> anyhow::Result<String> {
        let now = unix_secs();
        let claims = AccessClaims {
            sub: user_id.into(),
            name: username.into(),
            sid: session_id.into(),
            iss: ISSUER.into(),
            iat: now,
            exp: now + ACCESS_TOKEN_TTL_SECS,
        };
        Ok(jsonwebtoken::encode(&Header::new(Algorithm::HS256), &claims, &self.encoding)?)
    }

    /// Validates signature, issuer and expiry. Expired tokens get `401 token_expired`
    /// so clients know to refresh; anything else is `401 unauthorized`.
    pub fn verify(&self, token: &str) -> Result<AccessClaims, ApiError> {
        jsonwebtoken::decode::<AccessClaims>(token, &self.decoding, &self.validation)
            .map(|data| data.claims)
            .map_err(|e| match e.kind() {
                ErrorKind::ExpiredSignature => ApiError::new(
                    StatusCode::UNAUTHORIZED,
                    "token_expired",
                    "Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.",
                ),
                _ => ApiError::unauthorized(),
            })
    }
}

fn unix_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default()
}
