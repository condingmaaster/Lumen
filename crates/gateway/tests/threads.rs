mod common;

use axum::http::StatusCode;
use common::{SPACE_TEXT, SPACE_TEXT_2, SPACE_VOICE, TestApp, Ws};
use serde_json::{Value, json};

/// Posts a message over REST and returns its id.
async fn say(app: &TestApp, token: &str, channel_id: &str, text: &str) -> String {
    let (s, m) =
        app.call("POST", &format!("/channels/{channel_id}/messages"), Some(json!({ "content": text })), Some(token)).await;
    assert_eq!(s, StatusCode::OK, "{m}");
    m["id"].as_str().unwrap().to_owned()
}

async fn start(app: &TestApp, token: &str, channel_id: &str, mid: &str, name: Option<&str>) -> (StatusCode, Value) {
    let body = match name {
        Some(n) => json!({ "name": n }),
        None => json!({}),
    };
    app.call("POST", &format!("/channels/{channel_id}/messages/{mid}/thread"), Some(body), Some(token)).await
}

/// Starts a thread that must work; returns it.
async fn thread(app: &TestApp, token: &str, mid: &str, name: Option<&str>) -> Value {
    let (s, t) = start(app, token, SPACE_TEXT, mid, name).await;
    assert_eq!(s, StatusCode::CREATED, "{t}");
    t
}

async fn spaces(app: &TestApp, token: &str) -> Value {
    let (s, v) = app.call("GET", "/spaces", None, Some(token)).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    v
}

fn channel_ids(space: &Value) -> Vec<String> {
    space["categories"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|c| c["channels"].as_array().unwrap())
        .map(|c| c["id"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn create_names_and_one_per_root() {
    let app = TestApp::new().await;
    let (a_id, a) = app.user("starter").await;
    let (_, b) = app.user("zweiter").await;
    let long = "Wer baut mit am großen Hafen im Osten der Karte? Ich brauche Hilfe";
    let mid = say(&app, &a, SPACE_TEXT, long).await;

    // B starts it (anyone who can write), default name from the root.
    let t = thread(&app, &b, &mid, None).await;
    let expected: String = long.chars().take(40).collect::<String>().trim().to_owned();
    assert_eq!(t["name"], expected);
    assert_eq!(t["parent_id"], SPACE_TEXT);
    assert_eq!(t["root_message_id"], mid.as_str());
    assert_eq!(t["message_count"], 0);
    assert_eq!(t["root_deleted"], false);
    assert!(t["last_message_at"].is_null());
    assert_ne!(t["creator_id"], a_id.as_str());

    // One thread per root message.
    let (s, e) = start(&app, &a, SPACE_TEXT, &mid, Some("Nochmal")).await;
    assert_eq!(s, StatusCode::CONFLICT, "{e}");
    assert_eq!(e["error"], "thread_exists");

    // Custom names: trimmed and collapsed, at most 60 characters.
    let m2 = say(&app, &a, SPACE_TEXT, "zwei").await;
    let (s, _) = start(&app, &a, SPACE_TEXT, &m2, Some(&"x".repeat(61))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let t2 = thread(&app, &a, &m2, Some("  Hafen   Planung ")).await;
    assert_eq!(t2["name"], "Hafen Planung");
    assert_eq!(t2["creator_id"], a_id.as_str());

    // The root must be in that channel; threads don't nest; voice channels have none.
    let (s, _) = start(&app, &a, SPACE_TEXT_2, &m2, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let inner = say(&app, &a, t2["id"].as_str().unwrap(), "drinnen").await;
    let (s, _) = start(&app, &a, t2["id"].as_str().unwrap(), &inner, None).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = start(&app, &a, SPACE_VOICE, &m2, None).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // GET returns the thread with its root message.
    let (s, got) = app.call("GET", &format!("/threads/{}", t2["id"].as_str().unwrap()), None, Some(&b)).await;
    assert_eq!(s, StatusCode::OK, "{got}");
    assert_eq!(got["thread"]["name"], "Hafen Planung");
    assert_eq!(got["root"]["content"], "zwei");
}

#[tokio::test]
async fn dms_and_outsiders_are_rejected() {
    let app = TestApp::new().await;
    let (_, a) = app.user("dmer").await;
    let (b_id, _) = app.user("dmpartner").await;
    let (_, c) = app.user("draussen").await;
    let (s, dm) = app.call("POST", "/dms", Some(json!({ "user_ids": [b_id] })), Some(&a)).await;
    assert_eq!(s, StatusCode::OK, "{dm}");
    let dm = dm["id"].as_str().unwrap().to_owned();
    let mid = say(&app, &a, &dm, "privat").await;

    let (s, e) = start(&app, &a, &dm, &mid, None).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{e}");
    assert_eq!(e["error"], "threads_unsupported");
    // Someone outside the DM can't even see it.
    let (s, _) = start(&app, &c, &dm, &mid, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    // No token, no thread.
    let space_msg = say(&app, &a, SPACE_TEXT, "öffentlich").await;
    let (s, _) = app
        .call("POST", &format!("/channels/{SPACE_TEXT}/messages/{space_msg}/thread"), Some(json!({})), None)
        .await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let (s, _) = app.call("GET", "/threads/nope", None, Some(&a)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn messages_in_thread_and_broadcasts() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, a) = app.user("erzaehler").await;
    let (b_id, b) = app.user("zuhoerer").await;
    let mid = say(&app, &a, SPACE_TEXT, "Thema").await;
    let (mut wb, _) = Ws::identify(addr, &b).await;

    let t = thread(&app, &a, &mid, Some("Plaudern")).await;
    let tid = t["id"].as_str().unwrap().to_owned();
    let f = wb.expect("thread_create").await;
    assert_eq!(f["thread"]["id"], tid.as_str());
    assert_eq!(f["thread"]["name"], "Plaudern");

    // A message over WS in the thread: message_create with the thread as channel, then thread_update.
    wb.send(json!({ "op": "send_message", "channel_id": tid, "nonce": "n1", "content": "hallo @erzaehler" })).await;
    let f = wb.expect("message_create").await;
    assert_eq!(f["message"]["channel_id"], tid.as_str());
    let f = wb.expect("thread_update").await;
    assert_eq!(f["thread"]["message_count"], 1);
    assert!(f["thread"]["last_message_at"].as_i64().unwrap() > 0);

    // Everything else works with the thread id: list, reactions, typing, replies.
    let reply = say(&app, &a, &tid, "zwei").await;
    let (s, list) = app.call("GET", &format!("/channels/{tid}/messages"), None, Some(&b)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(list.as_array().unwrap().len(), 2);
    assert_eq!(list[0]["author"]["id"], b_id.as_str());
    let (s, _) = app.call("PUT", &format!("/channels/{tid}/messages/{reply}/reactions/%F0%9F%91%8D"), None, Some(&b)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, m) = app
        .call("POST", &format!("/channels/{tid}/messages"), Some(json!({ "content": "re", "reply_to": reply })), Some(&b))
        .await;
    assert_eq!(s, StatusCode::OK, "{m}");
    assert_eq!(m["reply_to"]["id"], reply.as_str());
    // The parent channel doesn't contain thread messages.
    let (_, parent) = app.call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&b)).await;
    assert_eq!(parent.as_array().unwrap().len(), 1);

    // Deleting a thread message updates the count; deleting the root keeps the thread.
    let f = wb.expect_where("thread_update", |f| f["thread"]["message_count"] == 3).await;
    assert_eq!(f["thread"]["root_deleted"], false);
    let (s, _) = app.call("DELETE", &format!("/channels/{tid}/messages/{reply}"), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    wb.expect_where("thread_update", |f| f["thread"]["message_count"] == 2).await;
    let (s, _) = app.call("DELETE", &format!("/channels/{SPACE_TEXT}/messages/{mid}"), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let f = wb.expect("thread_update").await;
    assert_eq!(f["thread"]["root_deleted"], true);
    let (s, got) = app.call("GET", &format!("/threads/{tid}"), None, Some(&b)).await;
    assert_eq!(s, StatusCode::OK);
    assert!(got["root"].is_null());
    assert_eq!(say(&app, &b, &tid, "geht noch").await.len(), 36);

    // READY carries the threads in their space.
    let (_, ready) = Ws::identify(addr, &b).await;
    let threads = ready["spaces"][0]["threads"].as_array().unwrap();
    assert_eq!(threads.len(), 1);
    assert_eq!(threads[0]["id"], tid.as_str());
}

#[tokio::test]
async fn rename_and_delete_permissions() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, owner) = app.user("chefin").await; // first verified user owns the space
    let (_, a) = app.user("ersteller").await;
    let (_, b) = app.user("fremder").await;
    let mid = say(&app, &b, SPACE_TEXT, "Wurzel").await;
    let t = thread(&app, &a, &mid, Some("Alt")).await;
    let tid = t["id"].as_str().unwrap().to_owned();
    let path = format!("/threads/{tid}");
    let (mut wb, _) = Ws::identify(addr, &b).await;

    // Not the creator, not the owner (even as author of the root): no.
    let (s, _) = app.call("PATCH", &path, Some(json!({ "name": "Meins" })), Some(&b)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = app.call("DELETE", &path, None, Some(&b)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // The creator renames; blank and too long are rejected.
    let (s, _) = app.call("PATCH", &path, Some(json!({ "name": "   " })), Some(&a)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = app.call("PATCH", &path, Some(json!({ "name": "y".repeat(61) })), Some(&a)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, r) = app.call("PATCH", &path, Some(json!({ "name": "Neu" })), Some(&a)).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["name"], "Neu");
    let f = wb.expect("thread_update").await;
    assert_eq!(f["thread"]["name"], "Neu");
    // The owner too.
    let (s, r) = app.call("PATCH", &path, Some(json!({ "name": "Vom Chef" })), Some(&owner)).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    // Threads are not channels: the channel endpoints don't touch them.
    let space_id = spaces(&app, &owner).await[0]["id"].as_str().unwrap().to_owned();
    let (s, _) = app.call("PATCH", &format!("/spaces/{space_id}/channels/{tid}"), Some(json!({ "name": "x" })), Some(&owner)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app.call("DELETE", &format!("/spaces/{space_id}/channels/{tid}"), None, Some(&owner)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // The owner deletes it; its messages go and leave tombstones.
    let inner = say(&app, &a, &tid, "drin").await;
    let (s, _) = app.call("DELETE", &path, None, Some(&owner)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let f = wb.expect("thread_delete").await;
    assert_eq!((f["thread_id"].as_str(), f["parent_id"].as_str()), (Some(tid.as_str()), Some(SPACE_TEXT)));
    let (s, _) = app.call("GET", &path, None, Some(&a)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app.call("POST", &format!("/channels/{tid}/messages"), Some(json!({ "content": "weg?" })), Some(&a)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let tomb: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tombstones WHERE message_id = ?")
        .bind(&inner)
        .fetch_one(&app.state.db)
        .await
        .unwrap();
    assert_eq!(tomb, 1);
    // The root message can get a new thread now; the creator may delete their own.
    let t = thread(&app, &a, &mid, None).await;
    let (s, _) = app.call("DELETE", &format!("/threads/{}", t["id"].as_str().unwrap()), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn threads_stay_out_of_channel_lists() {
    let app = TestApp::new().await;
    let (_, owner) = app.user("verwalter").await;
    let before = spaces(&app, &owner).await;
    let ids_before = channel_ids(&before[0]);
    let mid = say(&app, &owner, SPACE_TEXT, "Wurzel").await;
    let t = thread(&app, &owner, &mid, None).await;
    let tid = t["id"].as_str().unwrap();

    let after = spaces(&app, &owner).await;
    assert_eq!(channel_ids(&after[0]), ids_before, "threads are never channels in categories");
    assert_eq!(after[0]["threads"][0]["id"], tid);

    // The channel cap counts channels only, and deleting the parent takes its threads along.
    let space_id = after[0]["id"].as_str().unwrap();
    let inner = say(&app, &owner, tid, "drin").await;
    let (s, _) = app.call("DELETE", &format!("/spaces/{space_id}/channels/{SPACE_TEXT}"), None, Some(&owner)).await;
    assert_eq!(s, StatusCode::OK);
    let gone: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM channels WHERE id = ? OR parent_id = ?")
        .bind(tid)
        .bind(SPACE_TEXT)
        .fetch_one(&app.state.db)
        .await
        .unwrap();
    assert_eq!(gone, 0);
    let msgs: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM messages WHERE id = ?").bind(&inner).fetch_one(&app.state.db).await.unwrap();
    assert_eq!(msgs, 0);
    let after = spaces(&app, &owner).await;
    assert!(after[0].get("threads").is_none_or(|t| t.as_array().unwrap().is_empty()));
}

#[tokio::test]
async fn purge_removes_dead_threads_only() {
    let app = TestApp::new().await;
    let (_, a) = app.user("aufraeumer").await;
    let eight_days = 8 * 86_400_000i64;
    // 1: root and messages expire -> thread goes.
    let root1 = say(&app, &a, SPACE_TEXT, "alt").await;
    let t1 = thread(&app, &a, &root1, None).await["id"].as_str().unwrap().to_owned();
    say(&app, &a, &t1, "auch alt").await;
    // 2: root expires but the thread had a message recently -> stays.
    let root2 = say(&app, &a, SPACE_TEXT, "alt zwei").await;
    let t2 = thread(&app, &a, &root2, None).await["id"].as_str().unwrap().to_owned();
    say(&app, &a, &t2, "frisch").await;
    // 3: brand new, root deleted, no messages -> stays (no 7 days without activity yet).
    let root3 = say(&app, &a, SPACE_TEXT, "gleich weg").await;
    let t3 = thread(&app, &a, &root3, None).await["id"].as_str().unwrap().to_owned();
    let (s, _) = app.call("DELETE", &format!("/channels/{SPACE_TEXT}/messages/{root3}"), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);

    sqlx::query("UPDATE messages SET created_at = created_at - ?1 WHERE id = ?2 OR channel_id = ?3")
        .bind(eight_days)
        .bind(&root1)
        .bind(&t1)
        .execute(&app.state.db)
        .await
        .unwrap();
    sqlx::query("UPDATE messages SET created_at = created_at - ?1 WHERE id = ?2").bind(eight_days).bind(&root2).execute(&app.state.db).await.unwrap();
    sqlx::query("UPDATE channels SET created_at = created_at - ?1, last_message_at = last_message_at - ?1 WHERE id = ?2")
        .bind(eight_days)
        .bind(&t1)
        .execute(&app.state.db)
        .await
        .unwrap();
    sqlx::query("UPDATE channels SET created_at = created_at - ?1 WHERE id = ?2").bind(eight_days).bind(&t2).execute(&app.state.db).await.unwrap();

    lumen_gateway::db::cleanup(&app.state.db).await.unwrap();
    let left: Vec<String> = sqlx::query_scalar("SELECT id FROM channels WHERE kind = 'thread' ORDER BY id").fetch_all(&app.state.db).await.unwrap();
    let mut want = vec![t2.clone(), t3.clone()];
    want.sort();
    assert_eq!(left, want);
    let (_, got) = app.call("GET", &format!("/threads/{t2}"), None, Some(&a)).await;
    assert_eq!(got["thread"]["root_deleted"], true);
    assert_eq!(got["thread"]["message_count"], 1);
}

#[tokio::test]
async fn deleting_all_my_messages_updates_threads() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, a) = app.user("vielschreiber").await;
    let (_, b) = app.user("mitleser").await;
    let mid = say(&app, &a, SPACE_TEXT, "Wurzel").await;
    let t = thread(&app, &b, &mid, Some("Faden")).await;
    let tid = t["id"].as_str().unwrap().to_owned();
    say(&app, &a, &tid, "eins").await;
    say(&app, &b, &tid, "zwei").await;
    let (mut wb, _) = Ws::identify(addr, &b).await;

    let (s, _) = app.call("DELETE", "/me/messages", None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let f = wb.expect("thread_update").await;
    assert_eq!(f["thread"]["id"], tid.as_str());
    assert_eq!(f["thread"]["message_count"], 1);
    assert_eq!(f["thread"]["root_deleted"], true);
}

#[tokio::test]
async fn deleted_thread_and_channel_still_tell_offline_clients() {
    let app = TestApp::new().await;
    let (_, owner) = app.user("besitzer").await;
    let (b_id, b) = app.user("offline").await;
    let since = lumen_gateway::now_millis() - 1;

    // A thread with a reply, deleted while B is away.
    let root = say(&app, &owner, SPACE_TEXT, "Wurzel").await;
    let tid = thread(&app, &owner, &root, None).await["id"].as_str().unwrap().to_owned();
    let inner = say(&app, &b, &tid, "drin").await;
    let (s, _) = app.call("DELETE", &format!("/threads/{tid}"), None, Some(&owner)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);

    // A whole text channel with a message and a thread, deleted too.
    let space = spaces(&app, &owner).await;
    let space_id = space[0]["id"].as_str().unwrap().to_owned();
    let category_id = space[0]["categories"][0]["id"].as_str().unwrap().to_owned();
    let (s, sp) = app
        .call(
            "POST",
            &format!("/spaces/{space_id}/channels"),
            Some(json!({ "name": "weg", "kind": "text", "category_id": category_id })),
            Some(&owner),
        )
        .await;
    assert_eq!(s, StatusCode::CREATED, "{sp}");
    let cid = sp["categories"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|c| c["channels"].as_array().unwrap())
        .find(|c| c["name"] == "weg")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let in_channel = say(&app, &b, &cid, "im Kanal").await;
    let croot = say(&app, &owner, &cid, "Kanal-Wurzel").await;
    let (s, t) = start(&app, &owner, &cid, &croot, None).await;
    assert_eq!(s, StatusCode::CREATED, "{t}");
    let in_child = say(&app, &b, t["id"].as_str().unwrap(), "im Kanal-Thread").await;
    let (s, _) = app.call("DELETE", &format!("/spaces/{space_id}/channels/{cid}"), None, Some(&owner)).await;
    assert_eq!(s, StatusCode::OK);

    let got: Vec<String> = lumen_gateway::messages::tombstones_since(&app.state.db, &b_id, Some(since))
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.message_id)
        .collect();
    for id in [&inner, &in_channel, &croot, &in_child] {
        assert!(got.contains(id), "{id} missing in {got:?}");
    }
}
