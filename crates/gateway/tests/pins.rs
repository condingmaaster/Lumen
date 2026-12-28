mod common;

use axum::http::StatusCode;
use common::{SPACE_TEXT, TestApp, Ws};
use serde_json::{Value, json};

/// Creates a DM (1 other id) or group DM between `owner` and `others`; returns its id.
async fn dm(app: &TestApp, owner: &str, others: &[&str]) -> String {
    let (s, dm) = app
        .call(
            "POST",
            "/dms",
            Some(json!({ "user_ids": others })),
            Some(owner),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{dm}");
    dm["id"].as_str().unwrap().to_owned()
}

/// Posts a message over REST and returns its id.
async fn say(app: &TestApp, token: &str, channel_id: &str, text: &str) -> String {
    let (s, m) = app
        .call(
            "POST",
            &format!("/channels/{channel_id}/messages"),
            Some(json!({ "content": text })),
            Some(token),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{m}");
    m["id"].as_str().unwrap().to_owned()
}

async fn pin(
    app: &TestApp,
    token: &str,
    channel_id: &str,
    message_id: &str,
    on: bool,
) -> (StatusCode, Value) {
    let method = if on { "PUT" } else { "DELETE" };
    app.call(
        method,
        &format!("/channels/{channel_id}/pins/{message_id}"),
        None,
        Some(token),
    )
    .await
}

/// Ids of the channel's pins as `token` sees them, in list order.
async fn pins(app: &TestApp, token: &str, channel_id: &str) -> Vec<String> {
    let (s, list) = app
        .call(
            "GET",
            &format!("/channels/{channel_id}/pins"),
            None,
            Some(token),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{list}");
    list.as_array()
        .unwrap()
        .iter()
        .inspect(|m| assert_eq!(m["pinned"], true))
        .map(|m| m["id"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn any_dm_member_pins_and_everyone_hears_it() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, a) = app.user("anna").await;
    let (b_id, b) = app.user("ben").await;
    let (_, c) = app.user("cleo").await;
    let dm = dm(&app, &a, &[&b_id]).await;
    let first = say(&app, &a, &dm, "eins").await;
    let second = say(&app, &a, &dm, "zwei").await;
    let (mut wa, _) = Ws::identify(addr, &a).await;

    // Ben pins Anna's messages: in DMs that needs no further right.
    let (s, body) = pin(&app, &b, &dm, &second, true).await;
    assert_eq!(s, StatusCode::NO_CONTENT, "{body}");
    let f = wa.expect("pin_update").await;
    assert_eq!(
        (
            f["channel_id"].as_str(),
            f["message_id"].as_str(),
            &f["pinned"]
        ),
        (Some(dm.as_str()), Some(second.as_str()), &json!(true))
    );
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    assert_eq!(
        pin(&app, &b, &dm, &first, true).await.0,
        StatusCode::NO_CONTENT
    );
    wa.expect_where("pin_update", |f| f["message_id"] == first.as_str())
        .await;
    // Newest pin first, not newest message.
    assert_eq!(pins(&app, &a, &dm).await, [first.clone(), second.clone()]);
    let (_, list) = app
        .call("GET", &format!("/channels/{dm}/messages"), None, Some(&a))
        .await;
    assert_eq!(
        list.as_array()
            .unwrap()
            .iter()
            .map(|m| m["pinned"].as_bool())
            .collect::<Vec<_>>(),
        [Some(true), Some(true)]
    );

    // Pinning again is a no-op: no frame.
    assert_eq!(
        pin(&app, &a, &dm, &first, true).await.0,
        StatusCode::NO_CONTENT
    );
    wa.expect_none("pin_update", 200).await;

    assert_eq!(
        pin(&app, &a, &dm, &first, false).await.0,
        StatusCode::NO_CONTENT
    );
    let f = wa.expect("pin_update").await;
    assert_eq!(
        (f["message_id"].as_str(), &f["pinned"]),
        (Some(first.as_str()), &json!(false))
    );
    assert_eq!(
        pin(&app, &a, &dm, &first, false).await.0,
        StatusCode::NO_CONTENT
    );
    wa.expect_none("pin_update", 200).await;
    assert_eq!(pins(&app, &b, &dm).await, [second.clone()]);

    // Outsiders can't see the DM at all.
    let (s, _) = pin(&app, &c, &dm, &second, false).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app
        .call("GET", &format!("/channels/{dm}/pins"), None, Some(&c))
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    // A message of another channel is not found here.
    let (s, body) = pin(&app, &a, SPACE_TEXT, &second, true).await;
    assert_eq!(
        (s, body["error"].as_str()),
        (StatusCode::NOT_FOUND, Some("message_not_found"))
    );
}

#[tokio::test]
async fn space_pins_need_the_author_or_the_owner() {
    let app = TestApp::new().await;
    let (_, owner) = app.user("owner").await;
    let (_, author) = app.user("author").await;
    let (_, other) = app.user("other").await;
    let m = say(&app, &author, SPACE_TEXT, "wichtig").await;

    let (s, body) = pin(&app, &other, SPACE_TEXT, &m, true).await;
    assert_eq!(
        (s, body["error"].as_str()),
        (StatusCode::FORBIDDEN, Some("forbidden"))
    );
    assert_eq!(
        pin(&app, &author, SPACE_TEXT, &m, true).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(pins(&app, &other, SPACE_TEXT).await, [m.clone()]);
    assert_eq!(
        pin(&app, &other, SPACE_TEXT, &m, false).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        pin(&app, &owner, SPACE_TEXT, &m, false).await.0,
        StatusCode::NO_CONTENT
    );
    assert!(pins(&app, &other, SPACE_TEXT).await.is_empty());
    assert_eq!(
        pin(&app, &owner, SPACE_TEXT, &m, true).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(pins(&app, &author, SPACE_TEXT).await, [m]);
}

#[tokio::test]
async fn at_most_fifty_pins_per_channel() {
    let app = TestApp::new().await;
    let (a_id, a) = app.user("anna").await;
    // 50 pinned messages straight into the database: through the API the rate limits would take minutes.
    // Pinned a moment ago, so a pin made by the test is the newest.
    let now = lumen_gateway::now_millis();
    let mut seeded = vec![];
    for i in 0..50 {
        let id = uuid::Uuid::now_v7().to_string();
        sqlx::query("INSERT INTO messages (id, channel_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?)")
            .bind(&id)
            .bind(SPACE_TEXT)
            .bind(&a_id)
            .bind(format!("alt {i}"))
            .bind(now)
            .execute(&app.state.db)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO pins (message_id, channel_id, pinned_by, pinned_at) VALUES (?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(SPACE_TEXT)
        .bind(&a_id)
        .bind(now - 1000 + i)
        .execute(&app.state.db)
        .await
        .unwrap();
        seeded.push(id);
    }
    let fresh = say(&app, &a, SPACE_TEXT, "eine zu viel").await;
    let (s, body) = pin(&app, &a, SPACE_TEXT, &fresh, true).await;
    assert_eq!(
        (s, body["error"].as_str()),
        (StatusCode::BAD_REQUEST, Some("pin_limit"))
    );
    // A pinned one stays pinned without counting twice.
    assert_eq!(
        pin(&app, &a, SPACE_TEXT, &seeded[0], true).await.0,
        StatusCode::NO_CONTENT
    );
    let list = pins(&app, &a, SPACE_TEXT).await;
    assert_eq!((list.len(), list.first()), (50, seeded.last()));

    // Other channels have their own 50.
    let elsewhere = say(&app, &a, common::SPACE_TEXT_2, "anderswo").await;
    assert_eq!(
        pin(&app, &a, common::SPACE_TEXT_2, &elsewhere, true)
            .await
            .0,
        StatusCode::NO_CONTENT
    );

    assert_eq!(
        pin(&app, &a, SPACE_TEXT, &seeded[0], false).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        pin(&app, &a, SPACE_TEXT, &fresh, true).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(pins(&app, &a, SPACE_TEXT).await.first(), Some(&fresh));
}

#[tokio::test]
async fn deleting_a_message_removes_its_pin() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, a) = app.user("anna").await;
    let (b_id, b) = app.user("ben").await;
    let dm = dm(&app, &a, &[&b_id]).await;
    let m = say(&app, &a, &dm, "bald weg").await;
    let keep = say(&app, &b, &dm, "bleibt").await;
    assert_eq!(pin(&app, &b, &dm, &m, true).await.0, StatusCode::NO_CONTENT);
    assert_eq!(
        pin(&app, &a, &dm, &keep, true).await.0,
        StatusCode::NO_CONTENT
    );
    let (mut wb, _) = Ws::identify(addr, &b).await;

    let (s, _) = app
        .call(
            "DELETE",
            &format!("/channels/{dm}/messages/{m}"),
            None,
            Some(&a),
        )
        .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    // `message_delete` is the only frame: it also means unpinned.
    wb.expect_where("message_delete", |f| f["message_id"] == m.as_str())
        .await;
    wb.expect_none("pin_update", 200).await;
    assert_eq!(pins(&app, &b, &dm).await, [keep.clone()]);
    let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM pins WHERE message_id = ?")
        .bind(&m)
        .fetch_one(&app.state.db)
        .await
        .unwrap();
    assert_eq!(left, 0);

    // "Delete all my messages" takes the pins along too.
    let (s, _) = app.call("DELETE", "/me/messages", None, Some(&b)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    assert!(pins(&app, &a, &dm).await.is_empty());
}
