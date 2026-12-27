mod common;

use axum::http::StatusCode;
use common::{PASSWORD, TestApp};
use serde_json::json;

#[tokio::test]
async fn full_account_lifecycle() {
    let app = TestApp::new().await;

    let (s, body) = app
        .post("/auth/register", json!({ "email": " Jona@Example.org ", "username": "Jona", "password": PASSWORD }))
        .await;
    assert_eq!(s, StatusCode::CREATED);
    assert_eq!(body, json!({ "status": "verification_sent" }));
    let mail = app.mails("verify_email").pop().unwrap();
    assert_eq!(mail.to, "jona@example.org");
    assert_eq!(mail.locale, "de");
    assert_eq!(mail.vars["username"], "Jona");
    assert!(mail.vars["link"].as_str().unwrap().starts_with("https://lumen.test/verify?token="));

    // Not verified yet: correct password reveals it, wrong password does not.
    let (s, body) = app.post("/auth/login", json!({ "email": "jona@example.org", "password": PASSWORD })).await;
    assert_eq!((s, body["error"].as_str()), (StatusCode::FORBIDDEN, Some("email_not_verified")));
    let (s, body) = app.post("/auth/login", json!({ "email": "jona@example.org", "password": "wrong password!" })).await;
    assert_eq!((s, body["error"].as_str()), (StatusCode::UNAUTHORIZED, Some("invalid_credentials")));

    // Verify logs in; the token is single use.
    let token = app.last_token("verify_email");
    let (s, body) = app.post("/auth/verify", json!({ "token": token })).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["user"]["email"], "jona@example.org");
    assert_eq!(body["user"]["username"], "Jona");
    assert!(body["access_token"].is_string() && body["refresh_token"].is_string());
    let (s, body) = app.post("/auth/verify", json!({ "token": token })).await;
    assert_eq!((s, body["error"].as_str()), (StatusCode::BAD_REQUEST, Some("invalid_token")));

    // Login (email is case-insensitive).
    let (s, login) = app
        .post("/auth/login", json!({ "email": "JONA@example.org", "password": PASSWORD, "device_name": "Laptop" }))
        .await;
    assert_eq!(s, StatusCode::OK, "{login}");
    let access = login["access_token"].as_str().unwrap();
    let refresh1 = login["refresh_token"].as_str().unwrap().to_owned();

    // /me
    let (s, me) = app.call("GET", "/me", None, Some(access)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(me["username"], "Jona");
    assert_eq!(me["id"], login["user"]["id"]);
    assert!(me["created_at"].is_i64());
    assert!(me.get("password_hash").is_none());
    let (s, body) = app.call("GET", "/me", None, None).await;
    assert_eq!((s, body["error"].as_str()), (StatusCode::UNAUTHORIZED, Some("unauthorized")));
    let (s, _) = app.call("GET", "/me", None, Some("not.a.jwt")).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);

    // Refresh rotates the token.
    let (s, r) = app.post("/auth/refresh", json!({ "refresh_token": refresh1 })).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let refresh2 = r["refresh_token"].as_str().unwrap().to_owned();
    assert_ne!(refresh1, refresh2);
    let (s, _) = app.call("GET", "/me", None, r["access_token"].as_str()).await;
    assert_eq!(s, StatusCode::OK);
    let (s, r) = app.post("/auth/refresh", json!({ "refresh_token": refresh2 })).await;
    assert_eq!(s, StatusCode::OK);
    let refresh3 = r["refresh_token"].as_str().unwrap().to_owned();

    // Replaying an old (rotated) token revokes the whole session, including the newest token.
    let (s, body) = app.post("/auth/refresh", json!({ "refresh_token": refresh1 })).await;
    assert_eq!((s, body["error"].as_str()), (StatusCode::UNAUTHORIZED, Some("refresh_token_reused")));
    let (s, body) = app.post("/auth/refresh", json!({ "refresh_token": refresh3 })).await;
    assert_eq!((s, body["error"].as_str()), (StatusCode::UNAUTHORIZED, Some("invalid_refresh_token")));

    // Logout ends a session.
    let (_, login) = app.post("/auth/login", json!({ "email": "jona@example.org", "password": PASSWORD })).await;
    let refresh = login["refresh_token"].as_str().unwrap();
    let (s, body) = app.post("/auth/logout", json!({ "refresh_token": refresh })).await;
    assert_eq!((s, body), (StatusCode::NO_CONTENT, serde_json::Value::Null));
    let (s, _) = app.post("/auth/refresh", json!({ "refresh_token": refresh })).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn register_validation_and_conflicts() {
    let app = TestApp::new().await;
    let reg = |email: &str, username: &str, password: &str| {
        json!({ "email": email, "username": username, "password": password })
    };

    let (s, b) = app.post("/auth/register", reg("nope", "valid_name", PASSWORD)).await;
    assert_eq!((s, b["error"].as_str()), (StatusCode::BAD_REQUEST, Some("invalid_email")));
    assert!(b["message"].is_string());
    let (s, b) = app.post("/auth/register", reg("a@b.de", "x!", PASSWORD)).await;
    assert_eq!(b["error"], "invalid_username", "{s}");
    let (s, b) = app.post("/auth/register", reg("a@b.de", "valid_name", "short")).await;
    assert_eq!(b["error"], "password_too_short", "{s}");
    let (_, b) = app.post("/auth/register", reg("a@b.de", "valid_name", &"x".repeat(257))).await;
    assert_eq!(b["error"], "password_too_long");
    let (s, b) = app.call("POST", "/auth/register", Some(json!({ "email": 1 })), None).await;
    assert_eq!((s, b["error"].as_str()), (StatusCode::BAD_REQUEST, Some("invalid_request")));

    app.verified_user("taken@b.de", "Taken").await;
    let verify_mails = app.mails("verify_email").len();

    // Username clash is reported (case-insensitive).
    let (s, b) = app.post("/auth/register", reg("other@b.de", "taken", PASSWORD)).await;
    assert_eq!((s, b["error"].as_str()), (StatusCode::CONFLICT, Some("username_taken")));

    // A taken username wins even with a registered email, so 201 vs 409 reveals nothing.
    let (s, _) = app.post("/auth/register", reg("taken@b.de", "TAKEN", PASSWORD)).await;
    assert_eq!(s, StatusCode::CONFLICT);

    // Existing (verified) email: same answer as success, no new mail.
    let (s, b) = app.post("/auth/register", reg("TAKEN@b.de", "fresh_name", PASSWORD)).await;
    assert_eq!((s, b), (StatusCode::CREATED, json!({ "status": "verification_sent" })));
    assert_eq!(app.mails("verify_email").len(), verify_mails);
}

#[tokio::test]
async fn resend_only_mails_unverified_accounts() {
    let app = TestApp::new().await;
    let (s, _) = app.post("/auth/register", json!({ "email": "u@b.de", "username": "unver", "password": PASSWORD })).await;
    assert_eq!(s, StatusCode::CREATED);
    let (s, _) = app.post("/auth/resend", json!({ "email": "u@b.de" })).await;
    assert_eq!(s, StatusCode::ACCEPTED);
    assert_eq!(app.mails("verify_email").len(), 2);
    // Both links work until used (each is single use).
    let (s, _) = app.post("/auth/verify", json!({ "token": app.last_token("verify_email") })).await;
    assert_eq!(s, StatusCode::OK);

    let (s, _) = app.post("/auth/resend", json!({ "email": "u@b.de" })).await;
    assert_eq!(s, StatusCode::ACCEPTED);
    let (s, _) = app.post("/auth/resend", json!({ "email": "nobody@b.de" })).await;
    assert_eq!(s, StatusCode::ACCEPTED);
    assert_eq!(app.mails("verify_email").len(), 2);
}

#[tokio::test]
async fn forgot_and_reset_revokes_sessions() {
    let app = TestApp::new().await;
    let first = app.verified_user("r@b.de", "resetter").await;
    let (_, second) = app.post("/auth/login", json!({ "email": "r@b.de", "password": PASSWORD })).await;

    let (s, _) = app.post("/auth/forgot", json!({ "email": "nobody@b.de" })).await;
    assert_eq!(s, StatusCode::ACCEPTED);
    assert!(app.mails("password_reset").is_empty());

    let (s, _) = app.post("/auth/forgot", json!({ "email": "R@b.de" })).await;
    assert_eq!(s, StatusCode::ACCEPTED);
    let old_token = app.last_token("password_reset");
    let (s, _) = app.post("/auth/forgot", json!({ "email": "r@b.de" })).await;
    assert_eq!(s, StatusCode::ACCEPTED);
    let token = app.last_token("password_reset");
    assert!(app.mails("password_reset")[0].vars["link"].as_str().unwrap().starts_with("https://lumen.test/reset?token="));

    // Older link was superseded; too-short password is rejected without consuming the token.
    let (s, b) = app.post("/auth/reset", json!({ "token": old_token, "new_password": "brand new password" })).await;
    assert_eq!((s, b["error"].as_str()), (StatusCode::BAD_REQUEST, Some("invalid_token")));
    let (_, b) = app.post("/auth/reset", json!({ "token": token, "new_password": "short" })).await;
    assert_eq!(b["error"], "password_too_short");

    let (s, _) = app.post("/auth/reset", json!({ "token": token, "new_password": "brand new password" })).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    assert_eq!(app.mails("password_changed").len(), 1);
    assert_eq!(app.mails("password_changed")[0].vars["username"], "resetter");
    let changed = &app.mails("password_changed")[0].vars;
    assert!(changed["time"].as_str().unwrap().ends_with(" Uhr UTC"));
    assert_eq!(changed.as_object().unwrap().len(), 2);

    for session in [&first, &second] {
        let (s, b) = app.post("/auth/refresh", json!({ "refresh_token": session["refresh_token"] })).await;
        assert_eq!((s, b["error"].as_str()), (StatusCode::UNAUTHORIZED, Some("invalid_refresh_token")));
    }
    let (s, _) = app.post("/auth/reset", json!({ "token": token, "new_password": "another password" })).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    let (s, _) = app.post("/auth/login", json!({ "email": "r@b.de", "password": PASSWORD })).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let (s, _) = app.post("/auth/login", json!({ "email": "r@b.de", "password": "brand new password" })).await;
    assert_eq!(s, StatusCode::OK);
}

#[tokio::test]
async fn register_rate_limit_per_ip() {
    let app = TestApp::new().await;
    for i in 0..5 {
        let (s, _) = app
            .post("/auth/register", json!({ "email": format!("u{i}@b.de"), "username": format!("user{i}"), "password": PASSWORD }))
            .await;
        assert_eq!(s, StatusCode::CREATED);
    }
    let (s, b) = app.post("/auth/register", json!({ "email": "u9@b.de", "username": "user9", "password": PASSWORD })).await;
    assert_eq!((s, b["error"].as_str()), (StatusCode::TOO_MANY_REQUESTS, Some("rate_limited")));
}

#[tokio::test]
async fn login_lockout_after_repeated_failures() {
    let app = TestApp::new().await;
    app.verified_user("l@b.de", "locked").await;
    for _ in 0..5 {
        let (s, _) = app.post("/auth/login", json!({ "email": "l@b.de", "password": "wrong password" })).await;
        assert_eq!(s, StatusCode::UNAUTHORIZED);
    }
    // Locked out even with the right password.
    let (s, b) = app.post("/auth/login", json!({ "email": "l@b.de", "password": PASSWORD })).await;
    assert_eq!((s, b["error"].as_str()), (StatusCode::TOO_MANY_REQUESTS, Some("rate_limited")));
}

#[tokio::test]
async fn forgot_rate_limit_per_email() {
    let app = TestApp::new().await;
    for _ in 0..3 {
        let (s, _) = app.post("/auth/forgot", json!({ "email": "x@b.de" })).await;
        assert_eq!(s, StatusCode::ACCEPTED);
    }
    let (s, b) = app.post("/auth/forgot", json!({ "email": "X@b.de" })).await;
    assert_eq!((s, b["error"].as_str()), (StatusCode::TOO_MANY_REQUESTS, Some("rate_limited")));
}

#[tokio::test]
async fn voice_token_requires_login() {
    let app = TestApp::new().await;
    let (s, b) = app.post("/voice/token", json!({ "room": "lobby", "identity": "x" })).await;
    assert_eq!((s, b["error"].as_str()), (StatusCode::UNAUTHORIZED, Some("unauthorized")));

    // Logged in but LiveKit not configured in tests.
    let login = app.verified_user("v@b.de", "voicer").await;
    let (s, b) = app.call("POST", "/voice/token", Some(json!({ "room": "lobby" })), login["access_token"].as_str()).await;
    assert_eq!((s, b["error"].as_str()), (StatusCode::SERVICE_UNAVAILABLE, Some("voice_unavailable")));
}
