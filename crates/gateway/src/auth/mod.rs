//! Built-in email + password accounts: registration, verification, login, sessions,
//! password reset.
//!
//! Enumeration policy: `register` (for an already registered email), `resend` and `forgot`
//! answer identically whether or not the email exists. Registering an existing email sends
//! nothing new, except that an existing *unverified* account gets its verification mail
//! again (subject to the per-email mail limit). `username_taken` is checked before the email and is the one unavoidable leak.

pub mod discord;
pub mod jwt;
pub mod password;
pub mod tokens;
pub mod validate;

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    response::IntoResponse,
    routing::post,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::{
    AppState,
    error::ApiError,
    extract::{ApiJson, ClientIp},
    now_millis,
    ratelimit::{LOGIN_PER_EMAIL, LOGIN_PER_IP_EMAIL, MAIL_PER_EMAIL, MAIL_PER_IP, REGISTER_PER_IP},
};

const HOUR_MS: i64 = 60 * 60 * 1000;
const VERIFY_TOKEN_TTL_MS: i64 = 24 * HOUR_MS;
const RESET_TOKEN_TTL_MS: i64 = 30 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS: i64 = 30 * 24 * HOUR_MS;

const PURPOSE_VERIFY: &str = "verify_email";
const PURPOSE_RESET: &str = "password_reset";

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/auth/register", post(register))
        .route("/auth/verify", post(verify))
        .route("/auth/resend", post(resend))
        .route("/auth/login", post(login))
        .route("/auth/refresh", post(refresh))
        .route("/auth/logout", post(logout))
        .route("/auth/forgot", post(forgot))
        .route("/auth/reset", post(reset))
        .merge(discord::routes())
}

// ---- wire types ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct RegisterRequest {
    pub email: String,
    pub username: String,
    pub password: String,
}

#[derive(Deserialize)]
pub struct TokenRequest {
    pub token: String,
}

#[derive(Deserialize)]
pub struct EmailRequest {
    pub email: String,
}

#[derive(Deserialize)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
    pub device_name: Option<String>,
}

#[derive(Deserialize)]
pub struct RefreshRequest {
    pub refresh_token: String,
}

#[derive(Deserialize)]
pub struct ResetRequest {
    pub token: String,
    pub new_password: String,
}

/// Public view of an account. `created_at` is unix milliseconds.
#[derive(Debug, Serialize, Deserialize)]
pub struct UserView {
    pub id: String,
    pub email: String,
    pub username: String,
    pub created_at: i64,
}

#[derive(Serialize)]
pub struct LoginResponse {
    pub access_token: String,
    pub refresh_token: String,
    pub user: UserView,
}

#[derive(Serialize)]
pub struct RefreshResponse {
    pub access_token: String,
    pub refresh_token: String,
}

#[derive(sqlx::FromRow)]
struct UserRow {
    id: String,
    email: String,
    username: String,
    password_hash: String,
    email_verified_at: Option<i64>,
    created_at: i64,
    /// Bot accounts never get a session (no password, no reset, no Discord login).
    is_bot: bool,
}

impl UserRow {
    fn view(&self) -> UserView {
        UserView {
            id: self.id.clone(),
            email: self.email.clone(),
            username: self.username.clone(),
            created_at: self.created_at,
        }
    }
}

async fn user_by_email(state: &AppState, email: &str) -> Result<Option<UserRow>, ApiError> {
    Ok(sqlx::query_as::<_, UserRow>(
        "SELECT id, email, username, password_hash, email_verified_at, created_at, is_bot FROM users WHERE email = ?",
    )
        .bind(email)
        .fetch_optional(&state.db)
        .await?)
}

async fn user_by_id(state: &AppState, id: &str) -> Result<Option<UserRow>, ApiError> {
    Ok(sqlx::query_as::<_, UserRow>(
        "SELECT id, email, username, password_hash, email_verified_at, created_at, is_bot FROM users WHERE id = ?",
    )
        .bind(id)
        .fetch_optional(&state.db)
        .await?)
}

// ---- errors -------------------------------------------------------------------------------

fn invalid_token() -> ApiError {
    ApiError::bad_request("invalid_token", "Der Link ist ungültig oder abgelaufen.")
}

fn username_taken_error() -> ApiError {
    ApiError::new(StatusCode::CONFLICT, "username_taken", "Dieser Benutzername ist bereits vergeben.")
}

fn invalid_credentials() -> ApiError {
    ApiError::new(StatusCode::UNAUTHORIZED, "invalid_credentials", "E-Mail-Adresse oder Passwort ist falsch.")
}

fn invalid_refresh_token() -> ApiError {
    ApiError::new(
        StatusCode::UNAUTHORIZED,
        "invalid_refresh_token",
        "Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.",
    )
}

// ---- helpers ------------------------------------------------------------------------------

/// Creates a one-time token row and returns the raw token for the mail link.
async fn issue_one_time_token(state: &AppState, user_id: &str, purpose: &str, ttl_ms: i64) -> Result<String, ApiError> {
    let (token, hash) = tokens::new_token();
    let now = now_millis();
    sqlx::query(
        "INSERT INTO one_time_tokens (id, user_id, purpose, token_hash, created_at, expires_at) \
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(user_id)
    .bind(purpose)
    .bind(hash)
    .bind(now)
    .bind(now + ttl_ms)
    .execute(&state.db)
    .await?;
    Ok(token)
}

async fn send_verify_mail(state: &AppState, user: &UserRow) -> Result<(), ApiError> {
    let token = issue_one_time_token(state, &user.id, PURPOSE_VERIFY, VERIFY_TOKEN_TTL_MS).await?;
    let link = format!("{}/verify?token={token}", state.config.public_url);
    state.mailer.send("verify_email", &user.email, json!({ "username": user.username, "link": link }));
    Ok(())
}

/// Opens a new session and returns `(access_token, refresh_token)`.
async fn create_session(
    state: &AppState,
    user: &UserRow,
    device_name: String,
    ip: &str,
) -> Result<(String, String), ApiError> {
    // Last line of defence for every login path (password, verify link, Discord).
    if user.is_bot {
        return Err(ApiError::unauthorized());
    }
    let session_id = Uuid::now_v7().to_string();
    let (refresh, hash) = tokens::new_token();
    let now = now_millis();
    sqlx::query(
        "INSERT INTO sessions (id, user_id, refresh_token_hash, device_name, ip, created_at, last_used_at, expires_at) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&session_id)
    .bind(&user.id)
    .bind(hash)
    .bind(device_name)
    .bind(ip)
    .bind(now)
    .bind(now)
    .bind(now + REFRESH_TOKEN_TTL_MS)
    .execute(&state.db)
    .await?;
    let access = state.jwt.issue(&user.id, &user.username, &session_id)?;
    Ok((access, refresh))
}

async fn login_response(state: &AppState, user: &UserRow, device: String, ip: &str) -> Result<Json<LoginResponse>, ApiError> {
    let (access_token, refresh_token) = create_session(state, user, device, ip).await?;
    Ok(Json(LoginResponse { access_token, refresh_token, user: user.view() }))
}

fn mail_limits(state: &AppState, ip: &str, email: &str) -> Result<(), ApiError> {
    state.limiter.hit(MAIL_PER_IP, ip)?;
    state.limiter.hit(MAIL_PER_EMAIL, email)
}

// ---- handlers -----------------------------------------------------------------------------

async fn register(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    ApiJson(req): ApiJson<RegisterRequest>,
) -> Result<impl IntoResponse, ApiError> {
    let email = validate::email(&req.email)?;
    let username = validate::username(&req.username)?;
    validate::new_password(&req.password)?;
    // Counted after cheap validation, so typos in the form don't burn the hourly budget.
    state.limiter.hit(REGISTER_PER_IP, &ip)?;

    let accepted = (StatusCode::CREATED, Json(json!({ "status": "verification_sent" })));

    // Hash before any lookup so that new and existing emails take the same time.
    let password_hash = state.passwords.hash(req.password).await?;

    // Username first, regardless of who owns it: checking it only for new emails would let
    // anyone probe whether an email is registered (201 vs 409 with a known-taken username).
    let username_taken: Option<i64> = sqlx::query_scalar("SELECT 1 FROM users WHERE username = ?")
        .bind(&username)
        .fetch_optional(&state.db)
        .await?;
    if username_taken.is_some() {
        return Err(username_taken_error());
    }

    if let Some(existing) = user_by_email(&state, &email).await? {
        if existing.email_verified_at.is_none() && state.limiter.hit(MAIL_PER_EMAIL, &email).is_ok() {
            send_verify_mail(&state, &existing).await?;
        }
        return Ok(accepted);
    }

    let user = UserRow {
        id: Uuid::now_v7().to_string(),
        email,
        username,
        password_hash,
        email_verified_at: None,
        created_at: now_millis(),
        is_bot: false,
    };
    let inserted = sqlx::query(
        "INSERT INTO users (id, email, username, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(&user.id)
    .bind(&user.email)
    .bind(&user.username)
    .bind(&user.password_hash)
    .bind(user.created_at)
    .execute(&state.db)
    .await;

    match inserted {
        Ok(_) => {}
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => {
            if e.message().contains("users.username") {
                return Err(username_taken_error());
            }
            // Email registered concurrently: answer like for any existing email.
            return Ok(accepted);
        }
        Err(e) => return Err(e.into()),
    }

    state.limiter.hit(MAIL_PER_EMAIL, &user.email).ok();
    send_verify_mail(&state, &user).await?;
    tracing::info!(user_id = %user.id, "account registered");
    Ok(accepted)
}

async fn verify(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    ApiJson(req): ApiJson<TokenRequest>,
) -> Result<Json<LoginResponse>, ApiError> {
    let now = now_millis();
    let user_id: Option<String> = sqlx::query_scalar(
        "UPDATE one_time_tokens SET used_at = ? \
         WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ? RETURNING user_id",
    )
    .bind(now)
    .bind(tokens::hash_token(&req.token))
    .bind(PURPOSE_VERIFY)
    .bind(now)
    .fetch_optional(&state.db)
    .await?;
    let user_id = user_id.ok_or_else(invalid_token)?;

    let newly_verified = sqlx::query("UPDATE users SET email_verified_at = ? WHERE id = ? AND email_verified_at IS NULL")
        .bind(now)
        .bind(&user_id)
        .execute(&state.db)
        .await?
        .rows_affected()
        > 0;
    if newly_verified {
        announce_new_member(&state, &user_id).await?;
    }
    let user = user_by_id(&state, &user_id).await?.ok_or_else(invalid_token)?;
    tracing::info!(user_id = %user.id, "email verified");
    login_response(&state, &user, "Browser".into(), &ip).await
}

async fn resend(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    ApiJson(req): ApiJson<EmailRequest>,
) -> Result<StatusCode, ApiError> {
    let Some(email) = validate::normalize_email(&req.email) else {
        return Ok(StatusCode::ACCEPTED);
    };
    mail_limits(&state, &ip, &email)?;
    if let Some(user) = user_by_email(&state, &email).await?
        && user.email_verified_at.is_none()
    {
        send_verify_mail(&state, &user).await?;
    }
    Ok(StatusCode::ACCEPTED)
}

async fn login(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    ApiJson(req): ApiJson<LoginRequest>,
) -> Result<Json<LoginResponse>, ApiError> {
    let email = req.email.trim().to_lowercase();
    let key = format!("{ip}|{email}");
    state.limiter.check_lockout(&key)?;
    state.limiter.hit(LOGIN_PER_IP_EMAIL, &key)?;
    state.limiter.hit(LOGIN_PER_EMAIL, &email)?;

    if req.password.chars().count() > password::MAX_LEN {
        state.limiter.record_login_failure(&key);
        return Err(invalid_credentials());
    }

    let user = user_by_email(&state, &email).await?;
    // Discord-only accounts have no password yet: verify against the dummy so it simply fails.
    // Bot accounts never log in: same dummy check, so they look like a wrong password.
    let hash = user
        .as_ref()
        .filter(|u| !u.is_bot)
        .map(|u| u.password_hash.clone())
        .filter(|h| h != discord::NO_PASSWORD);
    let ok = state.passwords.verify(req.password, hash).await?;
    let user = match user {
        Some(u) if ok => u,
        _ => {
            state.limiter.record_login_failure(&key);
            return Err(invalid_credentials());
        }
    };
    state.limiter.record_login_success(&key);

    // Only revealed after the correct password was given.
    if user.email_verified_at.is_none() {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "email_not_verified",
            "Bitte bestätige zuerst deine E-Mail-Adresse.",
        ));
    }
    login_response(&state, &user, validate::device_name(req.device_name.as_deref()), &ip).await
}

async fn refresh(
    State(state): State<Arc<AppState>>,
    ApiJson(req): ApiJson<RefreshRequest>,
) -> Result<Json<RefreshResponse>, ApiError> {
    let old_hash = tokens::hash_token(&req.refresh_token);
    let (new_token, new_hash) = tokens::new_token();
    let now = now_millis();

    let mut tx = state.db.begin().await?;
    let rotated: Option<(String, String)> = sqlx::query_as(
        "UPDATE sessions SET refresh_token_hash = ?, last_used_at = ?, expires_at = ? \
         WHERE refresh_token_hash = ? AND expires_at > ? RETURNING id, user_id",
    )
    .bind(&new_hash)
    .bind(now)
    .bind(now + REFRESH_TOKEN_TTL_MS)
    .bind(&old_hash)
    .bind(now)
    .fetch_optional(&mut *tx)
    .await?;

    let Some((session_id, user_id)) = rotated else {
        // A token that was already rotated away is being replayed: someone else has a copy.
        let reused: Option<String> =
            sqlx::query_scalar("SELECT session_id FROM rotated_refresh_tokens WHERE token_hash = ?")
                .bind(&old_hash)
                .fetch_optional(&mut *tx)
                .await?;
        if let Some(session_id) = reused {
            sqlx::query("DELETE FROM sessions WHERE id = ?").bind(&session_id).execute(&mut *tx).await?;
            tx.commit().await?;
            tracing::warn!(%session_id, "refresh token reuse detected; session revoked");
            return Err(ApiError::new(
                StatusCode::UNAUTHORIZED,
                "refresh_token_reused",
                "Deine Sitzung wurde aus Sicherheitsgründen beendet. Bitte melde dich erneut an.",
            ));
        }
        return Err(invalid_refresh_token());
    };

    sqlx::query("INSERT INTO rotated_refresh_tokens (token_hash, session_id) VALUES (?, ?)")
        .bind(&old_hash)
        .bind(&session_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    let user = user_by_id(&state, &user_id).await?.filter(|u| !u.is_bot).ok_or_else(invalid_refresh_token)?;
    let access_token = state.jwt.issue(&user.id, &user.username, &session_id)?;
    Ok(Json(RefreshResponse { access_token, refresh_token: new_token }))
}

async fn logout(
    State(state): State<Arc<AppState>>,
    ApiJson(req): ApiJson<RefreshRequest>,
) -> Result<StatusCode, ApiError> {
    let ended: Option<(String, String)> =
        sqlx::query_as("DELETE FROM sessions WHERE refresh_token_hash = ? RETURNING id, user_id")
            .bind(tokens::hash_token(&req.refresh_token))
            .fetch_optional(&state.db)
            .await?;
    if let Some((session_id, user_id)) = ended {
        state.hub.disconnect_sessions(&user_id, |sid| sid == session_id);
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn forgot(
    State(state): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    ApiJson(req): ApiJson<EmailRequest>,
) -> Result<StatusCode, ApiError> {
    let Some(email) = validate::normalize_email(&req.email) else {
        return Ok(StatusCode::ACCEPTED);
    };
    mail_limits(&state, &ip, &email)?;
    if let Some(user) = user_by_email(&state, &email).await?
        && !user.is_bot
    {
        // Only the newest reset link stays valid.
        sqlx::query(
            "UPDATE one_time_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL",
        )
        .bind(now_millis())
        .bind(&user.id)
        .bind(PURPOSE_RESET)
        .execute(&state.db)
        .await?;
        let token = issue_one_time_token(&state, &user.id, PURPOSE_RESET, RESET_TOKEN_TTL_MS).await?;
        let link = format!("{}/reset?token={token}", state.config.public_url);
        state.mailer.send("password_reset", &user.email, json!({ "username": user.username, "link": link }));
    }
    Ok(StatusCode::ACCEPTED)
}

async fn reset(
    State(state): State<Arc<AppState>>,
    ApiJson(req): ApiJson<ResetRequest>,
) -> Result<StatusCode, ApiError> {
    validate::new_password(&req.new_password)?;
    let token_hash = tokens::hash_token(&req.token);
    let now = now_millis();

    // Cheap check first so invalid tokens don't cost an argon2 hash.
    let valid: Option<String> = sqlx::query_scalar(
        "SELECT user_id FROM one_time_tokens \
         WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?",
    )
    .bind(&token_hash)
    .bind(PURPOSE_RESET)
    .bind(now)
    .fetch_optional(&state.db)
    .await?;
    let Some(valid_user) = valid else {
        return Err(invalid_token());
    };
    if user_by_id(&state, &valid_user).await?.is_none_or(|u| u.is_bot) {
        return Err(invalid_token());
    }
    let password_hash = state.passwords.hash(req.new_password).await?;

    let now = now_millis();
    let mut tx = state.db.begin().await?;
    let user_id: Option<String> = sqlx::query_scalar(
        "UPDATE one_time_tokens SET used_at = ? \
         WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ? RETURNING user_id",
    )
    .bind(now)
    .bind(&token_hash)
    .bind(PURPOSE_RESET)
    .bind(now)
    .fetch_optional(&mut *tx)
    .await?;
    let user_id = user_id.ok_or_else(invalid_token)?;

    let was_unverified: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM users WHERE id = ? AND email_verified_at IS NULL")
            .bind(&user_id)
            .fetch_optional(&mut *tx)
            .await?;
    // Completing a reset proves control of the mailbox, so it also verifies the email.
    sqlx::query(
        "UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?",
    )
    .bind(&password_hash)
    .bind(now)
    .bind(&user_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM sessions WHERE user_id = ?").bind(&user_id).execute(&mut *tx).await?;
    sqlx::query("UPDATE one_time_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL")
        .bind(now)
        .bind(&user_id)
        .bind(PURPOSE_RESET)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    state.hub.disconnect_sessions(&user_id, |_| true);
    if was_unverified.is_some() {
        announce_new_member(&state, &user_id).await?;
    }

    if let Some(user) = user_by_id(&state, &user_id).await? {
        let time = crate::mail::format_time_de(now);
        state.mailer.send("password_changed", &user.email, json!({ "username": user.username, "time": time }));
    }
    tracing::info!(%user_id, "password reset; all sessions revoked");
    Ok(StatusCode::NO_CONTENT)
}

/// A freshly verified user joined the default space: tell everyone (`user_update`) and make
/// the first verified user the space owner.
async fn announce_new_member(state: &AppState, user_id: &str) -> Result<(), ApiError> {
    crate::spaces::ensure_default_space(&state.db).await?;
    if let Some(user) = crate::users::public_user(&state.db, user_id).await? {
        state.hub.send(&crate::realtime::Audience::All, &lumen_protocol::ServerFrame::UserUpdate { user });
    }
    Ok(())
}
