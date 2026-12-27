mod common;

use axum::http::StatusCode;
use common::{SPACE_TEXT, TestApp, Ws};
use serde_json::{Value, json};

const SPACE: &str = "0190a000-0000-7000-8000-000000000100";
const CAT_GENERAL: &str = "0190a000-0000-7000-8000-000000000101";

fn channel<'a>(space: &'a Value, name: &str) -> Option<&'a Value> {
    space["categories"].as_array()?.iter().flat_map(|c| c["channels"].as_array().unwrap()).find(|c| c["name"] == name)
}

#[tokio::test]
async fn owner_creates_renames_and_deletes_channels() {
    let app = TestApp::new().await;
    let (_, owner) = app.user("owner").await;
    let (_, other) = app.user("other").await;
    let addr = app.serve().await;
    let (mut ws, _) = Ws::identify(addr, &other).await;

    let path = format!("/spaces/{SPACE}/channels");
    let body = json!({ "name": "  Neue Bauten ", "kind": "text", "category_id": CAT_GENERAL, "topic": "Zeigt her" });
    let (s, _) = app.call("POST", &path, Some(body.clone()), Some(&other)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    let (s, space) = app.call("POST", &path, Some(body), Some(&owner)).await;
    assert_eq!(s, StatusCode::CREATED, "{space}");
    let ch = channel(&space, "neue-bauten").expect("created");
    assert_eq!(ch["topic"], "Zeigt her");
    let id = ch["id"].as_str().unwrap().to_owned();
    let f = ws.expect("space_update").await;
    assert!(channel(&f["space"], "neue-bauten").is_some());

    let (s, space) = app
        .call("PATCH", &format!("{path}/{id}"), Some(json!({ "name": "bauten 2", "topic": "" })), Some(&owner))
        .await;
    assert_eq!(s, StatusCode::OK);
    let ch = channel(&space, "bauten-2").unwrap();
    assert_eq!(ch["topic"], Value::Null);

    let (s, _) = app.call("PATCH", &format!("{path}/{id}"), Some(json!({ "name": "  " })), Some(&owner)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = app.call("DELETE", &format!("{path}/{id}"), None, Some(&other)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, space) = app.call("DELETE", &format!("{path}/{id}"), None, Some(&owner)).await;
    assert_eq!(s, StatusCode::OK);
    assert!(channel(&space, "bauten-2").is_none());
    let (s, _) = app.call("DELETE", &format!("{path}/{id}"), None, Some(&owner)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    ws.close().await;
}

#[tokio::test]
async fn deleting_a_channel_drops_its_messages_and_keeps_the_last_text_channel() {
    let app = TestApp::new().await;
    let (_, owner) = app.user("owner").await;
    let (s, _) = app
        .call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(json!({ "content": "hallo" })), Some(&owner))
        .await;
    assert_eq!(s, StatusCode::OK);
    let path = format!("/spaces/{SPACE}/channels/{SPACE_TEXT}");
    let (s, _) = app.call("DELETE", &path, None, Some(&owner)).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = app.call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&owner)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM messages").fetch_one(&app.state.db).await.unwrap();
    assert_eq!(left, 0);

    // Remove every other text channel; the last one stays.
    let (_, spaces) = app.call("GET", "/spaces", None, Some(&owner)).await;
    let texts: Vec<String> = spaces[0]["categories"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|c| c["channels"].as_array().unwrap())
        .filter(|c| c["kind"] == "text")
        .map(|c| c["id"].as_str().unwrap().to_owned())
        .collect();
    for (i, id) in texts.iter().enumerate() {
        let (s, body) = app.call("DELETE", &format!("/spaces/{SPACE}/channels/{id}"), None, Some(&owner)).await;
        if i + 1 == texts.len() {
            assert_eq!(s, StatusCode::BAD_REQUEST);
            assert_eq!(body["error"], "last_channel");
        } else {
            assert_eq!(s, StatusCode::OK);
        }
    }
}
