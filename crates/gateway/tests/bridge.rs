mod common;

use axum::http::StatusCode;
use common::{SPACE_TEXT, SPACE_VOICE, SPACE_VOICE_2, TestApp, Ws, test_config};
use serde_json::{Value, json};

const TOKEN: &str = "bridge-secret-bridge-secret";
const SPACE: &str = "0190a000-0000-7000-8000-000000000100";
const DC: &str = "bridge:dc:123456789012345678";
const MC: &str = "bridge:mc:0f0e0d0c-0b0a-4908-8706-050403020100";

async fn app() -> TestApp {
    app_with_ttl(400).await
}

async fn app_with_ttl(ms: u64) -> TestApp {
    TestApp::with_config(lumen_gateway::config::Config {
        bridge_token: Some(TOKEN.into()),
        bridge_ttl: std::time::Duration::from_millis(ms),
        ..test_config()
    })
    .await
}

fn dc(name: &str) -> Value {
    json!({ "id": DC, "name": name, "source": "discord", "avatar_url": "https://cdn.discordapp.com/avatars/1/a.png" })
}

fn mc() -> Value {
    json!({ "id": MC, "name": "Steve", "source": "minecraft", "avatar_url": null })
}

async fn report(app: &TestApp, token: Option<&str>, channel: &str, members: Vec<Value>) -> (StatusCode, Value) {
    app.call("POST", "/bridge/voice", Some(json!({ "channel_id": channel, "members": members })), token).await
}

#[tokio::test]
async fn endpoint_is_off_without_a_token() {
    let app = TestApp::new().await;
    let (s, _) = report(&app, Some(TOKEN), SPACE_VOICE, vec![mc()]).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn rejects_bad_tokens_channels_and_members() {
    let app = app().await;
    let (_, user) = app.user("someone").await;
    assert_eq!(report(&app, None, SPACE_VOICE, vec![mc()]).await.0, StatusCode::FORBIDDEN);
    assert_eq!(report(&app, Some("wrong"), SPACE_VOICE, vec![mc()]).await.0, StatusCode::FORBIDDEN);
    // A user's access token is no bridge token.
    assert_eq!(report(&app, Some(&user), SPACE_VOICE, vec![mc()]).await.0, StatusCode::FORBIDDEN);

    let (s, body) = report(&app, Some(TOKEN), SPACE_TEXT, vec![mc()]).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "not_a_voice_channel");
    let (s, _) = report(&app, Some(TOKEN), "0190a000-0000-7000-8000-00000000dead", vec![mc()]).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    for bad in [
        json!({ "id": "0190a000-0000-7000-8000-000000000001", "name": "x", "source": "discord" }),
        json!({ "id": "bridge:hub:talk", "name": "x", "source": "minecraft" }),
        json!({ "id": MC, "name": "x", "source": "discord" }),
        json!({ "id": DC, "name": " \u{7} ", "source": "discord" }),
        json!({ "id": DC, "name": "x", "source": "telegram" }),
    ] {
        let (s, body) = report(&app, Some(TOKEN), SPACE_VOICE, vec![bad.clone()]).await;
        assert!(s == StatusCode::BAD_REQUEST || s == StatusCode::UNPROCESSABLE_ENTITY, "{bad} -> {s} {body}");
    }
    let many = (0..101).map(|i| json!({ "id": format!("bridge:dc:{i}"), "name": "x", "source": "discord" })).collect();
    let (s, body) = report(&app, Some(TOKEN), SPACE_VOICE, many).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "too_many_members");
}

#[tokio::test]
async fn members_show_up_change_and_leave() {
    let app = app().await;
    let addr = app.serve().await;
    let (_, token) = app.user("watcher").await;
    let (mut ws, _) = Ws::identify(addr, &token).await;

    assert_eq!(report(&app, Some(TOKEN), SPACE_VOICE, vec![dc("Anna"), mc()]).await.0, StatusCode::NO_CONTENT);
    let mut seen = Vec::new();
    for _ in 0..2 {
        let f = ws.expect("voice_state_update").await;
        seen.push(f["state"].clone());
    }
    let anna = seen.iter().find(|s| s["user_id"] == DC).expect("discord member");
    assert_eq!(anna["channel_id"], SPACE_VOICE);
    assert_eq!(anna["bridge"]["source"], "discord");
    assert_eq!(anna["bridge"]["name"], "Anna");
    assert_eq!(anna["bridge"]["avatar_url"], "https://cdn.discordapp.com/avatars/1/a.png");
    assert_eq!(anna["self_mute"], false);
    assert_eq!(anna["video"], false);
    let steve = seen.iter().find(|s| s["user_id"] == MC).expect("minecraft member");
    assert_eq!(steve["bridge"]["source"], "minecraft");
    assert_eq!(steve["bridge"]["avatar_url"], Value::Null);

    // A newcomer gets them in READY.
    let (_, token2) = app.user("late").await;
    let (w2, ready) = Ws::identify(addr, &token2).await;
    assert_eq!(ready["voice_states"].as_array().unwrap().len(), 2, "{ready}");
    w2.close().await;

    // Same list again: nothing to announce.
    report(&app, Some(TOKEN), SPACE_VOICE, vec![dc("Anna"), mc()]).await;
    ws.expect_none("voice_state_update", 200).await;

    // Renamed Anna, Steve left.
    report(&app, Some(TOKEN), SPACE_VOICE, vec![dc("Anna B")]).await;
    let r = ws.expect("voice_state_remove").await;
    assert_eq!(r["user_id"], MC);
    assert_eq!(r["channel_id"], SPACE_VOICE);
    let u = ws.expect("voice_state_update").await;
    assert_eq!(u["state"]["bridge"]["name"], "Anna B");

    // Anna moved to the other bridged channel: removed here, added there.
    report(&app, Some(TOKEN), SPACE_VOICE_2, vec![dc("Anna B")]).await;
    let r = ws.expect("voice_state_remove").await;
    assert_eq!((r["user_id"].as_str(), r["channel_id"].as_str()), (Some(DC), Some(SPACE_VOICE)));
    let u = ws.expect("voice_state_update").await;
    assert_eq!(u["state"]["channel_id"], SPACE_VOICE_2);

    // Empty list (hub shutting down): gone.
    report(&app, Some(TOKEN), SPACE_VOICE_2, vec![]).await;
    let r = ws.expect("voice_state_remove").await;
    assert_eq!(r["user_id"], DC);
}

#[tokio::test]
async fn members_expire_without_reports_and_dont_count_as_users() {
    let app = app_with_ttl(1000).await;
    let addr = app.serve().await;
    let (user_id, token) = app.user("watcher").await;
    let (mut ws, _) = Ws::identify(addr, &token).await;

    report(&app, Some(TOKEN), SPACE_VOICE, vec![mc()]).await;
    ws.expect("voice_state_update").await;
    // A heartbeat before the TTL (1 s here) keeps them past the first report's expiry.
    tokio::time::sleep(std::time::Duration::from_millis(600)).await;
    report(&app, Some(TOKEN), SPACE_VOICE, vec![mc()]).await;
    ws.expect_none("voice_state_remove", 700).await;
    let r = ws.expect("voice_state_remove").await;
    assert_eq!(r["user_id"], MC);

    // A real user joining next to them is a normal voice state (no `bridge` field).
    report(&app, Some(TOKEN), SPACE_VOICE, vec![mc()]).await;
    ws.expect("voice_state_update").await;
    ws.send(json!({ "op": "voice_join", "channel_id": SPACE_VOICE, "self_mute": false, "self_deaf": false })).await;
    let me = ws.expect_where("voice_state_update", |f| f["state"]["user_id"] == user_id.as_str()).await;
    assert!(me["state"].get("bridge").is_none(), "{me}");
    // While a Lumen user is in it (the first user owns the space), the channel can't be deleted;
    // bridge members alone don't block that (see below).
    let (_, body) = app.call("DELETE", &format!("/spaces/{SPACE}/channels/{SPACE_VOICE}"), None, Some(&token)).await;
    assert_eq!(body["error"], "channel_in_use");
    ws.send(json!({ "op": "voice_leave" })).await;
    ws.expect_where("voice_state_remove", |f| f["user_id"] == user_id.as_str()).await;
}

#[tokio::test]
async fn a_voice_channel_with_only_bridge_members_can_be_deleted() {
    let app = app().await;
    let (_, owner) = app.user("owner").await;
    let addr = app.serve().await;
    let (mut ws, _) = Ws::identify(addr, &owner).await;

    report(&app, Some(TOKEN), SPACE_VOICE, vec![mc()]).await;
    ws.expect("voice_state_update").await;
    let (s, body) = app.call("DELETE", &format!("/spaces/{SPACE}/channels/{SPACE_VOICE}"), None, Some(&owner)).await;
    assert_eq!(s, StatusCode::OK, "{body}");
    let r = ws.expect("voice_state_remove").await;
    assert_eq!(r["user_id"], MC);
    // The hub's next report for the deleted channel is refused.
    assert_eq!(report(&app, Some(TOKEN), SPACE_VOICE, vec![mc()]).await.0, StatusCode::NOT_FOUND);
}
