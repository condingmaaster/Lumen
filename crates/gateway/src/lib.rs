//! Lumen gateway: accounts, realtime relay and voice token issuer.

pub mod attachments;
pub mod auth;
pub mod bridge;
pub mod config;
pub mod db;
pub mod discord_mirror;
pub mod dms;
pub mod emoji;
pub mod error;
pub mod events;
pub mod extract;
pub mod large;
pub mod mail;
pub mod messages;
pub mod pins;
pub mod polls;
pub mod ratelimit;
pub mod realtime;
pub mod receipts;
pub mod social;
pub mod soundboard;
pub mod spaces;
pub mod threads;
pub mod users;
pub mod voice;
pub mod voice_status;

use std::sync::Arc;

use axum::{
    Json, Router,
    routing::{get, post},
};
use serde_json::json;
use sqlx::SqlitePool;
use tower_http::{
    cors::CorsLayer,
    services::{ServeDir, ServeFile},
    trace::TraceLayer,
};

use crate::{auth::{jwt::JwtKeys, password::Passwords}, config::Config, mail::Mailer, ratelimit::RateLimiter};

pub struct AppState {
    pub config: Config,
    pub db: SqlitePool,
    pub jwt: JwtKeys,
    pub passwords: Passwords,
    pub mailer: Mailer,
    pub limiter: RateLimiter,
    pub hub: realtime::Hub,
    /// Coalesces read receipt broadcasts (see `receipts`).
    pub receipts: receipts::Receipts,
    pub discord: auth::discord::Discord,
    /// Serializes friend/block and group-membership changes (read-check-write).
    pub social_lock: tokio::sync::Mutex<()>,
    /// Attachment bodies being received per user (see `attachments::UploadSlot`).
    pub uploads_in_flight: std::sync::Mutex<std::collections::HashMap<String, u32>>,
    /// Large-upload sessions currently receiving a chunk or being finished (one request at a time each).
    pub large_busy: std::sync::Mutex<std::collections::HashSet<String>>,
}

impl AppState {
    pub fn new(config: Config, db: SqlitePool, mailer: Mailer) -> anyhow::Result<Arc<Self>> {
        let jwt = JwtKeys::new(&config.jwt_secret)?;
        let passwords = Passwords::new(config.argon2_params.clone());
        Ok(Arc::new(Self {
            config,
            db,
            jwt,
            passwords,
            mailer,
            limiter: RateLimiter::default(),
            hub: realtime::Hub::new(),
            receipts: Default::default(),
            discord: auth::discord::Discord::new()?,
            social_lock: tokio::sync::Mutex::new(()),
            uploads_in_flight: Default::default(),
            large_busy: Default::default(),
        }))
    }
}

pub fn router(state: Arc<AppState>) -> Router {
    let web_app = state.config.web_dir.as_ref().map(|dir| {
        ServeDir::new(dir).fallback(ServeFile::new(dir.join("index.html")))
    });
    let site = state.config.site_dir.as_ref().map(ServeDir::new);
    let mut app = Router::new()
        .route("/health", get(health))
        .route("/ws", get(realtime::upgrade))
        .route("/voice/token", post(voice::issue_token))
        .merge(bridge::routes())
        .merge(auth::routes())
        .merge(users::routes())
        .merge(social::routes())
        .merge(dms::routes())
        .merge(spaces::routes())
        .merge(soundboard::routes())
        .merge(emoji::routes())
        .merge(messages::routes())
        .merge(pins::routes())
        .merge(events::routes())
        .merge(polls::routes())
        .merge(threads::routes())
        .merge(attachments::routes())
        .merge(large::routes())
        .merge(voice_status::routes());
    if let Some(web_app) = web_app {
        app = app
            .nest_service("/app", web_app)
            // Mail links from before the client moved to /app.
            .route("/verify", get(legacy_app_link))
            .route("/reset", get(legacy_app_link));
    }
    if let Some(site) = site {
        app = app.fallback_service(site);
    }
    app
        // Permissive CORS (any origin incl. `null` from Electron's file://, any method/header,
        // no credentials): auth is a bearer header, never a cookie. Must stay the outermost layer.
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

/// `/verify?token=…` -> `/app/verify?token=…` (same for `/reset`).
async fn legacy_app_link(uri: axum::http::Uri) -> axum::response::Redirect {
    let query = uri.query().map(|q| format!("?{q}")).unwrap_or_default();
    axum::response::Redirect::permanent(&format!("/app{}{query}", uri.path()))
}

async fn health() -> Json<serde_json::Value> {
    Json(json!({
        "status": "ok",
        "protocol": lumen_protocol::PROTOCOL_VERSION,
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

/// Current time as unix milliseconds.
pub fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or_default()
}
