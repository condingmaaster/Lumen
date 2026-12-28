mod common;

use axum::http::StatusCode;
use common::{SPACE_TEXT, SPACE_VOICE, TestApp, Ws};
use serde_json::{Value, json};

const START: i64 = 1_900_000_000_000;

/// Posts a message with an event card; returns the message.
async fn post_event(
    app: &TestApp,
    channel_id: &str,
    token: &str,
    event: Value,
) -> (StatusCode, Value) {
    app.call(
        "POST",
        &format!("/channels/{channel_id}/messages"),
        Some(json!({ "content": "", "event": event })),
        Some(token),
    )
    .await
}

#[tokio::test]
async fn create_validates_and_hydrates() {
    let app = TestApp::new().await;
    let (a_id, a) = app.user("planer").await;
    let ev = json!({ "title": "  Bauabend  ", "starts_at": START, "place": " Spawn " });
    let (s, m) = post_event(&app, SPACE_TEXT, &a, ev).await;
    assert_eq!(s, StatusCode::OK, "{m}");
    assert_eq!(
        m["event"],
        json!({ "title": "Bauabend", "starts_at": START, "place": "Spawn", "rsvp_user_ids": [] })
    );

    let (_, list) = app
        .call(
            "GET",
            &format!("/channels/{SPACE_TEXT}/messages"),
            None,
            Some(&a),
        )
        .await;
    assert_eq!(list[0]["event"]["title"], "Bauabend");
    assert_eq!(list[0]["author"]["id"], a_id);

    // Place is optional; title and times are checked.
    let (s, m) = post_event(
        &app,
        SPACE_TEXT,
        &a,
        json!({ "title": "Ohne Ort", "starts_at": START }),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(m["event"]["place"], Value::Null);
    for bad in [
        json!({ "title": "   ", "starts_at": START }),
        json!({ "title": "x".repeat(101), "starts_at": START }),
        json!({ "title": "ok", "starts_at": START, "place": "y".repeat(101) }),
        json!({ "title": "ok", "starts_at": 5 }),
    ] {
        let (s, m) = post_event(&app, SPACE_TEXT, &a, bad).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{m}");
        assert_eq!(m["error"], "invalid_event");
    }
    // Voice channels are not writable, so no events either.
    let (s, _) = post_event(
        &app,
        SPACE_VOICE,
        &a,
        json!({ "title": "x", "starts_at": START }),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn rsvp_toggles_counts_and_broadcasts() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a_id, a) = app.user("host").await;
    let (b_id, b) = app.user("gast").await;
    let (_, m) = post_event(
        &app,
        SPACE_TEXT,
        &a,
        json!({ "title": "Raid", "starts_at": START }),
    )
    .await;
    let mid = m["id"].as_str().unwrap();
    let path = format!("/channels/{SPACE_TEXT}/messages/{mid}/rsvp");
    let (mut wa, _) = Ws::identify(addr, &a).await;

    let (s, _) = app.call("PUT", &path, None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let up = wa.expect("rsvp_update").await;
    assert_eq!(up["rsvp_user_ids"], json!([a_id]));
    assert_eq!(up["message_id"], mid);
    // Saying yes twice changes nothing (and sends nothing).
    let (s, _) = app.call("PUT", &path, None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = app.call("PUT", &path, None, Some(&b)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let up = wa.expect("rsvp_update").await;
    assert_eq!(up["rsvp_user_ids"], json!([a_id, b_id]));

    let (_, list) = app
        .call(
            "GET",
            &format!("/channels/{SPACE_TEXT}/messages"),
            None,
            Some(&b),
        )
        .await;
    assert_eq!(
        list[0]["event"]["rsvp_user_ids"].as_array().unwrap().len(),
        2
    );

    let (s, _) = app.call("DELETE", &path, None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let up = wa.expect("rsvp_update").await;
    assert_eq!(up["rsvp_user_ids"], json!([b_id]));

    // A plain message has no event to say yes to.
    let (_, plain) = app
        .call(
            "POST",
            &format!("/channels/{SPACE_TEXT}/messages"),
            Some(json!({ "content": "hi" })),
            Some(&a),
        )
        .await;
    let (s, e) = app
        .call(
            "PUT",
            &format!(
                "/channels/{SPACE_TEXT}/messages/{}/rsvp",
                plain["id"].as_str().unwrap()
            ),
            None,
            Some(&a),
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "{e}");
}

#[tokio::test]
async fn non_members_cannot_create_or_rsvp() {
    let app = TestApp::new().await;
    let (_, a) = app.user("owner").await;
    let (b_id, _b) = app.user("freund").await;
    let (_, outsider) = app.user("fremd").await;
    let (s, dm) = app
        .call(
            "POST",
            "/dms",
            Some(json!({ "user_ids": [b_id] })),
            Some(&a),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{dm}");
    let dm = dm["id"].as_str().unwrap();

    let (s, m) = post_event(
        &app,
        dm,
        &a,
        json!({ "title": "Privat", "starts_at": START }),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{m}");
    let (s, _) = post_event(
        &app,
        dm,
        &outsider,
        json!({ "title": "Rein", "starts_at": START }),
    )
    .await;
    assert!(
        s == StatusCode::FORBIDDEN || s == StatusCode::NOT_FOUND,
        "{s}"
    );
    let path = format!("/channels/{dm}/messages/{}/rsvp", m["id"].as_str().unwrap());
    let (s, _) = app.call("PUT", &path, None, Some(&outsider)).await;
    assert!(
        s == StatusCode::FORBIDDEN || s == StatusCode::NOT_FOUND,
        "{s}"
    );
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM event_rsvps")
        .fetch_one(&app.state.db)
        .await
        .unwrap();
    assert_eq!(n, 0);
}

#[tokio::test]
async fn deleting_the_message_deletes_event_and_rsvps() {
    let app = TestApp::new().await;
    let (_, a) = app.user("weg").await;
    let (_, m) = post_event(
        &app,
        SPACE_TEXT,
        &a,
        json!({ "title": "Kurz", "starts_at": START }),
    )
    .await;
    let mid = m["id"].as_str().unwrap();
    let (s, _) = app
        .call(
            "PUT",
            &format!("/channels/{SPACE_TEXT}/messages/{mid}/rsvp"),
            None,
            Some(&a),
        )
        .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = app
        .call(
            "DELETE",
            &format!("/channels/{SPACE_TEXT}/messages/{mid}"),
            None,
            Some(&a),
        )
        .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    for table in ["events", "event_rsvps"] {
        let n: i64 =
            sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT COUNT(*) FROM {table}")))
                .fetch_one(&app.state.db)
                .await
                .unwrap();
        assert_eq!(n, 0, "{table}");
    }
}

#[tokio::test]
async fn websocket_send_carries_the_event() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, a) = app.user("socketer").await;
    let (mut w, _) = Ws::identify(addr, &a).await;
    w.send(
        json!({ "op": "send_message", "channel_id": SPACE_TEXT, "nonce": "n1", "content": "",
        "event": { "title": "Per Socket", "starts_at": START } }),
    )
    .await;
    let f = w
        .expect_where("message_create", |f| f["message"]["nonce"] == "n1")
        .await;
    assert_eq!(f["message"]["event"]["title"], "Per Socket");
}
