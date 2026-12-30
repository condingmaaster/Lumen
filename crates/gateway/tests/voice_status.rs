mod common;

use axum::http::StatusCode;
use common::{SPACE_TEXT, SPACE_VOICE, SPACE_VOICE_2, TestApp, Ws, test_config};
use serde_json::{Value, json};

const BRIDGE_TOKEN: &str = "bridge-secret-bridge-secret";

async fn set(app: &TestApp, token: &str, channel: &str, status: Value) -> (StatusCode, Value) {
    app.call("PUT", &format!("/channels/{channel}/voice-status"), Some(json!({ "status": status })), Some(token)).await
}

async fn join(ws: &mut Ws, user: &str, channel: &str) {
    ws.send(json!({ "op": "voice_join", "channel_id": channel, "self_mute": false, "self_deaf": false })).await;
    ws.expect_where("voice_state_update", |f| f["state"]["user_id"] == user && f["state"]["channel_id"] == channel).await;
}

/// The status of a voice channel as listed in a space snapshot (READY or `GET /spaces`).
fn status_in(spaces: &Value, channel: &str) -> Value {
    for sp in spaces.as_array().unwrap() {
        for cat in sp["categories"].as_array().unwrap() {
            for ch in cat["channels"].as_array().unwrap() {
                if ch["id"] == channel {
                    return ch.get("voice_status").cloned().unwrap_or(Value::Null);
                }
            }
        }
    }
    panic!("channel {channel} not found");
}

async fn update(ws: &mut Ws, channel: &str) -> Value {
    ws.expect_where("voice_status_update", |f| f["channel_id"] == channel).await
}

#[tokio::test]
async fn connected_member_sets_and_everyone_sees_it() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_owner, _) = app.user("owner").await;
    let (a, ta) = app.user("anna").await;
    let (_, tb) = app.user("bert").await;
    let (mut wa, _) = Ws::identify(addr, &ta).await;
    let (mut wb, _) = Ws::identify(addr, &tb).await;
    join(&mut wa, &a, SPACE_VOICE).await;

    let (s, body) = set(&app, &ta, SPACE_VOICE, json!("  Bauen am Spawn  ")).await;
    assert_eq!(s, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "Bauen am Spawn");
    // Broadcast to everyone who can see the channel, including someone not in voice.
    let f = update(&mut wb, SPACE_VOICE).await;
    assert_eq!(f["status"], "Bauen am Spawn");
    assert_eq!(f["user_id"], a);
    assert_eq!(update(&mut wa, SPACE_VOICE).await["status"], "Bauen am Spawn");

    // Setting the same text again sends nothing.
    assert_eq!(set(&app, &ta, SPACE_VOICE, json!("Bauen am Spawn")).await.0, StatusCode::OK);
    wb.expect_none("voice_status_update", 200).await;

    // In READY and GET /spaces; other channels have none.
    let (_ws, ready) = Ws::identify(addr, &tb).await;
    assert_eq!(status_in(&ready["spaces"], SPACE_VOICE), "Bauen am Spawn");
    assert_eq!(status_in(&ready["spaces"], SPACE_VOICE_2), Value::Null);
    let (s, spaces) = app.call("GET", "/spaces", None, Some(&tb)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(status_in(&spaces, SPACE_VOICE), "Bauen am Spawn");
}

#[tokio::test]
async fn not_connected_cannot_set() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_owner, towner) = app.user("owner").await;
    let (a, ta) = app.user("anna").await;
    let (_, tb) = app.user("bert").await;
    let (mut wa, _) = Ws::identify(addr, &ta).await;
    join(&mut wa, &a, SPACE_VOICE).await;

    // Bert is not in voice; Anna is in another channel than the one she targets.
    let (s, body) = set(&app, &tb, SPACE_VOICE, json!("Hallo")).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    assert_eq!(body["error"], "not_in_voice");
    assert_eq!(set(&app, &ta, SPACE_VOICE_2, json!("Hallo")).await.0, StatusCode::FORBIDDEN);
    // The owner can't set one without being connected either.
    assert_eq!(set(&app, &towner, SPACE_VOICE, json!("Hallo")).await.0, StatusCode::FORBIDDEN);
    // Without a login: nothing.
    let (s, _) = app.call("PUT", &format!("/channels/{SPACE_VOICE}/voice-status"), Some(json!({ "status": "x" })), None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    wa.expect_none("voice_status_update", 200).await;
}

#[tokio::test]
async fn validation() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a, ta) = app.user("anna").await;
    let (mut wa, _) = Ws::identify(addr, &ta).await;
    join(&mut wa, &a, SPACE_VOICE).await;

    let (s, body) = set(&app, &ta, SPACE_VOICE, json!("x".repeat(61))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "invalid_voice_status");
    // 60 chars (multi-byte ones count as one) is fine; surrounding spaces don't count.
    let sixty = "ä".repeat(60);
    let (s, body) = set(&app, &ta, SPACE_VOICE, json!(format!("  {sixty}  "))).await;
    assert_eq!(s, StatusCode::OK, "{body}");
    assert_eq!(body["status"], sixty);
    // Control characters are dropped.
    let (_, body) = set(&app, &ta, SPACE_VOICE, json!("a\u{7}b\n")).await;
    assert_eq!(body["status"], "a b");

    // Text channels, DMs and unknown channels have no voice status.
    let (s, body) = set(&app, &ta, SPACE_TEXT, json!("x")).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "not_a_voice_channel");
    let (s, _) = set(&app, &ta, "0190a000-0000-7000-8000-00000000dead", json!("x")).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn empty_clears() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a, ta) = app.user("anna").await;
    let (b, tb) = app.user("bert").await;
    let (mut wa, _) = Ws::identify(addr, &ta).await;
    let (mut wb, _) = Ws::identify(addr, &tb).await;
    join(&mut wa, &a, SPACE_VOICE).await;
    join(&mut wb, &b, SPACE_VOICE).await;

    set(&app, &ta, SPACE_VOICE, json!("PvP-Runde")).await;
    update(&mut wb, SPACE_VOICE).await;
    update(&mut wa, SPACE_VOICE).await;
    // Anyone connected may change it, not only who set it; whitespace clears.
    let (s, body) = set(&app, &tb, SPACE_VOICE, json!("   ")).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["status"], Value::Null);
    let f = update(&mut wa, SPACE_VOICE).await;
    assert_eq!(f["status"], Value::Null);
    assert_eq!(f["user_id"], b);
    update(&mut wb, SPACE_VOICE).await;

    // null and DELETE clear too.
    set(&app, &ta, SPACE_VOICE, json!("x")).await;
    assert_eq!(update(&mut wb, SPACE_VOICE).await["status"], "x");
    set(&app, &ta, SPACE_VOICE, Value::Null).await;
    assert_eq!(update(&mut wb, SPACE_VOICE).await["status"], Value::Null);
    set(&app, &ta, SPACE_VOICE, json!("y")).await;
    assert_eq!(update(&mut wb, SPACE_VOICE).await["status"], "y");
    let (s, _) = app.call("DELETE", &format!("/channels/{SPACE_VOICE}/voice-status"), None, Some(&tb)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(update(&mut wb, SPACE_VOICE).await["status"], Value::Null);
    let (_, spaces) = app.call("GET", "/spaces", None, Some(&tb)).await;
    assert_eq!(status_in(&spaces, SPACE_VOICE), Value::Null);
}

#[tokio::test]
async fn owner_may_clear_without_being_connected() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (owner, towner) = app.user("owner").await;
    let (a, ta) = app.user("anna").await;
    let (_, tb) = app.user("bert").await;
    let (mut wa, _) = Ws::identify(addr, &ta).await;
    join(&mut wa, &a, SPACE_VOICE).await;
    set(&app, &ta, SPACE_VOICE, json!("Spam")).await;
    update(&mut wa, SPACE_VOICE).await;

    // A plain member who isn't connected can't clear it.
    assert_eq!(set(&app, &tb, SPACE_VOICE, json!("")).await.0, StatusCode::FORBIDDEN);
    let (s, _) = app.call("DELETE", &format!("/channels/{SPACE_VOICE}/voice-status"), None, Some(&tb)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    let (s, _) = app.call("DELETE", &format!("/channels/{SPACE_VOICE}/voice-status"), None, Some(&towner)).await;
    assert_eq!(s, StatusCode::OK);
    let f = update(&mut wa, SPACE_VOICE).await;
    assert_eq!(f["status"], Value::Null);
    assert_eq!(f["user_id"], owner);
}

#[tokio::test]
async fn cleared_when_the_last_person_leaves() {
    let app = TestApp::with_config(lumen_gateway::config::Config {
        bridge_token: Some(BRIDGE_TOKEN.into()),
        bridge_ttl: std::time::Duration::from_secs(30),
        ..test_config()
    })
    .await;
    let addr = app.serve().await;
    let (a, ta) = app.user("anna").await;
    let (b, tb) = app.user("bert").await;
    let (_, tw) = app.user("watcher").await;
    let (mut wa, _) = Ws::identify(addr, &ta).await;
    let (mut wb, _) = Ws::identify(addr, &tb).await;
    let (mut ww, _) = Ws::identify(addr, &tw).await;
    join(&mut wa, &a, SPACE_VOICE).await;
    join(&mut wb, &b, SPACE_VOICE).await;

    // Someone from Discord sits in the channel too; they don't keep the status alive.
    let member = json!({ "id": "bridge:dc:123456789012345678", "name": "Dc", "source": "discord" });
    let (s, _) = app
        .call("POST", "/bridge/voice", Some(json!({ "channel_id": SPACE_VOICE, "members": [member] })), Some(BRIDGE_TOKEN))
        .await;
    assert_eq!(s, StatusCode::NO_CONTENT);

    set(&app, &ta, SPACE_VOICE, json!("Bauen am Spawn")).await;
    update(&mut ww, SPACE_VOICE).await;

    // One of two leaves: the status stays.
    wa.send(json!({ "op": "voice_leave" })).await;
    ww.expect_where("voice_state_remove", |f| f["user_id"] == a).await;
    ww.expect_none("voice_status_update", 200).await;

    // Moving to another channel leaves this one: the last Lumen user is gone, the status too.
    wb.send(json!({ "op": "voice_join", "channel_id": SPACE_VOICE_2, "self_mute": false, "self_deaf": false })).await;
    let f = update(&mut ww, SPACE_VOICE).await;
    assert_eq!(f["status"], Value::Null);
    assert_eq!(f["user_id"], Value::Null);
    let (_, ready) = Ws::identify(addr, &tw).await;
    assert_eq!(status_in(&ready["spaces"], SPACE_VOICE), Value::Null);

    // Rejoining doesn't bring it back.
    join(&mut wa, &a, SPACE_VOICE).await;
    let (_, spaces) = app.call("GET", "/spaces", None, Some(&tw)).await;
    assert_eq!(status_in(&spaces, SPACE_VOICE), Value::Null);
}

#[tokio::test]
async fn cleared_when_the_last_connection_times_out() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a, ta) = app.user("anna").await;
    let (_, tw) = app.user("watcher").await;
    let (mut wa, _) = Ws::identify(addr, &ta).await;
    let (mut ww, _) = Ws::identify(addr, &tw).await;
    join(&mut wa, &a, SPACE_VOICE).await;
    set(&app, &ta, SPACE_VOICE, json!("AFK")).await;
    update(&mut ww, SPACE_VOICE).await;

    // The app closes without leaving: after the grace period the voice state and the status go.
    wa.close().await;
    ww.expect_where("voice_state_remove", |f| f["user_id"] == a).await;
    assert_eq!(update(&mut ww, SPACE_VOICE).await["status"], Value::Null);
}

#[tokio::test]
async fn kept_in_space_updates() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (owner, towner) = app.user("owner").await;
    let (mut wo, _) = Ws::identify(addr, &towner).await;
    join(&mut wo, &owner, SPACE_VOICE).await;
    set(&app, &towner, SPACE_VOICE, json!("Bauen am Spawn")).await;
    update(&mut wo, SPACE_VOICE).await;

    // Renaming the channel broadcasts a full space snapshot; it still carries the status.
    let space = "0190a000-0000-7000-8000-000000000100";
    let (s, body) = app
        .call("PATCH", &format!("/spaces/{space}/channels/{SPACE_VOICE}"), Some(json!({ "name": "Lobby 2" })), Some(&towner))
        .await;
    assert_eq!(s, StatusCode::OK, "{body}");
    assert_eq!(status_in(&json!([body]), SPACE_VOICE), "Bauen am Spawn");
    let f = wo.expect("space_update").await;
    assert_eq!(status_in(&json!([f["space"]]), SPACE_VOICE), "Bauen am Spawn");
}
