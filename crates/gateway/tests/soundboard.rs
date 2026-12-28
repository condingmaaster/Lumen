mod common;

use axum::http::StatusCode;
use common::{SPACE_VOICE, TestApp, Ws};
use serde_json::{Value, json};

const SPACE: &str = "0190a000-0000-7000-8000-000000000100";

/// A tiny but valid-looking WAV header (the server only checks magic bytes and size).
fn wav() -> Vec<u8> {
    let mut b = b"RIFF\x24\x00\x00\x00WAVEfmt ".to_vec();
    b.extend_from_slice(&[0u8; 32]);
    b
}

async fn upload(app: &TestApp, token: &str, query: &str, body: Vec<u8>) -> (StatusCode, Value) {
    let auth = format!("Bearer {token}");
    let (s, _, bytes) = app
        .raw("POST", &format!("/spaces/{SPACE}/sounds?{query}"), &[("authorization", &auth), ("content-type", "audio/wav")], body)
        .await;
    (s, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn owner_manages_sounds_and_validates_uploads() {
    let app = TestApp::new().await;
    let (_, owner) = app.user("owner").await;
    let (_, other) = app.user("other").await;
    let addr = app.serve().await;
    let (mut ws, _) = Ws::identify(addr, &other).await;

    let (s, _) = upload(&app, &other, "name=Ding&duration_ms=1000", wav()).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = upload(&app, &owner, "name=Ding&duration_ms=1000", b"not audio at all".to_vec()).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = upload(&app, &owner, "name=Ding&duration_ms=5300", wav()).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = upload(&app, &owner, "name=&duration_ms=1000", wav()).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let mut big = wav();
    big.resize(512 * 1024 + 1, 0);
    let (s, _) = upload(&app, &owner, "name=Ding&duration_ms=1000", big).await;
    assert_eq!(s, StatusCode::PAYLOAD_TOO_LARGE);

    let (s, list) = upload(&app, &owner, "name=%20Ding%20&emoji=%F0%9F%94%94&volume=80&duration_ms=1000", wav()).await;
    assert_eq!(s, StatusCode::CREATED, "{list}");
    let sound = &list[0];
    assert_eq!((sound["name"].as_str(), sound["emoji"].as_str(), sound["volume"].as_u64()), (Some("Ding"), Some("🔔"), Some(80)));
    let id = sound["id"].as_str().unwrap().to_owned();
    let f = ws.expect("soundboard_update").await;
    assert_eq!(f["sounds"][0]["id"], id.as_str());

    let (s, _, bytes) = app.raw("GET", sound["url"].as_str().unwrap(), &[], vec![]).await;
    assert_eq!((s, bytes), (StatusCode::OK, wav()));

    let path = format!("/spaces/{SPACE}/sounds/{id}");
    let (s, _) = app.call("PATCH", &path, Some(json!({ "name": "x" })), Some(&other)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, list) = app.call("PATCH", &path, Some(json!({ "name": "Gong", "emoji": null, "volume": 40 })), Some(&owner)).await;
    assert_eq!(s, StatusCode::OK, "{list}");
    assert_eq!((list[0]["name"].as_str(), list[0]["emoji"].is_null(), list[0]["volume"].as_u64()), (Some("Gong"), true, Some(40)));
    let (s, _) = app.call("PATCH", &path, Some(json!({ "volume": 101 })), Some(&owner)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // Join sound: a custom sound or a built-in, nothing else; deleting the sound clears it.
    let (s, _) = app.call("PUT", "/me/join-sound", Some(json!({ "join_sound": "nope" })), Some(&other)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app.call("PUT", "/me/join-sound", Some(json!({ "join_sound": id })), Some(&other)).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = app.call("PUT", "/me/join-sound", Some(json!({ "join_sound": "default:ding" })), Some(&owner)).await;
    assert_eq!(s, StatusCode::OK);
    let (s, list) = app.call("DELETE", &path, None, Some(&owner)).await;
    assert_eq!((s, list), (StatusCode::OK, json!([])));
    let (_, me) = app.call("GET", "/me/join-sound", None, Some(&other)).await;
    assert_eq!(me["join_sound"], Value::Null);
    let (_, me) = app.call("GET", "/me/join-sound", None, Some(&owner)).await;
    assert_eq!(me["join_sound"], "default:ding");
    let (s, _) = app.call("DELETE", &path, None, Some(&owner)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    ws.close().await;
}

#[tokio::test]
async fn sounds_play_for_the_voice_channel_only_and_are_rate_limited() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a_id, a) = app.user("speaker").await;
    let (b_id, b) = app.user("listener").await;
    let (_, c) = app.user("outsider").await;
    let (mut wa, _) = Ws::identify(addr, &a).await;
    let (mut wb, _) = Ws::identify(addr, &b).await;
    let (mut wc, _) = Ws::identify(addr, &c).await;

    // Not in the channel yet.
    wa.send(json!({ "op": "soundboard_play", "channel_id": SPACE_VOICE, "sound_id": "default:ding" })).await;
    assert_eq!(wa.expect("error").await["code"], "invalid_request");

    let (s, _) = app.call("PUT", "/me/join-sound", Some(json!({ "join_sound": "default:tada" })), Some(&a)).await;
    assert_eq!(s, StatusCode::OK);
    wb.send(json!({ "op": "voice_join", "channel_id": SPACE_VOICE })).await;
    wa.send(json!({ "op": "voice_join", "channel_id": SPACE_VOICE })).await;
    // The listener hears the speaker's join sound; the speaker does not hear their own.
    let f = wb.expect("soundboard_play").await;
    assert_eq!((f["sound_id"].as_str(), f["user_id"].as_str()), (Some("default:tada"), Some(a_id.as_str())));
    wa.expect_none("soundboard_play", 200).await;

    wa.send(json!({ "op": "soundboard_play", "channel_id": SPACE_VOICE, "sound_id": "default:ding" })).await;
    let f = wb.expect("soundboard_play").await;
    assert_eq!((f["sound_id"].as_str(), f["channel_id"].as_str()), (Some("default:ding"), Some(SPACE_VOICE)));
    assert_eq!(wa.expect("soundboard_play").await["user_id"], a_id.as_str());
    wc.expect_none("soundboard_play", 200).await;

    // A second play inside 1.5 s is dropped.
    wa.send(json!({ "op": "soundboard_play", "channel_id": SPACE_VOICE, "sound_id": "default:ding" })).await;
    wb.expect_none("soundboard_play", 300).await;
    let _ = b_id;
}

#[tokio::test]
async fn join_sounds_are_rate_limited_but_the_join_still_works() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, a) = app.user("hopper").await;
    let (_, b) = app.user("listener").await;
    let (mut wa, _) = Ws::identify(addr, &a).await;
    let (mut wb, _) = Ws::identify(addr, &b).await;
    let (s, _) = app.call("PUT", "/me/join-sound", Some(json!({ "join_sound": "default:tada" })), Some(&a)).await;
    assert_eq!(s, StatusCode::OK);
    wb.send(json!({ "op": "voice_join", "channel_id": SPACE_VOICE })).await;

    wa.send(json!({ "op": "voice_join", "channel_id": SPACE_VOICE })).await;
    wb.expect("soundboard_play").await;
    // Leaving and rejoining right away: no second sound, but the join goes through.
    wa.send(json!({ "op": "voice_leave" })).await;
    wa.send(json!({ "op": "voice_join", "channel_id": SPACE_VOICE })).await;
    wb.expect_none("soundboard_play", 300).await;
    wa.expect_none("error", 200).await;
}

#[tokio::test]
async fn soundboard_is_capped_and_a_rejected_file_does_not_stay_on_disk() {
    let app = TestApp::new().await;
    let (_, owner) = app.user("owner").await;
    for i in 0..48 {
        let (s, _) = upload(&app, &owner, &format!("name=s{i}&duration_ms=1000"), wav()).await;
        assert_eq!(s, StatusCode::CREATED, "sound {i}");
    }
    let (s, err) = upload(&app, &owner, "name=zu-viel&duration_ms=1000", wav()).await;
    assert_eq!((s, err["error"].as_str()), (StatusCode::BAD_REQUEST, Some("too_many_sounds")));
    let files = std::fs::read_dir(app.state.config.media_dir.join("sounds")).unwrap().count();
    assert_eq!(files, 48);
}
