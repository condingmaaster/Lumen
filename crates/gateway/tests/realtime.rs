mod common;

use std::net::SocketAddr;

use common::{SPACE_TEXT, SPACE_VOICE, SPACE_VOICE_2, TestApp, Ws};
use futures_util::{SinkExt, StreamExt};
use lumen_protocol::{ClientFrame, ErrorCode, PROTOCOL_VERSION, ServerFrame};
use serde_json::json;
use tokio_tungstenite::tungstenite::Message;

async fn hello(addr: SocketAddr, token: &str) -> ServerFrame {
    let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/ws")).await.unwrap();
    let frame = ClientFrame::Hello { protocol: PROTOCOL_VERSION, token: token.into(), since: None };
    ws.send(Message::text(serde_json::to_string(&frame).unwrap())).await.unwrap();
    loop {
        match ws.next().await.expect("connection closed without a reply").unwrap() {
            Message::Text(t) => return serde_json::from_str(&t).unwrap(),
            _ => continue,
        }
    }
}

#[tokio::test]
async fn hello_rejects_bad_token_and_accepts_valid_one() {
    let app = TestApp::new().await;
    let addr = app.serve().await;

    match hello(addr, "garbage").await {
        ServerFrame::Error { code, .. } => assert_eq!(code, ErrorCode::Unauthorized),
        other => panic!("expected error, got {other:?}"),
    }

    let login = app.verified_user("ws@b.de", "wsuser").await;
    match hello(addr, login["access_token"].as_str().unwrap()).await {
        ServerFrame::Ready(ready) => {
            assert_eq!(ready.protocol, PROTOCOL_VERSION);
            assert_eq!(ready.user.user.username, "wsuser");
            assert_eq!(ready.spaces.len(), 1);
            assert_eq!(ready.spaces[0].name, "CousinSMP");
        }
        other => panic!("expected ready, got {other:?}"),
    }
}

#[tokio::test]
async fn messages_carry_author_and_nonce_only_for_sender() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a_id, a) = app.user("TheAuthor").await;
    let (_, b) = app.user("Reader").await;

    let (mut wa, _) = Ws::identify(addr, &a).await;
    let (mut wa2, _) = Ws::identify(addr, &a).await; // second socket of the same user
    let (mut wb, _) = Ws::identify(addr, &b).await;

    wa.send(json!({ "op": "send_message", "channel_id": SPACE_TEXT, "nonce": "n1", "content": "hi" })).await;
    let mine = wa.expect("message_create").await;
    assert_eq!(mine["message"]["author"]["username"], "TheAuthor");
    assert_eq!(mine["message"]["author"]["id"], a_id.as_str());
    assert_eq!(mine["message"]["content"], "hi");
    assert_eq!(mine["message"]["nonce"], "n1");
    assert_eq!(mine["message"]["reactions"], json!([]));
    assert!(mine["message"]["created_at"].is_i64());
    let other_socket = wa2.expect("message_create").await;
    assert_eq!(other_socket["message"]["nonce"], "n1");
    let theirs = wb.expect("message_create").await;
    assert_eq!(theirs["message"]["nonce"], serde_json::Value::Null);
    assert_eq!(theirs["message"]["id"], mine["message"]["id"]);

    // Typing goes to others with user_id, not back to the typer.
    wb.send(json!({ "op": "typing", "channel_id": SPACE_TEXT })).await;
    let t = wa.expect("typing").await;
    assert_eq!(t["channel_id"], SPACE_TEXT);
    assert!(t["user_id"].is_string());
    wb.expect_none("typing", 200).await;

    // Validation errors.
    wa.send(json!({ "op": "send_message", "channel_id": SPACE_TEXT, "nonce": "n2", "content": "x".repeat(4001) })).await;
    let e = wa.expect("error").await;
    assert_eq!(e["code"], "message_too_long");
    wa.send(json!({ "op": "send_message", "channel_id": SPACE_VOICE, "nonce": "n3", "content": "hi" })).await;
    assert_eq!(wa.expect("error").await["code"], "invalid_request");
    wa.send(json!({ "op": "send_message", "channel_id": "0190a000-0000-7000-8000-999999999999", "nonce": "n", "content": "hi" }))
        .await;
    assert_eq!(wa.expect("error").await["code"], "not_found");
    wa.send(json!({ "op": "send_message", "channel_id": SPACE_TEXT, "nonce": "n4", "content": "re", "reply_to": "nope" }))
        .await;
    assert_eq!(wa.expect("error").await["code"], "invalid_request");
}

#[tokio::test]
async fn frames_before_hello_are_rejected() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let mut ws = Ws::connect(addr).await;
    ws.send(json!({ "op": "ping" })).await;
    assert_eq!(ws.recv().await["op"], "pong");
    ws.send(json!({ "op": "typing", "channel_id": SPACE_TEXT })).await;
    assert_eq!(ws.recv().await["code"], "not_identified");
}

#[tokio::test]
async fn presence_follows_sockets_and_invisible_looks_offline() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, a) = app.user("watcher").await;
    let (b_id, b) = app.user("walker").await;

    let (mut wa, _) = Ws::identify(addr, &a).await;
    let (mut wb, ready) = Ws::identify(addr, &b).await;
    assert!(ready["presences"].as_array().unwrap().iter().any(|p| p["status"] == "online"));
    let p = wa.expect_where("presence_update", |f| f["presence"]["user_id"] == b_id.as_str()).await;
    assert_eq!(p["presence"], json!({ "user_id": b_id, "status": "online", "custom_status": null }));

    wb.send(json!({ "op": "set_presence", "status": "dnd", "custom_status": "Bauen" })).await;
    let p = wa.expect("presence_update").await;
    assert_eq!((p["presence"]["status"].as_str(), p["presence"]["custom_status"].as_str()), (Some("dnd"), Some("Bauen")));

    wb.send(json!({ "op": "set_presence", "status": "invisible" })).await;
    let p = wa.expect("presence_update").await;
    assert_eq!(p["presence"]["status"], "offline");
    assert_eq!(p["presence"]["custom_status"], serde_json::Value::Null);

    wb.send(json!({ "op": "set_presence", "status": "online" })).await;
    assert_eq!(wa.expect("presence_update").await["presence"]["status"], "online");
    wb.close().await;
    let p = wa.expect("presence_update").await;
    assert_eq!((p["presence"]["user_id"].as_str(), p["presence"]["status"].as_str()), (Some(b_id.as_str()), Some("offline")));
}

#[tokio::test]
async fn voice_states_move_and_expire_after_grace() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, a) = app.user("listener").await;
    let (b_id, b) = app.user("speaker").await;
    let (mut wa, _) = Ws::identify(addr, &a).await;
    let (mut wb, _) = Ws::identify(addr, &b).await;

    wb.send(json!({ "op": "voice_join", "channel_id": SPACE_VOICE, "self_mute": true, "self_deaf": false })).await;
    let s = wa.expect("voice_state_update").await;
    assert_eq!(s["state"]["user_id"], b_id.as_str());
    assert_eq!(s["state"]["channel_id"], SPACE_VOICE);
    assert_eq!(s["state"]["self_mute"], true);

    // Joining a text channel is refused.
    wb.send(json!({ "op": "voice_join", "channel_id": SPACE_TEXT, "self_mute": false, "self_deaf": false })).await;
    assert_eq!(wb.expect("error").await["code"], "invalid_request");

    wb.send(json!({ "op": "voice_update", "video": true })).await;
    let s = wa.expect("voice_state_update").await;
    assert_eq!((s["state"]["video"].as_bool(), s["state"]["self_mute"].as_bool()), (Some(true), Some(true)));

    // One channel at a time: joining another leaves the first.
    wb.send(json!({ "op": "voice_join", "channel_id": SPACE_VOICE_2, "self_mute": false, "self_deaf": false })).await;
    let r = wa.expect("voice_state_remove").await;
    assert_eq!((r["user_id"].as_str(), r["channel_id"].as_str()), (Some(b_id.as_str()), Some(SPACE_VOICE)));
    assert_eq!(wa.expect("voice_state_update").await["state"]["channel_id"], SPACE_VOICE_2);

    // A newcomer sees the voice state in READY.
    let (_, ready) = Ws::identify(addr, &a).await;
    assert_eq!(ready["voice_states"].as_array().unwrap().len(), 1);

    // Reconnecting and re-announcing within the grace period keeps the state...
    wb.close().await;
    let (mut wb2, _) = Ws::identify(addr, &b).await;
    wb2.send(json!({ "op": "voice_join", "channel_id": SPACE_VOICE_2, "self_mute": false, "self_deaf": false })).await;
    wa.expect_none("voice_state_remove", 500).await;
    // ...closing for longer than the grace period (300 ms in tests) removes it.
    wb2.close().await;
    let r = wa.expect("voice_state_remove").await;
    assert_eq!(r["channel_id"], SPACE_VOICE_2);

    // A reconnect that does NOT rejoin (e.g. a restarted app) doesn't keep a ghost voice state.
    let (mut wb3, _) = Ws::identify(addr, &b).await;
    wb3.send(json!({ "op": "voice_join", "channel_id": SPACE_VOICE, "self_mute": false, "self_deaf": false })).await;
    wa.expect("voice_state_update").await;
    wb3.close().await;
    let (_wb4, _) = Ws::identify(addr, &b).await;
    let r = wa.expect("voice_state_remove").await;
    assert_eq!(r["channel_id"], SPACE_VOICE);
}

#[tokio::test]
async fn dm_call_ring_decline_and_end() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a_id, a) = app.user("caller").await;
    let (b_id, b) = app.user("callee").await;
    let (_, c) = app.user("outsider").await;
    let (s, dm) = app.call("POST", "/dms", Some(json!({ "user_ids": [b_id] })), Some(&a)).await;
    assert_eq!(s, 200, "{dm}");
    let dm_id = dm["id"].as_str().unwrap().to_owned();

    let (mut wa, _) = Ws::identify(addr, &a).await;
    let (mut wb, _) = Ws::identify(addr, &b).await;
    let (mut wc, _) = Ws::identify(addr, &c).await;

    // Outsiders cannot join or ring.
    wc.send(json!({ "op": "voice_join", "channel_id": dm_id, "self_mute": false, "self_deaf": false })).await;
    assert_eq!(wc.expect("error").await["code"], "not_found");

    wa.send(json!({ "op": "voice_join", "channel_id": dm_id, "self_mute": false, "self_deaf": false })).await;
    let st = wb.expect("voice_state_update").await;
    assert_eq!(st["state"]["channel_id"], dm_id.as_str());
    wa.send(json!({ "op": "call_ring", "channel_id": dm_id })).await;
    let call = wb.expect_where("call_update", |f| f["call"]["ringing"] != json!([])).await;
    assert_eq!(call["call"]["ringing"], json!([b_id]));
    assert_eq!(call["call"]["started_by"], a_id.as_str());
    wc.expect_none("call_update", 100).await;

    // Decline stops ringing; the caller is still in voice, so the call stays.
    wb.send(json!({ "op": "call_decline", "channel_id": dm_id })).await;
    // a saw: call created (nobody ringing), ringing b, decline.
    assert_eq!(wa.expect("call_update").await["call"]["ringing"], json!([]));
    assert_eq!(wa.expect("call_update").await["call"]["ringing"], json!([b_id]));
    assert_eq!(wa.expect("call_update").await["call"]["ringing"], json!([]));
    assert_eq!(wb.expect("call_update").await["call"]["ringing"], json!([]));

    // Ring again, then let it time out (300 ms in tests).
    wa.send(json!({ "op": "call_ring", "channel_id": dm_id })).await;
    let f = wb.expect("call_update").await;
    assert_eq!(f["call"]["ringing"], json!([b_id]));
    let f = wb.expect("call_update").await;
    assert_eq!(f["call"]["ringing"], json!([]));

    // Callee joins = answers; caller leaves; callee leaves -> call ends.
    wb.send(json!({ "op": "voice_join", "channel_id": dm_id, "self_mute": false, "self_deaf": false })).await;
    wa.expect("voice_state_update").await;
    wa.send(json!({ "op": "voice_leave" })).await;
    wb.expect("voice_state_remove").await;
    wb.expect_none("call_end", 100).await;
    wb.send(json!({ "op": "voice_leave" })).await;
    let end = wa.expect("call_end").await;
    assert_eq!(end["channel_id"], dm_id.as_str());
}

#[tokio::test]
async fn revoked_sessions_lose_their_socket() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let first = app.verified_user("rev@test.de", "revoker").await;
    let (_, second) = app
        .post("/auth/login", json!({ "email": "rev@test.de", "password": common::PASSWORD }))
        .await;
    let (mut old, _) = Ws::identify(addr, first["access_token"].as_str().unwrap()).await;
    let token = second["access_token"].as_str().unwrap();
    let (s, _) = app.call("DELETE", "/me/sessions", None, Some(token)).await;
    assert_eq!(s, 204);
    // The old socket is closed...
    let closed = tokio::time::timeout(std::time::Duration::from_secs(3), async {
        loop {
            match old.ws.next().await {
                None | Some(Err(_)) | Some(Ok(Message::Close(_))) => return,
                Some(Ok(_)) => continue,
            }
        }
    })
    .await;
    assert!(closed.is_ok(), "revoked socket stays open");
    // ...and its still-valid access token cannot open a new one.
    match hello(addr, first["access_token"].as_str().unwrap()).await {
        ServerFrame::Error { code, .. } => assert_eq!(code, ErrorCode::Unauthorized),
        other => panic!("expected error, got {other:?}"),
    }
}

#[tokio::test]
async fn newly_verified_users_are_announced_and_listed() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, a) = app.user("oldmember").await;
    let (mut wa, ready) = Ws::identify(addr, &a).await;
    assert_eq!(ready["spaces"][0]["members"].as_array().unwrap().len(), 1);
    let (b_id, _) = app.user("newmember").await;
    let up = wa.expect("user_update").await;
    assert_eq!((up["user"]["id"].as_str(), up["user"]["username"].as_str()), (Some(b_id.as_str()), Some("newmember")));
}

#[tokio::test]
async fn delete_all_my_messages() {
    let app = TestApp::new().await;
    let (alpha_id, a) = app.user("alpha").await;
    let (_, b) = app.user("beta").await;
    let path = format!("/channels/{SPACE_TEXT}/messages");
    for text in ["eins", "zwei"] {
        app.call("POST", &path, Some(json!({ "content": text })), Some(&a)).await;
    }
    app.call("POST", &path, Some(json!({ "content": "von beta" })), Some(&b)).await;
    let addr = app.serve().await;
    let (mut ws, _) = Ws::identify(addr, &b).await;

    let (s, _) = app.call("DELETE", "/me/messages", None, Some(&a)).await;
    assert_eq!(s, axum::http::StatusCode::NO_CONTENT);
    let f = ws.expect("messages_purged").await;
    assert_eq!(f["user_id"], alpha_id.as_str());
    let (_, list) = app.call("GET", &path, None, Some(&b)).await;
    let texts: Vec<&str> = list.as_array().unwrap().iter().map(|m| m["content"].as_str().unwrap()).collect();
    assert_eq!(texts, vec!["von beta"]);

    // A device that was offline learns it on connect.
    let (_, ready) = Ws::identify(addr, &b).await;
    assert_eq!(ready["author_purges"][0]["user_id"], alpha_id.as_str());
    assert!(ready["author_purges"][0]["purged_at"].as_i64().unwrap() >= f["purged_at"].as_i64().unwrap());
    let (s, _) = app.call("DELETE", "/me/messages", None, None).await;
    assert_eq!(s, axum::http::StatusCode::UNAUTHORIZED);
}
