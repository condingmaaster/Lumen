mod common;

use axum::http::StatusCode;
use common::{SPACE_TEXT, TestApp, Ws};
use serde_json::{Value, json};

const SPACE: &str = "0190a000-0000-7000-8000-000000000100";
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01\x08\x06\0\0\0\x1f\x15\xc4\x89";

async fn upload(app: &TestApp, token: &str, path: &str, body: &[u8]) -> (StatusCode, Value) {
    let auth = format!("Bearer {token}");
    let (s, _, bytes) = app.raw("POST", path, &[("authorization", auth.as_str()), ("content-type", "image/png")], body.to_vec()).await;
    (s, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn emoji_lifecycle_permissions_and_limits() {
    let app = TestApp::new().await;
    let (_, owner) = app.user("alice").await;
    let (_, other) = app.user("bob").await;

    let (s, e) = upload(&app, &other, &format!("/spaces/{SPACE}/emojis?name=party"), PNG).await;
    assert_eq!(s, StatusCode::FORBIDDEN, "{e}");
    let (s, e) = upload(&app, &owner, &format!("/spaces/{SPACE}/emojis?name=Bad-Name"), PNG).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{e}");
    let (s, e) = upload(&app, &owner, &format!("/spaces/{SPACE}/emojis?name=party"), b"not an image").await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{e}");
    let (s, e) = upload(&app, &owner, &format!("/spaces/{SPACE}/emojis?name=party"), &[b"\x89PNG\r\n\x1a\n".as_slice(), &[0u8; 256 * 1024]].concat()).await;
    assert_eq!(s, StatusCode::PAYLOAD_TOO_LARGE, "{e}");

    let addr = app.serve().await;
    let (mut ws, _) = Ws::identify(addr, &other).await;

    let (s, e) = upload(&app, &owner, &format!("/spaces/{SPACE}/emojis?name=party"), PNG).await;
    assert_eq!(s, StatusCode::CREATED, "{e}");
    assert_eq!(e["name"], "party");
    assert_eq!(e["animated"], false);
    let frame = ws.expect("emoji_update").await;
    assert_eq!(frame["emojis"][0]["id"], e["id"]);
    let (s, dup) = upload(&app, &owner, &format!("/spaces/{SPACE}/emojis?name=party"), PNG).await;
    assert_eq!(s, StatusCode::CONFLICT, "{dup}");

    // Served immutable; a new READY carries the emoji in the space.
    let (s, h, bytes) = app.raw("GET", e["url"].as_str().unwrap(), &[], vec![]).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(bytes, PNG);
    assert_eq!(h["content-type"], "image/png");
    let (_, ready) = Ws::identify(addr, &other).await;
    assert_eq!(ready["spaces"][0]["emojis"][0]["name"], "party");

    let id = e["id"].as_str().unwrap();
    let (s, _) = app.call("PATCH", &format!("/spaces/{SPACE}/emojis/{id}"), Some(json!({ "name": "party2" })), Some(&other)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, list) = app.call("PATCH", &format!("/spaces/{SPACE}/emojis/{id}"), Some(json!({ "name": "party2" })), Some(&owner)).await;
    assert_eq!(s, StatusCode::OK, "{list}");
    assert_eq!(list[0]["name"], "party2");

    // A custom emoji works as a reaction, normal and super.
    let (_, msg) = app.call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(json!({ "content": format!("<:party2:{id}>") })), Some(&owner)).await;
    let mid = msg["id"].as_str().unwrap();
    let key = format!("c:{id}");
    let url = format!("/channels/{SPACE_TEXT}/messages/{mid}/reactions/{key}");
    let (s, _) = app.call("PUT", &url, None, Some(&other)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = app.call("PUT", &format!("{url}?burst=true"), None, Some(&other)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = app.call("PUT", &url, None, Some(&owner)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, list) = app.call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&owner)).await;
    let r = &list[0]["reactions"][0];
    assert_eq!(r["emoji"], key);
    assert_eq!(r["user_ids"].as_array().unwrap().len(), 2);
    assert_eq!(r["burst_user_ids"].as_array().unwrap().len(), 1);
    // A plain press never downgrades a super reaction.
    let (s, _) = app.call("PUT", &url, None, Some(&other)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, list) = app.call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&owner)).await;
    assert_eq!(list[0]["reactions"][0]["burst_user_ids"].as_array().unwrap().len(), 1);
    // Unknown custom emoji and malformed keys are rejected.
    let bogus = "c:0190a000-0000-7000-8000-0000000000ff";
    let (s, _) = app.call("PUT", &format!("/channels/{SPACE_TEXT}/messages/{mid}/reactions/{bogus}"), None, Some(&owner)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = app.call("PUT", &format!("/channels/{SPACE_TEXT}/messages/{mid}/reactions/abc"), None, Some(&owner)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    let (s, list) = app.call("DELETE", &format!("/spaces/{SPACE}/emojis/{id}"), None, Some(&owner)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(list, json!([]));
    let (s, _, _) = app.raw("GET", e["url"].as_str().unwrap(), &[], vec![]).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    // Removing a reaction of a deleted emoji still works.
    let (s, _) = app.call("DELETE", &url, None, Some(&other)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn emoji_limit_per_space() {
    let app = TestApp::new().await;
    let (_, owner) = app.user("alice").await;
    for n in 0..100 {
        let (s, e) = upload(&app, &owner, &format!("/spaces/{SPACE}/emojis?name=e{n:03}"), PNG).await;
        assert_eq!(s, StatusCode::CREATED, "{n}: {e}");
    }
    let (s, e) = upload(&app, &owner, &format!("/spaces/{SPACE}/emojis?name=one_more"), PNG).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{e}");
    assert_eq!(e["error"], "too_many_emojis");
}

#[tokio::test]
async fn stickers_are_sent_as_messages() {
    let app = TestApp::new().await;
    let (_, owner) = app.user("alice").await;
    let (_, other) = app.user("bob").await;
    let (s, _) = upload(&app, &other, &format!("/spaces/{SPACE}/stickers?name=wave"), PNG).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, st) = upload(&app, &owner, &format!("/spaces/{SPACE}/stickers?name=wave&emoji=%F0%9F%91%8B"), PNG).await;
    assert_eq!(s, StatusCode::CREATED, "{st}");
    assert_eq!(st["emoji"], "👋");
    let (s, bad) = upload(&app, &owner, &format!("/spaces/{SPACE}/stickers?name=wave2&emoji=abc"), PNG).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{bad}");
    let (s, _, _) = app.raw("GET", st["url"].as_str().unwrap(), &[], vec![]).await;
    assert_eq!(s, StatusCode::OK);

    let id = st["id"].as_str().unwrap();
    let (s, m) = app.call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(json!({ "content": format!("<sticker:{id}>") })), Some(&other)).await;
    assert_eq!(s, StatusCode::OK, "{m}");
    let ghost = "<sticker:0190a000-0000-7000-8000-0000000000ff>";
    let (s, m) = app.call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(json!({ "content": ghost })), Some(&other)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{m}");

    let (s, list) = app.call("PATCH", &format!("/spaces/{SPACE}/stickers/{id}"), Some(json!({ "name": "hallo", "emoji": "" })), Some(&owner)).await;
    assert_eq!(s, StatusCode::OK, "{list}");
    assert_eq!(list[0]["name"], "hallo");
    assert_eq!(list[0]["emoji"], Value::Null);
    let (s, list) = app.call("DELETE", &format!("/spaces/{SPACE}/stickers/{id}"), None, Some(&owner)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(list, json!([]));
}
