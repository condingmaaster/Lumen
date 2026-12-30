mod common;

use axum::http::StatusCode;
use common::{TestApp, Ws};
use serde_json::{Value, json};

const SPACE: &str = "0190a000-0000-7000-8000-000000000100";

async fn set(app: &TestApp, token: &str, user: &str, nickname: Value) -> (StatusCode, Value) {
    app.call("PUT", &format!("/spaces/{SPACE}/members/{user}/nickname"), Some(json!({ "nickname": nickname })), Some(token))
        .await
}

async fn nicknames(app: &TestApp, token: &str) -> Value {
    let (s, spaces) = app.call("GET", "/spaces", None, Some(token)).await;
    assert_eq!(s, StatusCode::OK);
    let space = spaces.as_array().unwrap().iter().find(|sp| sp["id"] == SPACE).unwrap().clone();
    space.get("nicknames").cloned().unwrap_or(json!({}))
}

#[tokio::test]
async fn set_own_and_clear() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_owner_id, _owner) = app.user("chefin").await;
    let (b_id, b) = app.user("bert").await;
    let (mut wb, _) = Ws::identify(addr, &b).await;

    // Trimmed, inner whitespace collapsed; `@me` addresses the caller.
    let (s, r) = set(&app, &b, "@me", json!("  Der   Baumeister ")).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r, json!({ "user_id": b_id, "nickname": "Der Baumeister" }));
    let up = wb.expect("nickname_update").await;
    assert_eq!(up["space_id"], SPACE);
    assert_eq!(up["user_id"], b_id);
    assert_eq!(up["nickname"], "Der Baumeister");
    assert_eq!(nicknames(&app, &b).await, json!({ b_id.clone(): "Der Baumeister" }));

    // Same value again: no frame.
    let (s, _) = set(&app, &b, &b_id, json!("Der Baumeister")).await;
    assert_eq!(s, StatusCode::OK);
    wb.expect_none("nickname_update", 300).await;

    // Blank clears, so does null.
    let (s, r) = set(&app, &b, &b_id, json!("   ")).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(r["nickname"], Value::Null);
    let up = wb.expect("nickname_update").await;
    assert_eq!(up["nickname"], Value::Null);
    assert_eq!(nicknames(&app, &b).await, json!({}));
    set(&app, &b, &b_id, json!("Bertie")).await;
    wb.expect("nickname_update").await;
    let (s, _) = set(&app, &b, &b_id, Value::Null).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(wb.expect("nickname_update").await["nickname"], Value::Null);
}

#[tokio::test]
async fn owner_sets_others_but_members_cannot() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    // The first verified user owns the default space.
    let (owner_id, owner) = app.user("chefin").await;
    let (b_id, b) = app.user("bert").await;
    let (c_id, c) = app.user("carla").await;
    let (mut wc, _) = Ws::identify(addr, &c).await;

    let (s, r) = set(&app, &owner, &b_id, json!("Neuling")).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let up = wc.expect("nickname_update").await;
    assert_eq!(up["user_id"], b_id);
    assert_eq!(up["nickname"], "Neuling");

    for (target, nick) in [(&b_id, json!("Hacker")), (&owner_id, json!("Boss")), (&b_id, Value::Null)] {
        let (s, e) = set(&app, &c, target, nick).await;
        assert_eq!(s, StatusCode::FORBIDDEN, "{e}");
        assert_eq!(e["error"], "forbidden");
    }
    assert_eq!(nicknames(&app, &c).await, json!({ b_id.clone(): "Neuling" }));

    // The owner can also clear it again; the member can still change their own.
    let (s, _) = set(&app, &owner, &b_id, json!("")).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = set(&app, &c, &c_id, json!("Carlchen")).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(nicknames(&app, &b).await, json!({ c_id.clone(): "Carlchen" }));
}

#[tokio::test]
async fn validation() {
    let app = TestApp::new().await;
    let (a_id, a) = app.user("chefin").await;
    let max = "ä".repeat(32);
    let (s, r) = set(&app, &a, &a_id, json!(max)).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["nickname"], max);
    let (s, e) = set(&app, &a, &a_id, json!("x".repeat(33))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert_eq!(e["error"], "invalid_nickname");
    // Control characters are dropped, not counted.
    let (s, r) = set(&app, &a, &a_id, json!("Lu\u{0}na\u{7}")).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(r["nickname"], "Luna");
    let (s, _) = set(&app, &a, &a_id, json!(5)).await;
    assert!(s.is_client_error(), "{s}");
    // Unauthenticated.
    let (s, _) = app
        .call("PUT", &format!("/spaces/{SPACE}/members/{a_id}/nickname"), Some(json!({ "nickname": "x" })), None)
        .await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn non_members_and_unknown_spaces_are_rejected() {
    let app = TestApp::new().await;
    let (_, owner) = app.user("chefin").await;
    // Registered but never verified: not a member of any space.
    let (s, _) = app
        .post("/auth/register", json!({ "email": "neu@test.de", "username": "neu", "password": common::PASSWORD }))
        .await;
    assert_eq!(s, StatusCode::CREATED);
    let pending: String = sqlx::query_scalar("SELECT id FROM users WHERE username = 'neu'")
        .fetch_one(&app.state.db)
        .await
        .unwrap();
    for target in [pending.as_str(), "0190a000-0000-7000-8000-00000000dead"] {
        let (s, e) = set(&app, &owner, target, json!("Geist")).await;
        assert_eq!(s, StatusCode::NOT_FOUND, "{e}");
        assert_eq!(e["error"], "member_not_found");
    }
    let (s, e) = app
        .call(
            "PUT",
            "/spaces/0190a000-0000-7000-8000-00000000beef/members/@me/nickname",
            Some(json!({ "nickname": "x" })),
            Some(&owner),
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    assert_eq!(e["error"], "space_not_found");
}

#[tokio::test]
async fn appears_in_member_listing_and_ready() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a_id, a) = app.user("chefin").await;
    let (b_id, b) = app.user("bert").await;
    set(&app, &a, "@me", json!("Chefin")).await;
    set(&app, &a, &b_id, json!("Bertram")).await;

    let (_, spaces) = app.call("GET", "/spaces", None, Some(&b)).await;
    let space = spaces.as_array().unwrap().iter().find(|sp| sp["id"] == SPACE).unwrap();
    assert_eq!(space["nicknames"], json!({ a_id.clone(): "Chefin", b_id.clone(): "Bertram" }));
    // Members keep their normal profile; the nickname lives next to them.
    let member = space["members"].as_array().unwrap().iter().find(|m| m["id"] == b_id).unwrap();
    assert_eq!(member["username"], "bert");

    let (_, ready) = Ws::identify(addr, &b).await;
    let space = ready["spaces"].as_array().unwrap().iter().find(|sp| sp["id"] == SPACE).unwrap();
    assert_eq!(space["nicknames"][&b_id], "Bertram");
}
