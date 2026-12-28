mod common;

use axum::http::StatusCode;
use common::{SPACE_TEXT, TestApp, Ws};
use serde_json::{Value, json};

/// Creates a DM (1 other id) or group DM between `owner` and `others`; returns its id.
async fn dm(app: &TestApp, owner: &str, others: &[&str]) -> String {
    let (s, dm) = app.call("POST", "/dms", Some(json!({ "user_ids": others })), Some(owner)).await;
    assert_eq!(s, StatusCode::OK, "{dm}");
    dm["id"].as_str().unwrap().to_owned()
}

/// Sends a message over the socket and returns its id once the gateway confirmed it.
async fn say(ws: &mut Ws, channel_id: &str, text: &str) -> String {
    ws.send(json!({ "op": "send_message", "channel_id": channel_id, "nonce": text, "content": text })).await;
    let f = ws.expect_where("message_create", |f| f["message"]["nonce"] == text).await;
    f["message"]["id"].as_str().unwrap().to_owned()
}

async fn mark(ws: &mut Ws, op: &str, channel_id: &str, message_id: &str) {
    ws.send(json!({ "op": op, "channel_id": channel_id, "message_id": message_id })).await;
}

/// Frames of one socket are handled in order: once the pong is back, everything before it is done.
async fn settle(ws: &mut Ws) {
    ws.send(json!({ "op": "ping" })).await;
    ws.expect("pong").await;
}

/// (delivered_id, read_id) as stored.
async fn stored(app: &TestApp, channel_id: &str, user_id: &str) -> Option<(Option<String>, Option<String>)> {
    sqlx::query_as("SELECT delivered_id, read_id FROM read_markers WHERE channel_id = ? AND user_id = ?")
        .bind(channel_id)
        .bind(user_id)
        .fetch_optional(&app.state.db)
        .await
        .unwrap()
}

fn some(id: &str) -> Option<String> {
    Some(id.to_owned())
}

#[tokio::test]
async fn markers_only_move_forward() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, a) = app.user("sender").await;
    let (b_id, b) = app.user("reader").await;
    let dm = dm(&app, &a, &[&b_id]).await;
    let (mut wa, _) = Ws::identify(addr, &a).await;
    let (mut wb, _) = Ws::identify(addr, &b).await;
    let m1 = say(&mut wa, &dm, "eins").await;
    let m2 = say(&mut wa, &dm, "zwei").await;
    let m3 = say(&mut wa, &dm, "drei").await;

    mark(&mut wb, "mark_delivered", &dm, &m2).await;
    settle(&mut wb).await;
    assert_eq!(stored(&app, &dm, &b_id).await, Some((some(&m2), None)));

    // Older marks change nothing, neither delivered nor read.
    mark(&mut wb, "mark_delivered", &dm, &m1).await;
    settle(&mut wb).await;
    assert_eq!(stored(&app, &dm, &b_id).await, Some((some(&m2), None)));

    // Reading also counts as delivered, but only forward.
    mark(&mut wb, "mark_read", &dm, &m1).await;
    settle(&mut wb).await;
    assert_eq!(stored(&app, &dm, &b_id).await, Some((some(&m2), some(&m1))));
    mark(&mut wb, "mark_read", &dm, &m3).await;
    mark(&mut wb, "mark_read", &dm, &m2).await;
    mark(&mut wb, "mark_delivered", &dm, &m1).await;
    settle(&mut wb).await;
    assert_eq!(stored(&app, &dm, &b_id).await, Some((some(&m3), some(&m3))));

    // An id that is not a message of this channel can't push the marker ahead (it is ignored).
    mark(&mut wb, "mark_read", &dm, "ffffffff-ffff-7fff-bfff-ffffffffffff").await;
    settle(&mut wb).await;
    assert_eq!(stored(&app, &dm, &b_id).await, Some((some(&m3), some(&m3))));

    // A reconnecting client gets the other side's marker in READY.
    let (_, ready) = Ws::identify(addr, &a).await;
    let states = ready["read_states"].as_array().unwrap();
    assert_eq!(states.len(), 1, "{states:?}");
    assert_eq!(states[0]["user_id"], b_id.as_str());
    assert_eq!(states[0]["read_id"], m3.as_str());
    assert!(states[0]["read_at"].is_i64());
}

#[tokio::test]
async fn only_members_can_mark() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a_id, a) = app.user("insider").await;
    let (b_id, b) = app.user("partner").await;
    let (_, c) = app.user("outsider").await;
    let ab = dm(&app, &a, &[&b_id]).await;
    let ac = dm(&app, &c, &[&a_id]).await;
    let (mut wa, _) = Ws::identify(addr, &a).await;
    let (mut wc, _) = Ws::identify(addr, &c).await;
    let m = say(&mut wa, &ab, "privat").await;
    let other = say(&mut wa, &ac, "woanders").await;

    // Not a member: the DM looks like it doesn't exist, nothing is stored.
    mark(&mut wc, "mark_read", &ab, &m).await;
    assert_eq!(wc.expect("error").await["code"], "not_found");
    mark(&mut wc, "mark_delivered", &ab, &m).await;
    assert_eq!(wc.expect("error").await["code"], "not_found");
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM read_markers").fetch_one(&app.state.db).await.unwrap();
    assert_eq!(rows, 0);

    // Space channels have no receipts.
    let s = say(&mut wa, SPACE_TEXT, "hallo alle").await;
    mark(&mut wa, "mark_read", SPACE_TEXT, &s).await;
    assert_eq!(wa.expect("error").await["code"], "invalid_request");

    // A message of another DM doesn't count in this one.
    let (mut wb, _) = Ws::identify(addr, &b).await;
    mark(&mut wb, "mark_read", &ab, &other).await;
    settle(&mut wb).await;
    assert_eq!(stored(&app, &ab, &b_id).await, None);
}

#[tokio::test]
async fn read_receipts_are_reciprocal() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a_id, a) = app.user("open").await;
    let (b_id, b) = app.user("private").await;
    let dm = dm(&app, &a, &[&b_id]).await;
    let (mut wa, _) = Ws::identify(addr, &a).await;
    let (mut wb, _) = Ws::identify(addr, &b).await;
    let m1 = say(&mut wa, &dm, "eins").await;

    // B reads while receipts are on, then turns them off: the read is forgotten and A sees
    // the message as delivered again.
    mark(&mut wb, "mark_read", &dm, &m1).await;
    let f = wa.expect("read_state").await;
    assert_eq!((f["user_id"].as_str(), f["read_id"].as_str()), (Some(b_id.as_str()), Some(m1.as_str())));
    let (s, me) = app.call("PATCH", "/me", Some(json!({ "read_receipts": false })), Some(&b)).await;
    assert_eq!(s, StatusCode::OK, "{me}");
    assert_eq!(me["read_receipts"], false);
    let f = wa.expect("read_state").await;
    assert_eq!((f["delivered_id"].as_str(), f["read_id"].clone()), (Some(m1.as_str()), Value::Null));
    assert_eq!(stored(&app, &dm, &b_id).await, Some((some(&m1), None)));

    // While off, B's reads are not stored, but delivered still reaches A.
    let m2 = say(&mut wa, &dm, "zwei").await;
    mark(&mut wb, "mark_read", &dm, &m2).await;
    let f = wa.expect("read_state").await;
    assert_eq!((f["delivered_id"].as_str(), f["read_id"].clone()), (Some(m2.as_str()), Value::Null));
    assert_eq!(stored(&app, &dm, &b_id).await, Some((some(&m2), None)));

    // And B doesn't see A's reads either, although A shares them (stored, but blanked for B).
    let mb = say(&mut wb, &dm, "antwort").await;
    mark(&mut wa, "mark_read", &dm, &mb).await;
    let f = wb.expect_where("read_state", |f| f["user_id"] == a_id.as_str()).await;
    assert_eq!((f["delivered_id"].as_str(), f["read_id"].clone()), (Some(mb.as_str()), Value::Null));
    assert_eq!(stored(&app, &dm, &a_id).await, Some((some(&mb), some(&mb))));
    let (_, ready) = Ws::identify(addr, &b).await;
    assert_eq!(ready["user"]["read_receipts"], false);
    let state = &ready["read_states"][0];
    assert_eq!((state["delivered_id"].as_str(), state["read_id"].clone()), (Some(mb.as_str()), Value::Null));

    // Turning it back on shows B the others' reads right away.
    let (_, me) = app.call("PATCH", "/me", Some(json!({ "read_receipts": true })), Some(&b)).await;
    assert_eq!(me["read_receipts"], true);
    let f = wb.expect_where("read_state", |f| f["user_id"] == a_id.as_str()).await;
    assert_eq!(f["read_id"], mb.as_str());
}

#[tokio::test]
async fn read_state_goes_to_the_other_members_only_and_is_coalesced() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, a) = app.user("author").await;
    let (b_id, b) = app.user("viewer").await;
    let (c_id, c) = app.user("third").await;
    let (_, d) = app.user("stranger").await;
    let group = dm(&app, &a, &[&b_id, &c_id]).await;
    let (mut wa, _) = Ws::identify(addr, &a).await;
    let (mut wb, _) = Ws::identify(addr, &b).await;
    let (mut wc, _) = Ws::identify(addr, &c).await;
    let (mut wd, _) = Ws::identify(addr, &d).await;
    let m1 = say(&mut wa, &group, "eins").await;
    let m2 = say(&mut wa, &group, "zwei").await;
    let m3 = say(&mut wa, &group, "drei").await;

    // The first mark goes out at once, to the other members only.
    mark(&mut wb, "mark_delivered", &group, &m1).await;
    for ws in [&mut wa, &mut wc] {
        let f = ws.expect("read_state").await;
        assert_eq!((f["channel_id"].as_str(), f["user_id"].as_str()), (Some(group.as_str()), Some(b_id.as_str())));
        assert_eq!((f["delivered_id"].as_str(), f["read_id"].clone()), (Some(m1.as_str()), Value::Null));
    }

    // Marks within the interval collapse into one trailing frame with the newest state.
    mark(&mut wb, "mark_delivered", &group, &m2).await;
    mark(&mut wb, "mark_read", &group, &m2).await;
    mark(&mut wb, "mark_read", &group, &m3).await;
    let f = wa.expect("read_state").await;
    assert_eq!((f["delivered_id"].as_str(), f["read_id"].as_str()), (Some(m3.as_str()), Some(m3.as_str())));
    wa.expect_none("read_state", 600).await;
    assert_eq!(wc.expect("read_state").await["read_id"], m3.as_str());

    wb.expect_none("read_state", 100).await;
    wd.expect_none("read_state", 100).await;

    // Someone who left the group loses their marker with the membership.
    let (s, _) = app.call("DELETE", &format!("/dms/{group}/recipients/{b_id}"), None, Some(&b)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    assert_eq!(stored(&app, &group, &b_id).await, None);
}
