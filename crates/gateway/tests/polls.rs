mod common;

use axum::http::StatusCode;
use common::{SPACE_TEXT, SPACE_VOICE, TestApp, Ws};
use serde_json::{Value, json};

/// Posts a message with a poll; returns the response.
async fn post_poll(app: &TestApp, channel_id: &str, token: &str, poll: Value) -> (StatusCode, Value) {
    app.call(
        "POST",
        &format!("/channels/{channel_id}/messages"),
        Some(json!({ "content": "", "poll": poll })),
        Some(token),
    )
    .await
}

fn votes_path(channel_id: &str, mid: &str, option: i64) -> String {
    format!("/channels/{channel_id}/messages/{mid}/poll/votes/{option}")
}

async fn simple_poll(app: &TestApp, token: &str, multi: bool) -> String {
    let (s, m) = post_poll(
        app,
        SPACE_TEXT,
        token,
        json!({ "question": "Was bauen wir?", "options": ["Burg", "Hafen", "Turm"], "multi": multi }),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{m}");
    m["id"].as_str().unwrap().to_owned()
}

async fn table_count(app: &TestApp, table: &str) -> i64 {
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT COUNT(*) FROM {table}")))
        .fetch_one(&app.state.db)
        .await
        .unwrap()
}

#[tokio::test]
async fn create_validates_and_hydrates() {
    let app = TestApp::new().await;
    let (a_id, a) = app.user("frager").await;
    let (s, m) = post_poll(
        &app,
        SPACE_TEXT,
        &a,
        json!({ "question": "  Pizza oder Döner?  ", "options": [" Pizza ", "Döner"] }),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{m}");
    assert_eq!(
        m["poll"],
        json!({ "question": "Pizza oder Döner?", "multi": false, "closed": false, "options": [
            { "text": "Pizza", "voter_ids": [] },
            { "text": "Döner", "voter_ids": [] },
        ] })
    );

    let (_, list) = app
        .call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&a))
        .await;
    assert_eq!(list[0]["poll"]["question"], "Pizza oder Döner?");
    assert_eq!(list[0]["poll"]["options"][1]["text"], "Döner");
    assert_eq!(list[0]["author"]["id"], a_id);

    let ten: Vec<String> = (0..10).map(|n| format!("Antwort {n}")).collect();
    let (s, m) = post_poll(&app, SPACE_TEXT, &a, json!({ "question": "Viele?", "options": ten, "multi": true })).await;
    assert_eq!(s, StatusCode::OK, "{m}");
    assert_eq!(m["poll"]["multi"], true);
    assert_eq!(m["poll"]["options"].as_array().unwrap().len(), 10);

    let eleven: Vec<String> = (0..11).map(|n| format!("Antwort {n}")).collect();
    for bad in [
        json!({ "question": "   ", "options": ["a", "b"] }),
        json!({ "question": "x".repeat(301), "options": ["a", "b"] }),
        json!({ "question": "ok", "options": ["nur eine"] }),
        json!({ "question": "ok", "options": [] }),
        json!({ "question": "ok", "options": eleven }),
        json!({ "question": "ok", "options": ["a", "  "] }),
        json!({ "question": "ok", "options": ["a", "y".repeat(81)] }),
    ] {
        let (s, m) = post_poll(&app, SPACE_TEXT, &a, bad).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{m}");
        assert_eq!(m["error"], "invalid_poll");
    }
    // A message is either an event or a poll.
    let (s, m) = app
        .call(
            "POST",
            &format!("/channels/{SPACE_TEXT}/messages"),
            Some(json!({ "content": "", "poll": { "question": "q", "options": ["a", "b"] },
                "event": { "title": "t", "starts_at": 1_900_000_000_000i64 } })),
            Some(&a),
        )
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{m}");
    // Voice channels are not writable, so no polls either.
    let (s, _) = post_poll(&app, SPACE_VOICE, &a, json!({ "question": "q", "options": ["a", "b"] })).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // Plain messages carry no poll field at all.
    let (_, plain) = app
        .call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(json!({ "content": "hi" })), Some(&a))
        .await;
    assert!(plain.get("poll").is_none(), "{plain}");
}

#[tokio::test]
async fn single_choice_replaces_and_broadcasts() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a_id, a) = app.user("host").await;
    let (b_id, b) = app.user("gast").await;
    let mid = simple_poll(&app, &a, false).await;
    let (mut wa, _) = Ws::identify(addr, &a).await;

    let (s, _) = app.call("PUT", &votes_path(SPACE_TEXT, &mid, 0), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let up = wa.expect("poll_update").await;
    assert_eq!(up["message_id"], mid.as_str());
    assert_eq!(up["poll"]["options"][0]["voter_ids"], json!([a_id]));

    // Voting the same option again changes nothing.
    let (s, _) = app.call("PUT", &votes_path(SPACE_TEXT, &mid, 0), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    // B votes; then A switches to option 2: the old vote is gone.
    let (s, _) = app.call("PUT", &votes_path(SPACE_TEXT, &mid, 0), None, Some(&b)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let up = wa.expect("poll_update").await;
    assert_eq!(up["poll"]["options"][0]["voter_ids"], json!([a_id, b_id]));
    let (s, _) = app.call("PUT", &votes_path(SPACE_TEXT, &mid, 2), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let up = wa.expect("poll_update").await;
    assert_eq!(up["poll"]["options"][0]["voter_ids"], json!([b_id]));
    assert_eq!(up["poll"]["options"][2]["voter_ids"], json!([a_id]));
    assert_eq!(table_count(&app, "poll_votes").await, 2);

    // Unvote.
    let (s, _) = app.call("DELETE", &votes_path(SPACE_TEXT, &mid, 2), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let up = wa.expect("poll_update").await;
    assert_eq!(up["poll"]["options"][2]["voter_ids"], json!([]));

    let (_, list) = app
        .call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&b))
        .await;
    assert_eq!(list[0]["poll"]["options"][0]["voter_ids"], json!([b_id]));

    // Options out of range, and messages without a poll.
    for bad in [3, -1] {
        let (s, e) = app.call("PUT", &votes_path(SPACE_TEXT, &mid, bad), None, Some(&a)).await;
        assert_eq!(s, StatusCode::NOT_FOUND, "{e}");
    }
    let (_, plain) = app
        .call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(json!({ "content": "hi" })), Some(&a))
        .await;
    let (s, e) = app
        .call("PUT", &votes_path(SPACE_TEXT, plain["id"].as_str().unwrap(), 0), None, Some(&a))
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "{e}");
    assert_eq!(e["error"], "poll_not_found");
}

#[tokio::test]
async fn multi_choice_keeps_several_votes() {
    let app = TestApp::new().await;
    let (a_id, a) = app.user("viel").await;
    let mid = simple_poll(&app, &a, true).await;
    for option in [0, 2] {
        let (s, _) = app.call("PUT", &votes_path(SPACE_TEXT, &mid, option), None, Some(&a)).await;
        assert_eq!(s, StatusCode::NO_CONTENT);
    }
    let (_, list) = app
        .call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&a))
        .await;
    let options = &list[0]["poll"]["options"];
    assert_eq!(options[0]["voter_ids"], json!([a_id]));
    assert_eq!(options[1]["voter_ids"], json!([]));
    assert_eq!(options[2]["voter_ids"], json!([a_id]));

    let (s, _) = app.call("DELETE", &votes_path(SPACE_TEXT, &mid, 0), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    assert_eq!(table_count(&app, "poll_votes").await, 1);
}

#[tokio::test]
async fn only_the_author_closes_and_closed_polls_take_no_votes() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a_id, a) = app.user("autor").await;
    let (_, b) = app.user("andere").await;
    let mid = simple_poll(&app, &a, false).await;
    let (s, _) = app.call("PUT", &votes_path(SPACE_TEXT, &mid, 1), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let close = format!("/channels/{SPACE_TEXT}/messages/{mid}/poll/close");

    let (s, _) = app.call("POST", &close, None, Some(&b)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (mut wb, _) = Ws::identify(addr, &b).await;
    let (s, _) = app.call("POST", &close, None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let up = wb.expect("poll_update").await;
    assert_eq!(up["poll"]["closed"], true);
    assert_eq!(up["poll"]["options"][1]["voter_ids"], json!([a_id]));
    // Idempotent.
    let (s, _) = app.call("POST", &close, None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);

    for (method, token) in [("PUT", &b), ("DELETE", &a)] {
        let (s, e) = app.call(method, &votes_path(SPACE_TEXT, &mid, 1), None, Some(token)).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{e}");
        assert_eq!(e["error"], "poll_closed");
    }
    let (_, list) = app
        .call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&b))
        .await;
    assert_eq!(list[0]["poll"]["closed"], true);
    assert_eq!(table_count(&app, "poll_votes").await, 1);
}

#[tokio::test]
async fn non_members_cannot_create_vote_or_close() {
    let app = TestApp::new().await;
    let (_, a) = app.user("owner").await;
    let (b_id, b) = app.user("freund").await;
    let (_, outsider) = app.user("fremd").await;
    let (s, dm) = app
        .call("POST", "/dms", Some(json!({ "user_ids": [b_id] })), Some(&a))
        .await;
    assert_eq!(s, StatusCode::OK, "{dm}");
    let dm = dm["id"].as_str().unwrap();

    let poll = json!({ "question": "Privat?", "options": ["ja", "nein"] });
    let (s, m) = post_poll(&app, dm, &a, poll.clone()).await;
    assert_eq!(s, StatusCode::OK, "{m}");
    let mid = m["id"].as_str().unwrap();
    let (s, _) = post_poll(&app, dm, &outsider, poll).await;
    assert!(s == StatusCode::FORBIDDEN || s == StatusCode::NOT_FOUND, "{s}");

    for method in ["PUT", "DELETE"] {
        let (s, _) = app.call(method, &votes_path(dm, mid, 0), None, Some(&outsider)).await;
        assert!(s == StatusCode::FORBIDDEN || s == StatusCode::NOT_FOUND, "{s}");
    }
    // Using another channel id in the path does not reach the poll either.
    let (s, _) = app.call("PUT", &votes_path(SPACE_TEXT, mid, 0), None, Some(&outsider)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app
        .call("POST", &format!("/channels/{dm}/messages/{mid}/poll/close"), None, Some(&outsider))
        .await;
    assert!(s == StatusCode::FORBIDDEN || s == StatusCode::NOT_FOUND, "{s}");
    assert_eq!(table_count(&app, "poll_votes").await, 0);

    // The DM partner may vote.
    let (s, _) = app.call("PUT", &votes_path(dm, mid, 1), None, Some(&b)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    assert_eq!(table_count(&app, "poll_votes").await, 1);
}

#[tokio::test]
async fn editing_a_poll_message_may_leave_the_text_empty() {
    let app = TestApp::new().await;
    let (_, a) = app.user("editor").await;
    let (s, m) = app
        .call(
            "POST",
            &format!("/channels/{SPACE_TEXT}/messages"),
            Some(json!({ "content": "Bitte abstimmen", "poll": { "question": "q", "options": ["a", "b"] } })),
            Some(&a),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{m}");
    let (s, e) = app
        .call(
            "PATCH",
            &format!("/channels/{SPACE_TEXT}/messages/{}", m["id"].as_str().unwrap()),
            Some(json!({ "content": "" })),
            Some(&a),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{e}");
    assert_eq!(e["poll"]["question"], "q");
}

#[tokio::test]
async fn deleting_the_message_deletes_poll_options_and_votes() {
    let app = TestApp::new().await;
    let (_, a) = app.user("weg").await;
    let mid = simple_poll(&app, &a, true).await;
    for option in [0, 1] {
        let (s, _) = app.call("PUT", &votes_path(SPACE_TEXT, &mid, option), None, Some(&a)).await;
        assert_eq!(s, StatusCode::NO_CONTENT);
    }
    let (s, _) = app
        .call("DELETE", &format!("/channels/{SPACE_TEXT}/messages/{mid}"), None, Some(&a))
        .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    for table in ["polls", "poll_options", "poll_votes"] {
        assert_eq!(table_count(&app, table).await, 0, "{table}");
    }
}

#[tokio::test]
async fn websocket_send_carries_the_poll() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, a) = app.user("socketer").await;
    let (mut w, _) = Ws::identify(addr, &a).await;
    w.send(json!({ "op": "send_message", "channel_id": SPACE_TEXT, "nonce": "n1", "content": "",
        "poll": { "question": "Per Socket?", "options": ["ja", "nein"], "multi": true } }))
        .await;
    let f = w.expect_where("message_create", |f| f["message"]["nonce"] == "n1").await;
    assert_eq!(f["message"]["poll"]["question"], "Per Socket?");
    assert_eq!(f["message"]["poll"]["multi"], true);
}
