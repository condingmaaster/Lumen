//! Discord -> Lumen mirror: bot account rules and posting (no real network; a local fake Discord).

mod common;

use std::sync::{Arc, Mutex};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    routing::get,
};
use common::{SPACE_TEXT, TestApp};
use lumen_gateway::{
    config::{DiscordMirrorConfig, Mirror},
    discord_mirror::{self, BOT_EMAIL, BOT_USERNAME},
};
use serde_json::{Value, json};

#[tokio::test]
async fn bot_account_cannot_log_in_or_reset_and_is_never_owner() {
    let app = TestApp::new().await;
    // Bot first on a fresh database: it must not become the space owner.
    let bot = discord_mirror::ensure_bot(&app.state, "CousinSMP").await.unwrap();
    assert_eq!(discord_mirror::ensure_bot(&app.state, "CousinSMP").await.unwrap(), bot, "idempotent");
    let (human, token) = app.user("human").await;

    let (s, _) = app.post("/auth/login", json!({ "email": BOT_EMAIL, "password": "!bot" })).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let (s, _) = app.post("/auth/login", json!({ "email": BOT_EMAIL, "password": "correct horse battery" })).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);

    let (s, _) = app.post("/auth/forgot", json!({ "email": BOT_EMAIL })).await;
    assert_eq!(s, StatusCode::ACCEPTED);
    assert!(app.mails("password_reset").is_empty(), "no reset mail for bots");

    let (s, user) = app.call("GET", &format!("/users/{bot}"), None, Some(&token)).await;
    assert_eq!(s, StatusCode::OK, "{user}");
    assert_eq!(user["bot"], true);
    assert_eq!(user["username"], BOT_USERNAME);
    assert_eq!(user["display_name"], "CousinSMP");
    let (_, me) = app.call("GET", &format!("/users/{human}"), None, Some(&token)).await;
    assert_eq!(me["bot"], false);

    let (s, spaces) = app.call("GET", "/spaces", None, Some(&token)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(spaces[0]["owner_id"], human.as_str());
    assert!(spaces[0]["members"].as_array().unwrap().iter().any(|m| m["id"] == bot.as_str() && m["bot"] == true));

    // Friend requests to the bot go nowhere.
    let (s, body) = app.call("POST", "/friends", Some(json!({ "username": BOT_USERNAME })), Some(&token)).await;
    assert_eq!(s, StatusCode::NOT_FOUND, "{body}");
}

#[tokio::test]
async fn mirrored_message_appears_with_bot_author() {
    let app = TestApp::new().await;
    let (_, token) = app.user("reader").await;
    let bot = discord_mirror::ensure_bot(&app.state, "CousinSMP").await.unwrap();
    let raw = json!({
        "id": "1300000000000000001", "type": 0, "content": "",
        "author": { "id": "99", "username": "ReportBot", "bot": true },
        "embeds": [{ "type": "rich", "title": "Server-Report", "description": "Alles läuft <:ok:12>",
                     "fields": [{ "name": "Online", "value": "7" }] }],
        "attachments": []
    });
    let posted = discord_mirror::post_discord_message(&app.state, &bot, SPACE_TEXT, &raw).await.unwrap();
    assert!(posted.is_some());

    // System messages and empty posts are skipped.
    let pin = json!({ "id": "1300000000000000002", "type": 6, "content": "pinned" });
    assert!(discord_mirror::post_discord_message(&app.state, &bot, SPACE_TEXT, &pin).await.unwrap().is_none());
    let empty = json!({ "id": "1300000000000000003", "type": 0, "content": "   " });
    assert!(discord_mirror::post_discord_message(&app.state, &bot, SPACE_TEXT, &empty).await.unwrap().is_none());

    let (s, list) = app.call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&token)).await;
    assert_eq!(s, StatusCode::OK, "{list}");
    let list = list.as_array().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["content"], "**Server-Report**\nAlles läuft :ok:\n**Online**: 7");
    assert_eq!(list[0]["author"]["id"], bot.as_str());
    assert_eq!(list[0]["author"]["bot"], true);
}

type Channel = Arc<Mutex<Vec<Value>>>;

/// Fake `GET /api/v10/channels/{id}/messages`: newest first like Discord; records the auth header.
async fn fake_messages(
    State((msgs, auth)): State<(Channel, Arc<Mutex<Vec<String>>>)>,
    Path(_id): Path<String>,
    headers: HeaderMap,
    Query(q): Query<std::collections::HashMap<String, String>>,
) -> Json<Vec<Value>> {
    auth.lock().unwrap().push(headers.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or("").to_owned());
    let limit: usize = q.get("limit").and_then(|l| l.parse().ok()).unwrap_or(50);
    let after: u64 = q.get("after").and_then(|a| a.parse().ok()).unwrap_or(0);
    let mut list: Vec<Value> = msgs
        .lock()
        .unwrap()
        .iter()
        .filter(|m| m["id"].as_str().unwrap().parse::<u64>().unwrap() > after)
        .cloned()
        .collect();
    list.sort_by_key(|m| std::cmp::Reverse(m["id"].as_str().unwrap().parse::<u64>().unwrap()));
    if q.contains_key("after") {
        // Discord returns the oldest `limit` after the id (still newest first).
        let keep = list.len().saturating_sub(limit);
        list.drain(..keep);
    } else {
        list.truncate(limit);
    }
    Json(list)
}

#[tokio::test]
async fn first_poll_does_not_flood_then_new_posts_arrive_in_order() {
    let app = TestApp::new().await;
    let (_, token) = app.user("reader").await;
    let msgs: Channel = Arc::new(Mutex::new(vec![
        json!({ "id": "100", "type": 0, "content": "alt 1" }),
        json!({ "id": "101", "type": 0, "content": "alt 2" }),
    ]));
    let auth = Arc::new(Mutex::new(Vec::new()));
    let router = Router::new()
        .route("/api/v10/channels/{id}/messages", get(fake_messages))
        .with_state((msgs.clone(), auth.clone()));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });

    let cfg = DiscordMirrorConfig {
        bot_token: "test-token".into(),
        mirrors: vec![Mirror { discord_channel_id: "555".into(), lumen_channel_id: SPACE_TEXT.into() }],
        bot_name: "CousinSMP".into(),
        interval: std::time::Duration::from_secs(60),
        api_base: format!("http://{addr}"),
    };
    let http = reqwest::Client::new();
    let bot = discord_mirror::ensure_bot(&app.state, &cfg.bot_name).await.unwrap();
    let m = &cfg.mirrors[0];

    assert_eq!(discord_mirror::poll_mirror(&app.state, &http, &cfg, &bot, m).await.unwrap(), 0);
    assert_eq!(auth.lock().unwrap()[0], "Bot test-token");
    let (_, list) = app.call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&token)).await;
    assert_eq!(list.as_array().unwrap().len(), 0, "existing posts are not copied");

    msgs.lock().unwrap().extend([
        json!({ "id": "103", "type": 0, "content": "neu 2" }),
        json!({ "id": "102", "type": 0, "content": "neu 1" }),
        json!({ "id": "104", "type": 7, "content": "" }),
    ]);
    assert_eq!(discord_mirror::poll_mirror(&app.state, &http, &cfg, &bot, m).await.unwrap(), 2);
    assert_eq!(discord_mirror::poll_mirror(&app.state, &http, &cfg, &bot, m).await.unwrap(), 0, "nothing twice");
    let (_, list) = app.call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&token)).await;
    let contents: Vec<&str> = list.as_array().unwrap().iter().map(|m| m["content"].as_str().unwrap()).collect();
    assert_eq!(contents, ["neu 1", "neu 2"]);

    // A backlog longer than one page is caught up in one poll, oldest first.
    msgs.lock().unwrap().extend((200..260).map(|i| json!({ "id": i.to_string(), "type": 0, "content": format!("b{i}") })));
    assert_eq!(discord_mirror::poll_mirror(&app.state, &http, &cfg, &bot, m).await.unwrap(), 60);
}
