//! "Login with Discord" (OAuth2 authorization code flow).
//!
//! The client asks `POST /auth/discord/start` (or `POST /auth/discord/link` with a session) for
//! an authorize URL and opens it. Discord sends the browser back to `GET /auth/discord/callback`
//! with a `code` and our random `state`. The gateway fetches the Discord profile, keeps it under
//! a one-time code and redirects the browser back to the client:
//! - web: `<public_url>/?discord_code=<code>` (login) or `?discord_link=<code>` (link);
//! - desktop: the same parameters on `http://127.0.0.1:<loopback_port>/discord`, a one-shot
//!   server the app opened before starting (the flow runs in the system browser).
//!
//! The callback itself never signs in or links anything. The client finishes the flow with
//! `POST /auth/discord/exchange` (login) or `POST /auth/discord/link/confirm` (link, only by the
//! user who started it). So a login URL sent to someone else only ever lands on *their* machine,
//! and tokens never appear in a URL.
//!
//! Accounts are never matched by email. A Discord login signs into the account that has this
//! Discord id linked, or creates a new account; if the email already belongs to an unlinked
//! account it is refused. Linking an existing account only happens from a logged-in session.
//!
//! Pending states and codes live in memory only; a restart cancels running logins.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use anyhow::anyhow;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Redirect, Response},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{LoginResponse, announce_new_member, login_response, tokens, user_by_id, validate};
use crate::{
    AppState,
    config::DiscordConfig,
    error::ApiError,
    extract::{ApiJson, AuthUser, ClientIp},
    now_millis,
    ratelimit::DISCORD_START,
};

/// `password_hash` of accounts created through Discord. Never a valid Argon2 hash, so password
/// login fails until a password is set via "Passwort vergessen".
pub const NO_PASSWORD: &str = "!discord";
const PROVIDER: &str = "discord";

const STATE_TTL: Duration = Duration::from_secs(10 * 60);
const CODE_TTL: Duration = Duration::from_secs(2 * 60);
/// Caps memory use if someone floods `start`.
const MAX_PENDING: usize = 1000;

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/auth/discord/start", post(start))
        .route("/auth/discord/link", post(start_link).delete(unlink))
        .route("/auth/discord/callback", get(callback))
        .route("/auth/discord/link/confirm", post(confirm_link))
        .route("/auth/discord/exchange", post(exchange))
}

// ---- in-memory flow state -----------------------------------------------------------------

enum Purpose {
    Login,
    Link(String),
}

struct Pending {
    purpose: Purpose,
    /// Desktop: port of the app's one-shot loopback server.
    loopback_port: Option<u16>,
    expires: Instant,
}

/// A finished Discord authorization, waiting for the client to claim it.
struct Verified {
    purpose: Purpose,
    profile: DiscordUser,
    expires: Instant,
}

#[derive(Default)]
struct Flows {
    states: HashMap<String, Pending>,
    codes: HashMap<String, Verified>,
}

impl Flows {
    fn prune(&mut self) {
        let now = Instant::now();
        self.states.retain(|_, p| p.expires > now);
        self.codes.retain(|_, v| v.expires > now);
    }
}

pub struct Discord {
    flows: Mutex<Flows>,
    http: reqwest::Client,
}

impl Discord {
    pub fn new() -> anyhow::Result<Self> {
        // main.rs installs ring already; tests and other embedders may not have.
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
        Ok(Self {
            flows: Mutex::default(),
            http: reqwest::Client::builder().timeout(Duration::from_secs(10)).build()?,
        })
    }

    fn flows(&self) -> std::sync::MutexGuard<'_, Flows> {
        let mut flows = self.flows.lock().unwrap_or_else(|e| e.into_inner());
        flows.prune();
        flows
    }
}

// ---- errors -------------------------------------------------------------------------------

fn disabled() -> ApiError {
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "discord_disabled",
        "Die Anmeldung mit Discord ist auf diesem Server nicht eingerichtet.",
    )
}

fn expired() -> ApiError {
    ApiError::bad_request("discord_expired", "Die Discord-Anmeldung ist abgelaufen. Bitte versuche es noch einmal.")
}

fn denied() -> ApiError {
    ApiError::bad_request("discord_denied", "Die Anmeldung bei Discord wurde abgebrochen.")
}

fn failed() -> ApiError {
    ApiError::new(
        StatusCode::BAD_GATEWAY,
        "discord_failed",
        "Discord hat nicht richtig geantwortet. Bitte versuche es später noch einmal.",
    )
}

fn email_unverified() -> ApiError {
    ApiError::bad_request(
        "discord_email_unverified",
        "Dein Discord-Account hat keine bestätigte E-Mail-Adresse. Bestätige sie zuerst bei Discord.",
    )
}

fn email_taken() -> ApiError {
    ApiError::new(
        StatusCode::CONFLICT,
        "discord_email_taken",
        "Es gibt schon einen Lumen-Account mit dieser E-Mail-Adresse. Melde dich damit an und verbinde \
         Discord unter Einstellungen → Mein Account.",
    )
}

fn already_linked() -> ApiError {
    ApiError::new(
        StatusCode::CONFLICT,
        "discord_already_linked",
        "Dieser Discord-Account ist schon mit einem anderen Lumen-Account verbunden.",
    )
}

fn other_linked() -> ApiError {
    ApiError::new(
        StatusCode::CONFLICT,
        "discord_other_linked",
        "Mit deinem Account ist schon ein anderer Discord-Account verbunden. Trenne ihn zuerst.",
    )
}

fn config(state: &AppState) -> Result<&DiscordConfig, ApiError> {
    state.config.discord.as_ref().ok_or_else(disabled)
}

// ---- start --------------------------------------------------------------------------------

#[derive(Deserialize)]
struct StartRequest {
    /// Desktop app: where its loopback server listens.
    loopback_port: Option<u16>,
}

#[derive(Serialize)]
struct StartResponse {
    url: String,
}

async fn start(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    ApiJson(req): ApiJson<StartRequest>,
) -> Result<Json<StartResponse>, ApiError> {
    state.limiter.hit(DISCORD_START, &ip)?;
    begin(&state, Purpose::Login, req.loopback_port).map(Json)
}

async fn start_link(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    ApiJson(req): ApiJson<StartRequest>,
) -> Result<Json<StartResponse>, ApiError> {
    state.limiter.hit(DISCORD_START, &claims.sub)?;
    begin(&state, Purpose::Link(claims.sub), req.loopback_port).map(Json)
}

fn begin(state: &AppState, purpose: Purpose, loopback_port: Option<u16>) -> Result<StartResponse, ApiError> {
    let cfg = config(state)?;
    if loopback_port.is_some_and(|p| p < 1024) {
        return Err(ApiError::bad_request("invalid_port", "Ungültiger Port."));
    }
    let oauth_state = tokens::new_token().0;
    {
        let mut flows = state.discord.flows();
        if flows.states.len() >= MAX_PENDING {
            return Err(ApiError::rate_limited(Duration::from_secs(60)));
        }
        let expires = Instant::now() + STATE_TTL;
        flows.states.insert(oauth_state.clone(), Pending { purpose, loopback_port, expires });
    }
    let url = reqwest::Url::parse_with_params(
        &format!("{}/oauth2/authorize", cfg.api_base),
        &[
            ("response_type", "code"),
            ("client_id", cfg.client_id.as_str()),
            ("scope", "identify email"),
            ("redirect_uri", cfg.redirect_uri.as_str()),
            ("state", oauth_state.as_str()),
            // Skips the consent screen when the user already authorized Lumen.
            ("prompt", "none"),
        ],
    )
    .map_err(|e| anyhow!("discord authorize url: {e}"))?;
    Ok(StartResponse { url: url.into() })
}

// ---- callback -----------------------------------------------------------------------------

#[derive(Deserialize)]
struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

async fn callback(State(state): State<Arc<AppState>>, Query(q): Query<CallbackQuery>) -> Response {
    let pending = q.state.as_deref().and_then(|s| state.discord.flows().states.remove(s));
    let Some(pending) = pending else {
        return back_to_client(&state, None, Err(expired()));
    };
    let result = match (q.code, q.error) {
        (Some(code), None) => fetch_profile(&state, &code).await,
        _ => Err(denied()),
    };
    back_to_client(&state, pending.loopback_port, result.map(|profile| (pending.purpose, profile)))
}

/// Redirects to the web client or the desktop app's loopback server with a one-time code.
fn back_to_client(state: &AppState, loopback_port: Option<u16>, result: Result<(Purpose, DiscordUser), ApiError>) -> Response {
    let base = match loopback_port {
        Some(port) => format!("http://127.0.0.1:{port}/discord"),
        None => format!("{}/", state.config.public_url),
    };
    let query = match result {
        Ok((purpose, profile)) => {
            let code = tokens::new_token().0;
            let param = match purpose {
                Purpose::Login => "discord_code",
                Purpose::Link(_) => "discord_link",
            };
            state.discord.flows().codes.insert(code.clone(), Verified { purpose, profile, expires: Instant::now() + CODE_TTL });
            format!("{param}={code}")
        }
        Err(e) => format!("discord_error={}", e.code),
    };
    Redirect::to(&format!("{base}?{query}")).into_response()
}

fn take_code(state: &AppState, code: &str) -> Result<Verified, ApiError> {
    state.discord.flows().codes.remove(code).ok_or_else(expired)
}

// ---- Discord API --------------------------------------------------------------------------

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
}

#[derive(Deserialize)]
struct DiscordUser {
    id: String,
    username: String,
    global_name: Option<String>,
    email: Option<String>,
    #[serde(default)]
    verified: bool,
}

fn upstream(e: reqwest::Error) -> ApiError {
    tracing::warn!(error = %e, "discord request failed");
    failed()
}

async fn fetch_profile(state: &AppState, code: &str) -> Result<DiscordUser, ApiError> {
    let cfg = config(state)?;
    let http = &state.discord.http;
    let res = http
        .post(format!("{}/api/oauth2/token", cfg.api_base))
        .basic_auth(&cfg.client_id, Some(&cfg.client_secret))
        .form(&[("grant_type", "authorization_code"), ("code", code), ("redirect_uri", cfg.redirect_uri.as_str())])
        .send()
        .await
        .map_err(upstream)?;
    if !res.status().is_success() {
        tracing::warn!(status = %res.status(), "discord token exchange failed");
        return Err(failed());
    }
    let token: TokenResponse = res.json().await.map_err(upstream)?;
    let res = http
        .get(format!("{}/api/users/@me", cfg.api_base))
        .bearer_auth(&token.access_token)
        .send()
        .await
        .map_err(upstream)?;
    if !res.status().is_success() {
        tracing::warn!(status = %res.status(), "discord user lookup failed");
        return Err(failed());
    }
    res.json().await.map_err(upstream)
}

// ---- accounts -----------------------------------------------------------------------------

async fn linked_user(state: &AppState, discord_id: &str) -> Result<Option<String>, ApiError> {
    Ok(sqlx::query_scalar("SELECT user_id FROM user_identities WHERE provider = ? AND provider_user_id = ?")
        .bind(PROVIDER)
        .bind(discord_id)
        .fetch_optional(&state.db)
        .await?)
}

async fn refresh_name(state: &AppState, d: &DiscordUser) -> Result<(), ApiError> {
    sqlx::query("UPDATE user_identities SET username = ? WHERE provider = ? AND provider_user_id = ?")
        .bind(&d.username)
        .bind(PROVIDER)
        .bind(&d.id)
        .execute(&state.db)
        .await?;
    Ok(())
}

async fn link(state: &AppState, user_id: &str, d: &DiscordUser) -> Result<(), ApiError> {
    let inserted = sqlx::query(
        "INSERT INTO user_identities (provider, provider_user_id, user_id, username, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(PROVIDER)
    .bind(&d.id)
    .bind(user_id)
    .bind(&d.username)
    .bind(now_millis())
    .execute(&state.db)
    .await;
    match inserted {
        Ok(_) => Ok(()),
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => match linked_user(state, &d.id).await? {
            Some(owner) if owner == user_id => refresh_name(state, d).await,
            Some(_) => Err(already_linked()),
            None => Err(other_linked()),
        },
        Err(e) => Err(e.into()),
    }
}

/// Returns the user id of the linked account, creating a new account if there is none.
async fn sign_in(state: &AppState, d: &DiscordUser) -> Result<String, ApiError> {
    if let Some(user_id) = linked_user(state, &d.id).await? {
        refresh_name(state, d).await?;
        return Ok(user_id);
    }
    let email = match (&d.email, d.verified) {
        (Some(e), true) => validate::normalize_email(e).ok_or_else(email_unverified)?,
        _ => return Err(email_unverified()),
    };
    let taken: Option<i64> = sqlx::query_scalar("SELECT 1 FROM users WHERE email = ?")
        .bind(&email)
        .fetch_optional(&state.db)
        .await?;
    if taken.is_some() {
        return Err(email_taken());
    }

    let user_id = Uuid::now_v7().to_string();
    let display_name = d
        .global_name
        .as_deref()
        .map(|s| s.chars().filter(|c| !c.is_control()).take(32).collect::<String>().trim().to_owned())
        .filter(|s| !s.is_empty());
    let now = now_millis();
    for attempt in 0..8 {
        let username = candidate_username(&d.username, attempt);
        let mut tx = state.db.begin().await?;
        let inserted = sqlx::query(
            "INSERT INTO users (id, email, username, password_hash, email_verified_at, created_at, display_name) \
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&user_id)
        .bind(&email)
        .bind(&username)
        .bind(NO_PASSWORD)
        .bind(now)
        .bind(now)
        .bind(&display_name)
        .execute(&mut *tx)
        .await;
        match inserted {
            Ok(_) => {}
            Err(sqlx::Error::Database(e)) if e.is_unique_violation() && e.message().contains("users.username") => {
                continue;
            }
            Err(sqlx::Error::Database(e)) if e.is_unique_violation() => return Err(email_taken()),
            Err(e) => return Err(e.into()),
        }
        sqlx::query(
            "INSERT INTO user_identities (provider, provider_user_id, user_id, username, created_at) \
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(PROVIDER)
        .bind(&d.id)
        .bind(&user_id)
        .bind(&d.username)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        announce_new_member(state, &user_id).await?;
        tracing::info!(%user_id, "account created via discord");
        return Ok(user_id);
    }
    Err(failed())
}

/// Lumen username derived from the Discord name; later attempts add a random suffix.
fn candidate_username(discord: &str, attempt: u32) -> String {
    let mut base: String =
        discord.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '.').take(32).collect();
    if base.len() < 3 {
        base = if base.is_empty() { "lumen".into() } else { format!("{base}_lumen") };
    }
    if attempt == 0 {
        return base;
    }
    let n = u16::from_le_bytes(tokens::random_bytes::<2>()) % 10_000;
    base.truncate(27);
    format!("{base}_{n:04}")
}

// ---- finishing a login --------------------------------------------------------------------

#[derive(Deserialize)]
struct ExchangeRequest {
    code: String,
    device_name: Option<String>,
}

async fn exchange(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    ApiJson(req): ApiJson<ExchangeRequest>,
) -> Result<Json<LoginResponse>, ApiError> {
    let verified = take_code(&state, &req.code)?;
    if !matches!(verified.purpose, Purpose::Login) {
        return Err(expired());
    }
    let user_id = sign_in(&state, &verified.profile).await?;
    let user = user_by_id(&state, &user_id).await?.ok_or_else(expired)?;
    login_response(&state, &user, validate::device_name(req.device_name.as_deref()), &ip).await
}

#[derive(Deserialize)]
struct ConfirmRequest {
    code: String,
}

async fn confirm_link(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    ApiJson(req): ApiJson<ConfirmRequest>,
) -> Result<StatusCode, ApiError> {
    let verified = take_code(&state, &req.code)?;
    match &verified.purpose {
        Purpose::Link(user_id) if *user_id == claims.sub => {}
        _ => return Err(expired()),
    }
    link(&state, &claims.sub, &verified.profile).await?;
    tracing::info!(user_id = %claims.sub, "discord linked");
    Ok(StatusCode::NO_CONTENT)
}

async fn unlink(State(state): State<Arc<AppState>>, AuthUser(claims): AuthUser) -> Result<StatusCode, ApiError> {
    let hash: String = sqlx::query_scalar("SELECT password_hash FROM users WHERE id = ?")
        .bind(&claims.sub)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(ApiError::unauthorized)?;
    if hash == NO_PASSWORD {
        return Err(ApiError::bad_request(
            "password_required",
            "Lege zuerst ein Passwort fest, sonst kommst du nach dem Trennen nicht mehr in deinen Account.",
        ));
    }
    sqlx::query("DELETE FROM user_identities WHERE user_id = ? AND provider = ?")
        .bind(&claims.sub)
        .bind(PROVIDER)
        .execute(&state.db)
        .await?;
    tracing::info!(user_id = %claims.sub, "discord unlinked");
    Ok(StatusCode::NO_CONTENT)
}
