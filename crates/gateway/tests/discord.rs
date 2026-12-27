//! "Login with Discord" against a fake Discord API.

mod common;

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use axum::{
    Form, Json, Router,
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use common::{PASSWORD, TestApp, test_config};
use lumen_gateway::config::DiscordConfig;
use serde_json::{Value, json};

/// Authorization code -> Discord profile returned for it.
type Profiles = Arc<Mutex<HashMap<String, Value>>>;

struct Fake {
    app: TestApp,
    profiles: Profiles,
}

async fn fake_discord(profiles: Profiles) -> String {
    async fn token(
        State(_): State<Profiles>,
        headers: HeaderMap,
        Form(form): Form<HashMap<String, String>>,
    ) -> Result<Json<Value>, StatusCode> {
        let basic = headers.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or("");
        if !basic.starts_with("Basic ") || form.get("redirect_uri").map(String::as_str) != Some("https://lumen.test/cb") {
            return Err(StatusCode::UNAUTHORIZED);
        }
        Ok(Json(json!({ "access_token": form["code"], "token_type": "Bearer" })))
    }
    async fn me(State(profiles): State<Profiles>, headers: HeaderMap) -> Result<Json<Value>, StatusCode> {
        let auth = headers.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or("");
        let code = auth.strip_prefix("Bearer ").ok_or(StatusCode::UNAUTHORIZED)?;
        profiles.lock().unwrap().get(code).cloned().map(Json).ok_or(StatusCode::UNAUTHORIZED)
    }
    let router = Router::new()
        .route("/api/oauth2/token", post(token))
        .route("/api/users/@me", get(me))
        .with_state(profiles);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    format!("http://{addr}")
}

impl Fake {
    async fn new() -> Self {
        let profiles = Profiles::default();
        let api_base = fake_discord(profiles.clone()).await;
        let mut config = test_config();
        config.discord = Some(DiscordConfig {
            client_id: "client".into(),
            client_secret: "secret".into(),
            redirect_uri: "https://lumen.test/cb".into(),
            api_base,
        });
        Self { app: TestApp::with_config(config).await, profiles }
    }

    /// Registers what Discord returns for `code`.
    fn profile(&self, code: &str, id: &str, username: &str, email: &str) {
        self.profiles.lock().unwrap().insert(
            code.into(),
            json!({ "id": id, "username": username, "global_name": "Discord Name", "email": email, "verified": true }),
        );
    }

    /// Runs the callback as Discord's redirect would; returns status, Location and body.
    async fn callback(&self, start: &Value, code: &str) -> (StatusCode, String, String) {
        let url = start["url"].as_str().unwrap();
        let state = url.split("state=").nth(1).unwrap().split('&').next().unwrap();
        let (status, headers, body) =
            self.app.raw("GET", &format!("/auth/discord/callback?code={code}&state={state}"), &[], vec![]).await;
        let location = headers.get("location").map(|v| v.to_str().unwrap().to_owned()).unwrap_or_default();
        (status, location, String::from_utf8(body).unwrap())
    }

    /// Full web login; returns the exchange response.
    async fn web_login(&self, code: &str) -> (StatusCode, Value) {
        let (_, start) = self.app.post("/auth/discord/start", json!({})).await;
        let (status, location, _) = self.callback(&start, code).await;
        assert_eq!(status, StatusCode::SEE_OTHER);
        let Some(one_time) = location.strip_prefix("https://lumen.test/?discord_code=") else {
            return (StatusCode::BAD_REQUEST, json!({ "location": location }));
        };
        self.app.post("/auth/discord/exchange", json!({ "code": one_time, "device_name": "Test" })).await
    }
}

#[tokio::test]
async fn web_login_creates_account_and_reuses_it() {
    let f = Fake::new().await;
    f.profile("c1", "111", "steve", "steve@test.de");

    let (s, first) = f.web_login("c1").await;
    assert_eq!(s, StatusCode::OK, "{first}");
    assert_eq!(first["user"]["username"], "steve");
    let token = first["access_token"].as_str().unwrap();
    let (_, me) = f.app.call("GET", "/me", None, Some(token)).await;
    assert_eq!(me["has_password"], false);
    assert_eq!(me["discord_username"], "steve");
    assert_eq!(me["display_name"], "Discord Name");

    // Same Discord account again: same Lumen account.
    let (s, second) = f.web_login("c1").await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(second["user"]["id"], first["user"]["id"]);

    // No password yet, so password login fails like a wrong password.
    let (s, body) = f.app.post("/auth/login", json!({ "email": "steve@test.de", "password": "!discord" })).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED, "{body}");
}

#[tokio::test]
async fn exchange_code_works_once() {
    let f = Fake::new().await;
    f.profile("c1", "111", "steve", "steve@test.de");
    let (_, start) = f.app.post("/auth/discord/start", json!({})).await;
    let (_, location, _) = f.callback(&start, "c1").await;
    let code = location.split("discord_code=").nth(1).unwrap();
    let (s, _) = f.app.post("/auth/discord/exchange", json!({ "code": code })).await;
    assert_eq!(s, StatusCode::OK);
    let (s, body) = f.app.post("/auth/discord/exchange", json!({ "code": code })).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "discord_expired");
}

#[tokio::test]
async fn existing_email_is_not_linked_automatically() {
    let f = Fake::new().await;
    f.app.user("alex").await;
    f.profile("c1", "222", "alex_dc", "alex@test.de");
    let (s, body) = f.web_login("c1").await;
    assert_eq!(s, StatusCode::CONFLICT);
    assert_eq!(body["error"], "discord_email_taken");
}

#[tokio::test]
async fn unknown_state_and_denied_consent_fail() {
    let f = Fake::new().await;
    let (s, headers, _) = f.app.raw("GET", "/auth/discord/callback?code=x&state=forged", &[], vec![]).await;
    assert_eq!(s, StatusCode::SEE_OTHER);
    assert_eq!(headers["location"], "https://lumen.test/?discord_error=discord_expired");

    let (_, start) = f.app.post("/auth/discord/start", json!({})).await;
    let state = start["url"].as_str().unwrap().split("state=").nth(1).unwrap().split('&').next().unwrap().to_owned();
    let (_, headers, _) =
        f.app.raw("GET", &format!("/auth/discord/callback?error=access_denied&state={state}"), &[], vec![]).await;
    assert_eq!(headers["location"], "https://lumen.test/?discord_error=discord_denied");
    // The state is single-use.
    let (_, headers, _) = f.app.raw("GET", &format!("/auth/discord/callback?code=c1&state={state}"), &[], vec![]).await;
    assert_eq!(headers["location"], "https://lumen.test/?discord_error=discord_expired");
}

impl Fake {
    /// Starts a link for `token`, runs the callback and returns the one-time link code.
    async fn link_code(&self, token: &str, code: &str) -> String {
        let (s, start) = self.app.call("POST", "/auth/discord/link", Some(json!({})), Some(token)).await;
        assert_eq!(s, StatusCode::OK, "{start}");
        let (_, location, _) = self.callback(&start, code).await;
        location.strip_prefix("https://lumen.test/?discord_link=").unwrap_or_else(|| panic!("{location}")).to_owned()
    }
}

#[tokio::test]
async fn link_needs_confirm_by_the_same_user() {
    let f = Fake::new().await;
    let (_, alex) = f.app.user("alex").await;
    let (_, bob) = f.app.user("bob").await;
    f.profile("c1", "333", "alex_dc", "other@test.de");

    // The callback alone links nothing.
    let link = f.link_code(&alex, "c1").await;
    let (_, me) = f.app.call("GET", "/me", None, Some(&alex)).await;
    assert_eq!(me["discord_username"], Value::Null);

    // Someone else cannot claim it (and the code is gone afterwards).
    let (s, body) = f.app.call("POST", "/auth/discord/link/confirm", Some(json!({ "code": link })), Some(&bob)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{body}");
    let (s, _) = f.app.call("POST", "/auth/discord/link/confirm", Some(json!({ "code": link })), Some(&alex)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // A link code is no login code either.
    let link = f.link_code(&alex, "c1").await;
    let (s, _) = f.app.post("/auth/discord/exchange", json!({ "code": link })).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    let link = f.link_code(&alex, "c1").await;
    let (s, _) = f.app.call("POST", "/auth/discord/link/confirm", Some(json!({ "code": link })), Some(&alex)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, me) = f.app.call("GET", "/me", None, Some(&alex)).await;
    assert_eq!(me["discord_username"], "alex_dc");
    assert_eq!(me["has_password"], true);
}

#[tokio::test]
async fn desktop_login_redirects_to_loopback() {
    let f = Fake::new().await;
    let (alex_id, alex) = f.app.user("alex").await;
    f.profile("c1", "333", "alex_dc", "other@test.de");
    let link = f.link_code(&alex, "c1").await;
    f.app.call("POST", "/auth/discord/link/confirm", Some(json!({ "code": link })), Some(&alex)).await;

    let (s, body) = f.app.post("/auth/discord/start", json!({ "loopback_port": 80 })).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{body}");
    let (_, start) = f.app.post("/auth/discord/start", json!({ "loopback_port": 51234 })).await;
    let (s, location, _) = f.callback(&start, "c1").await;
    assert_eq!(s, StatusCode::SEE_OTHER);
    let code = location.strip_prefix("http://127.0.0.1:51234/discord?discord_code=").unwrap_or_else(|| panic!("{location}"));
    let (s, body) = f.app.post("/auth/discord/exchange", json!({ "code": code, "device_name": "Lumen Desktop" })).await;
    assert_eq!(s, StatusCode::OK, "{body}");
    assert_eq!(body["user"]["id"], alex_id.as_str());

    // Errors go to the loopback server too.
    let (_, start) = f.app.post("/auth/discord/start", json!({ "loopback_port": 51234 })).await;
    let state = start["url"].as_str().unwrap().split("state=").nth(1).unwrap().split('&').next().unwrap().to_owned();
    let (_, headers, _) =
        f.app.raw("GET", &format!("/auth/discord/callback?error=access_denied&state={state}"), &[], vec![]).await;
    assert_eq!(headers["location"], "http://127.0.0.1:51234/discord?discord_error=discord_denied");

    // Password accounts may unlink.
    let (s, _) = f.app.call("DELETE", "/auth/discord/link", None, Some(&alex)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, me) = f.app.call("GET", "/me", None, Some(&alex)).await;
    assert_eq!(me["discord_username"], Value::Null);
}

#[tokio::test]
async fn discord_only_account_cannot_unlink_until_password_set() {
    let f = Fake::new().await;
    f.profile("c1", "555", "steve", "steve@test.de");
    let (_, login) = f.web_login("c1").await;
    let token = login["access_token"].as_str().unwrap();
    let (s, body) = f.app.call("DELETE", "/auth/discord/link", None, Some(token)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "password_required");

    // "Passwort vergessen" sets a password; then password login works.
    f.app.post("/auth/forgot", json!({ "email": "steve@test.de" })).await;
    let reset = f.app.last_token("password_reset");
    let (s, _) = f.app.post("/auth/reset", json!({ "token": reset, "new_password": PASSWORD })).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = f.app.post("/auth/login", json!({ "email": "steve@test.de", "password": PASSWORD })).await;
    assert_eq!(s, StatusCode::OK);
}

#[tokio::test]
async fn username_collision_gets_suffix() {
    let f = Fake::new().await;
    f.app.user("steve").await;
    f.profile("c1", "666", "steve", "steve2@test.de");
    let (s, login) = f.web_login("c1").await;
    assert_eq!(s, StatusCode::OK, "{login}");
    let name = login["user"]["username"].as_str().unwrap();
    assert!(name.starts_with("steve_") && name.len() == 10, "{name}");
}

#[tokio::test]
async fn unverified_discord_email_is_refused() {
    let f = Fake::new().await;
    f.profiles.lock().unwrap().insert("c1".into(), json!({ "id": "777", "username": "x", "email": null, "verified": false }));
    let (s, body) = f.web_login("c1").await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "discord_email_unverified");
}

#[tokio::test]
async fn disabled_without_config() {
    let app = TestApp::new().await;
    let (s, body) = app.post("/auth/discord/start", json!({})).await;
    assert_eq!(s, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"], "discord_disabled");
}
