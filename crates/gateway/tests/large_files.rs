mod common;

use axum::http::StatusCode;
use common::{SPACE_TEXT, TestApp, test_config};
use lumen_gateway::{config::LargeFileConfig, large::CHUNK_SIZE};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn data(len: usize, seed: u8) -> Vec<u8> {
    (0..len).map(|i| (i as u8).wrapping_mul(31).wrapping_add(seed)).collect()
}

async fn app_with(large: LargeFileConfig) -> TestApp {
    TestApp::with_config(lumen_gateway::config::Config { large_files: large, ..test_config() }).await
}

async fn start(app: &TestApp, token: &str, channel: &str, name: &str, size: usize) -> (StatusCode, Value) {
    app.call("POST", &format!("/channels/{channel}/uploads"), Some(json!({ "filename": name, "size": size })), Some(token))
        .await
}

async fn put_chunk(app: &TestApp, token: &str, id: &str, offset: usize, chunk: &[u8], hash: Option<String>) -> (StatusCode, Value) {
    let auth = format!("Bearer {token}");
    let hash = hash.unwrap_or_else(|| hex(&Sha256::digest(chunk)));
    let (s, _, bytes) = app
        .raw(
            "PUT",
            &format!("/uploads/{id}?offset={offset}"),
            &[("authorization", &auth), ("x-chunk-sha256", &hash)],
            chunk.to_vec(),
        )
        .await;
    (s, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

/// Uploads `body` completely and returns the finished (pending) attachment.
async fn upload(app: &TestApp, token: &str, channel: &str, name: &str, body: &[u8]) -> Value {
    let (s, sess) = start(app, token, channel, name, body.len()).await;
    assert_eq!(s, StatusCode::CREATED, "{sess}");
    let id = sess["id"].as_str().unwrap();
    for (i, c) in body.chunks(CHUNK_SIZE as usize).enumerate() {
        let (s, r) = put_chunk(app, token, id, i * CHUNK_SIZE as usize, c, None).await;
        assert_eq!(s, StatusCode::OK, "{r}");
    }
    let (s, att) = app.call("POST", &format!("/uploads/{id}/finish"), None, Some(token)).await;
    assert_eq!(s, StatusCode::CREATED, "{att}");
    att
}

async fn send(app: &TestApp, token: &str, channel: &str, att: &Value) -> Value {
    let body = json!({ "content": "", "attachments": [att["id"]] });
    let (s, msg) = app.call("POST", &format!("/channels/{channel}/messages"), Some(body), Some(token)).await;
    assert_eq!(s, StatusCode::OK, "{msg}");
    msg
}

async fn link(app: &TestApp, token: &str, att_id: &str) -> (StatusCode, Value) {
    app.call("POST", &format!("/attachments/{att_id}/download"), None, Some(token)).await
}

async fn dm(app: &TestApp, owner: &str, others: &[&str]) -> String {
    let (s, dm) = app.call("POST", "/dms", Some(json!({ "user_ids": others })), Some(owner)).await;
    assert_eq!(s, StatusCode::OK, "{dm}");
    dm["id"].as_str().unwrap().to_owned()
}

async fn purge(app: &TestApp) {
    lumen_gateway::attachments::purge(&app.state.db, &app.state.config.media_dir).await.unwrap();
}

/// Delivery is recorded in a spawned task; wait for it.
async fn wait_delivered(app: &TestApp, att_id: &str, n: i64) {
    for _ in 0..100 {
        let got: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM large_deliveries WHERE attachment_id = ?")
            .bind(att_id)
            .fetch_one(&app.state.db)
            .await
            .unwrap();
        if got == n {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    panic!("delivery count never reached {n}");
}

#[tokio::test]
async fn chunks_are_checked_resumed_and_assembled() {
    let app = TestApp::new().await;
    let (_, alice) = app.user("alice").await;
    let (_, bob) = app.user("bob").await;
    let body = data(CHUNK_SIZE as usize * 2 + 1234, 7);

    let (s, sess) = start(&app, &alice, SPACE_TEXT, "film.mkv", body.len()).await;
    assert_eq!(s, StatusCode::CREATED, "{sess}");
    assert_eq!(sess["chunk_size"], CHUNK_SIZE);
    let id = sess["id"].as_str().unwrap();
    let first = &body[..CHUNK_SIZE as usize];

    // Someone else's session doesn't exist for them.
    let (s, _) = put_chunk(&app, &bob, id, 0, first, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    // A wrong hash, a wrong size and a wrong offset are refused without progress.
    let (s, e) = put_chunk(&app, &alice, id, 0, first, Some("00".repeat(32))).await;
    assert_eq!((s, e["error"].as_str()), (StatusCode::BAD_REQUEST, Some("chunk_corrupt")));
    let (s, e) = put_chunk(&app, &alice, id, 0, &first[..100], None).await;
    assert_eq!((s, e["error"].as_str()), (StatusCode::BAD_REQUEST, Some("bad_chunk")));
    let (s, e) = put_chunk(&app, &alice, id, CHUNK_SIZE as usize, first, None).await;
    assert_eq!((s, e["error"].as_str(), e["received"].as_i64()), (StatusCode::CONFLICT, Some("wrong_offset"), Some(0)));

    let (s, r) = put_chunk(&app, &alice, id, 0, first, None).await;
    assert_eq!((s, r["received"].as_i64()), (StatusCode::OK, Some(CHUNK_SIZE)));
    // Not complete yet.
    let (s, e) = app.call("POST", &format!("/uploads/{id}/finish"), None, Some(&alice)).await;
    assert_eq!((s, e["error"].as_str()), (StatusCode::CONFLICT, Some("upload_incomplete")));
    // "Network drop": the client asks where to resume. A half-written chunk past `received` on disk
    // is discarded by the next write.
    let (s, st) = app.call("GET", &format!("/uploads/{id}"), None, Some(&alice)).await;
    assert_eq!((s, st["received"].as_i64()), (StatusCode::OK, Some(CHUNK_SIZE)));
    let partial = app.state.config.media_dir.join("attachments/partial").join(id);
    {
        use std::io::Write;
        std::fs::OpenOptions::new().append(true).open(&partial).unwrap().write_all(b"garbage").unwrap();
    }
    for (i, c) in body.chunks(CHUNK_SIZE as usize).enumerate().skip(1) {
        let (s, r) = put_chunk(&app, &alice, id, i * CHUNK_SIZE as usize, c, None).await;
        assert_eq!(s, StatusCode::OK, "{r}");
    }
    let (s, att) = app.call("POST", &format!("/uploads/{id}/finish"), None, Some(&alice)).await;
    assert_eq!(s, StatusCode::CREATED, "{att}");
    assert_eq!(att["large"], true);
    assert_eq!(att["size"], body.len());
    assert_eq!(att["filename"], "film.mkv");
    assert!(!partial.exists());
    let att_id = att["id"].as_str().unwrap();
    let stored = std::fs::read(app.state.config.media_dir.join("attachments").join(att_id)).unwrap();
    assert!(stored == body, "assembled file differs");
    let sha: String = sqlx::query_scalar("SELECT sha256 FROM attachments WHERE id = ?")
        .bind(att_id)
        .fetch_one(&app.state.db)
        .await
        .unwrap();
    assert_eq!(sha, hex(&Sha256::digest(&body)));
    // The session is finished: no more chunks.
    let (s, _) = app.call("GET", &format!("/uploads/{id}"), None, Some(&alice)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // A file damaged on disk after the chunks were accepted fails the final check and is dropped.
    let small = data(5000, 1);
    let (_, sess) = start(&app, &alice, SPACE_TEXT, "kaputt.bin", small.len()).await;
    let id = sess["id"].as_str().unwrap();
    put_chunk(&app, &alice, id, 0, &small, None).await;
    let partial = app.state.config.media_dir.join("attachments/partial").join(id);
    let mut bytes = std::fs::read(&partial).unwrap();
    bytes[10] ^= 0xff;
    std::fs::write(&partial, bytes).unwrap();
    let (s, e) = app.call("POST", &format!("/uploads/{id}/finish"), None, Some(&alice)).await;
    assert_eq!((s, e["error"].as_str()), (StatusCode::UNPROCESSABLE_ENTITY, Some("upload_corrupt")));
    assert!(!partial.exists());

    // Large files are never collected automatically, and the sender can't fetch the plain URL.
    send(&app, &alice, SPACE_TEXT, &att).await;
    let (_, waiting) = app.call("GET", "/attachments/waiting", None, Some(&bob)).await;
    assert_eq!(waiting.as_array().unwrap().len(), 0);
    let (s, _, _) = app.raw("GET", att["url"].as_str().unwrap(), &[], vec![]).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn stored_files_and_daily_bytes_are_limited_per_user() {
    let app = app_with(LargeFileConfig {
        max_files_per_user: 2,
        daily_bytes_per_user: 10_000,
        max_file_bytes: 8_000,
        disk_reserve_bytes: 0,
        ..Default::default()
    })
    .await;
    let (_, alice) = app.user("alice").await;
    let (_, bob) = app.user("bob").await;

    let (s, e) = start(&app, &alice, SPACE_TEXT, "riesig.bin", 8_001).await;
    assert_eq!((s, e["error"].as_str()), (StatusCode::PAYLOAD_TOO_LARGE, Some("file_too_large")));

    let a = upload(&app, &alice, SPACE_TEXT, "a.bin", &data(3000, 1)).await;
    send(&app, &alice, SPACE_TEXT, &a).await;
    // An upload in progress takes a slot too.
    let (s, in_progress) = start(&app, &alice, SPACE_TEXT, "b.bin", 3000).await;
    assert_eq!(s, StatusCode::CREATED);
    let (s, e) = start(&app, &alice, SPACE_TEXT, "c.bin", 1000).await;
    assert_eq!((s, e["error"].as_str()), (StatusCode::CONFLICT, Some("large_count_limit")));
    assert!(e["message"].as_str().unwrap().contains("Möchtest du welche löschen"));
    // Other users have their own limits.
    let (s, _) = start(&app, &bob, SPACE_TEXT, "bob.bin", 1000).await;
    assert_eq!(s, StatusCode::CREATED);

    let (s, mine) = app.call("GET", "/attachments/large", None, Some(&alice)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(mine["files"].as_array().unwrap().len(), 1);
    assert_eq!(mine["uploads_in_progress"], 1);
    assert_eq!(mine["max_files"], 2);
    // Nobody else may delete alice's file.
    let (s, _) = app.call("DELETE", &format!("/attachments/{}", a["id"].as_str().unwrap()), None, Some(&bob)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    // Deleting a stored file frees its slot...
    let (s, _) = app.call("DELETE", &format!("/attachments/{}", a["id"].as_str().unwrap()), None, Some(&alice)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, mine) = app.call("GET", "/attachments/large", None, Some(&alice)).await;
    assert_eq!(mine["files"].as_array().unwrap().len(), 0);
    // ...but not the daily budget: 3000 sent + 3000 in progress + 5000 > 10000.
    let (s, e) = start(&app, &alice, SPACE_TEXT, "d.bin", 5000).await;
    assert_eq!((s, e["error"].as_str()), (StatusCode::TOO_MANY_REQUESTS, Some("large_daily_limit")));
    // The first upload ages out of the window at its finish + 24 h.
    let finished: i64 = sqlx::query_scalar("SELECT finished_at FROM large_uploads WHERE filename = 'a.bin'")
        .fetch_one(&app.state.db)
        .await
        .unwrap();
    assert_eq!(e["retry_at"].as_i64(), Some(finished + 24 * 3600 * 1000));
    let (s, _) = start(&app, &alice, SPACE_TEXT, "e.bin", 4000).await;
    assert_eq!(s, StatusCode::CREATED);

    // Cancelling an upload refunds both.
    let id = in_progress["id"].as_str().unwrap();
    let (s, _) = app.call("DELETE", &format!("/uploads/{id}"), None, Some(&alice)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    assert!(!app.state.config.media_dir.join("attachments/partial").join(id).exists());

    // Idle sessions are dropped after an hour; finished ones leave the budget after 24 h.
    sqlx::query("UPDATE large_uploads SET updated_at = updated_at - 2 * 3600 * 1000 WHERE finished_at IS NULL")
        .execute(&app.state.db)
        .await
        .unwrap();
    sqlx::query("UPDATE large_uploads SET finished_at = finished_at - 25 * 3600 * 1000 WHERE finished_at IS NOT NULL")
        .execute(&app.state.db)
        .await
        .unwrap();
    purge(&app).await;
    let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM large_uploads").fetch_one(&app.state.db).await.unwrap();
    assert_eq!(left, 0);
    assert_eq!(std::fs::read_dir(app.state.config.media_dir.join("attachments/partial")).unwrap().count(), 0);
    let (s, _) = start(&app, &alice, SPACE_TEXT, "f.bin", 8000).await;
    assert_eq!(s, StatusCode::CREATED);
}

#[tokio::test]
async fn large_files_do_not_count_against_the_normal_quota_and_disk_reserve_is_kept() {
    let app = TestApp::new().await;
    let (_, alice) = app.user("alice").await;
    let a = upload(&app, &alice, SPACE_TEXT, "gross.bin", &data(2000, 3)).await;
    // Pretend it is 4 GB: normal uploads still fit into their 1 GB.
    sqlx::query("UPDATE attachments SET size = 4 * 1024 * 1024 * 1024 WHERE id = ?")
        .bind(a["id"].as_str().unwrap())
        .execute(&app.state.db)
        .await
        .unwrap();
    let auth = format!("Bearer {alice}");
    let (s, _, _) = app
        .raw("POST", &format!("/channels/{SPACE_TEXT}/attachments"), &[("authorization", &auth), ("x-filename", "x.txt")], b"hallo".to_vec())
        .await;
    assert_eq!(s, StatusCode::CREATED);

    let full = app_with(LargeFileConfig { disk_reserve_bytes: i64::MAX / 4, ..Default::default() }).await;
    let (_, carol) = full.user("carol").await;
    let (s, e) = start(&full, &carol, SPACE_TEXT, "x.bin", 1000).await;
    assert_eq!((s, e["error"].as_str()), (StatusCode::INSUFFICIENT_STORAGE, Some("server_full")));
}

#[tokio::test]
async fn downloads_support_ranges_and_record_delivery() {
    let app = TestApp::new().await;
    let (alice_id, alice) = app.user("alice").await;
    let (bob_id, bob) = app.user("bob").await;
    let (carol_id, carol) = app.user("carol").await;
    let (_, dave) = app.user("dave").await;
    let _ = alice_id;
    let group = dm(&app, &alice, &[&bob_id, &carol_id]).await;
    let body = data(300_000, 9);
    let att = upload(&app, &alice, &group, "urlaub.zip", &body).await;
    let id = att["id"].as_str().unwrap().to_owned();
    // Not sent yet: no link.
    let (s, _) = link(&app, &bob, &id).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let msg = send(&app, &alice, &group, &att).await;
    assert_eq!(msg["attachments"][0]["recipients"], 2);
    assert_eq!(msg["attachments"][0]["delivered"], 0);
    assert!(msg["attachments"][0]["expires_at"].as_i64().unwrap() > 0);

    // Outsiders get no link; a made-up token is refused.
    let (s, _) = link(&app, &dave, &id).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _, _) = app.raw("GET", &format!("{}?d=nope", att["url"].as_str().unwrap()), &[], vec![]).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Bob downloads in two parts (a resumed download): only the part reaching the end completes it.
    let (s, l) = link(&app, &bob, &id).await;
    assert_eq!(s, StatusCode::OK, "{l}");
    let url = l["url"].as_str().unwrap().to_owned();
    let (s, h, part) = app.raw("GET", &url, &[("range", "bytes=0-99999")], vec![]).await;
    assert_eq!(s, StatusCode::PARTIAL_CONTENT);
    assert_eq!(h["content-range"], "bytes 0-99999/300000");
    assert_eq!(h["content-length"], "100000");
    assert_eq!(h["accept-ranges"], "bytes");
    assert!(h["content-disposition"].to_str().unwrap().starts_with("attachment;"));
    assert_eq!(part, body[..100_000]);
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    wait_delivered(&app, &id, 0).await;
    let (s, _, _) = app.raw("GET", &url, &[("range", "bytes=400000-")], vec![]).await;
    assert_eq!(s, StatusCode::RANGE_NOT_SATISFIABLE);
    let (s, _, rest) = app.raw("GET", &url, &[("range", "bytes=100000-")], vec![]).await;
    assert_eq!(s, StatusCode::PARTIAL_CONTENT);
    assert_eq!(rest, body[100_000..]);
    wait_delivered(&app, &id, 1).await;
    let (_, list) = app.call("GET", &format!("/channels/{group}/messages"), None, Some(&alice)).await;
    assert_eq!(list[0]["attachments"][0]["delivered"], 1);
    assert_eq!(list[0]["attachments"][0]["gone"], Value::Null);
    let (_, mine) = app.call("GET", "/attachments/large", None, Some(&alice)).await;
    assert_eq!(mine["files"][0]["delivered_to_all"], false);

    // The sender downloading their own file doesn't count; a second download by bob neither.
    let (_, l) = link(&app, &alice, &id).await;
    let (s, _, all) = app.raw("GET", l["url"].as_str().unwrap(), &[], vec![]).await;
    assert_eq!((s, all.len()), (StatusCode::OK, body.len()));
    let (_, _, _) = app.raw("GET", &url, &[], vec![]).await;
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    wait_delivered(&app, &id, 1).await;

    // Fetching only the last byte (or anything with a gap) is no delivery.
    let (_, l) = link(&app, &carol, &id).await;
    let (s, _, tail) = app.raw("GET", l["url"].as_str().unwrap(), &[("range", "bytes=-1")], vec![]).await;
    assert_eq!((s, tail.len()), (StatusCode::PARTIAL_CONTENT, 1));
    let (s, _, _) = app.raw("GET", l["url"].as_str().unwrap(), &[("range", "bytes=200000-")], vec![]).await;
    assert_eq!(s, StatusCode::PARTIAL_CONTENT);
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    wait_delivered(&app, &id, 1).await;
    assert!(app.state.config.media_dir.join("attachments").join(&id).exists());

    // Carol completes the group: the file is deleted, the message says it arrived everywhere.
    let (_, l) = link(&app, &carol, &id).await;
    let (s, _, all) = app.raw("GET", l["url"].as_str().unwrap(), &[], vec![]).await;
    assert_eq!(s, StatusCode::OK);
    assert!(all == body);
    wait_delivered(&app, &id, 2).await;
    for _ in 0..100 {
        if !app.state.config.media_dir.join("attachments").join(&id).exists() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert!(!app.state.config.media_dir.join("attachments").join(&id).exists());
    let (_, list) = app.call("GET", &format!("/channels/{group}/messages"), None, Some(&alice)).await;
    let a = &list[0]["attachments"][0];
    assert_eq!((a["gone"].as_bool(), a["delivered"].as_i64(), a["recipients"].as_i64()), (Some(true), Some(2), Some(2)));
    let (s, _, _) = app.raw("GET", &url, &[], vec![]).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (_, mine) = app.call("GET", "/attachments/large", None, Some(&alice)).await;
    assert_eq!(mine["files"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn large_files_expire_and_go_with_their_message() {
    let app = TestApp::new().await;
    let (_, alice) = app.user("alice").await;
    let (_, bob) = app.user("bob").await;
    let dir = app.state.config.media_dir.join("attachments");

    let att = upload(&app, &alice, SPACE_TEXT, "alt.bin", &data(4000, 2)).await;
    let id = att["id"].as_str().unwrap().to_owned();
    send(&app, &alice, SPACE_TEXT, &att).await;
    let (_, l) = link(&app, &bob, &id).await;
    let url = l["url"].as_str().unwrap().to_owned();

    // Past its expiry the file is refused right away, before any sweep ran.
    sqlx::query("UPDATE attachments SET expires_at = ? WHERE id = ?")
        .bind(lumen_gateway::now_millis() - 1)
        .bind(&id)
        .execute(&app.state.db)
        .await
        .unwrap();
    let (s, _, _) = app.raw("GET", &url, &[], vec![]).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = link(&app, &bob, &id).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (_, list) = app.call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&bob)).await;
    assert_eq!(list[0]["attachments"][0]["gone"], true);
    assert!(dir.join(&id).exists());
    // The sweep deletes the file; the message keeps its entry.
    purge(&app).await;
    assert!(!dir.join(&id).exists());
    let gone: Option<i64> = sqlx::query_scalar("SELECT file_gone_at FROM attachments WHERE id = ?")
        .bind(&id)
        .fetch_one(&app.state.db)
        .await
        .unwrap();
    assert!(gone.is_some());
    let tokens: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM download_tokens").fetch_one(&app.state.db).await.unwrap();
    assert_eq!(tokens, 0);

    // An expired, unsent upload can't be sent any more.
    let late = upload(&app, &alice, SPACE_TEXT, "spaet.bin", &data(100, 4)).await;
    sqlx::query("UPDATE attachments SET expires_at = 1 WHERE id = ?")
        .bind(late["id"].as_str().unwrap())
        .execute(&app.state.db)
        .await
        .unwrap();
    let body = json!({ "content": "", "attachments": [late["id"]] });
    let (s, _) = app.call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(body), Some(&alice)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // Deleting the message deletes its large file at once (no sweep needed).
    let att = upload(&app, &alice, SPACE_TEXT, "weg.bin", &data(4000, 5)).await;
    let id = att["id"].as_str().unwrap().to_owned();
    let msg = send(&app, &alice, SPACE_TEXT, &att).await;
    assert!(dir.join(&id).exists());
    let (s, _) = app
        .call("DELETE", &format!("/channels/{SPACE_TEXT}/messages/{}", msg["id"].as_str().unwrap()), None, Some(&alice))
        .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    for _ in 0..100 {
        if !dir.join(&id).exists() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert!(!dir.join(&id).exists());
}

#[tokio::test]
async fn retried_finish_returns_the_same_attachment() {
    let app = TestApp::new().await;
    let (_, alice) = app.user("alice").await;
    let (bob_id, _) = app.user("bob").await;
    let chat = dm(&app, &alice, &[&bob_id]).await;
    let att = upload(&app, &alice, &chat, "film.mkv", &data(50_000, 3)).await;
    // The upload id is not the attachment id; find the session that became it.
    let id: String = sqlx::query_scalar("SELECT id FROM large_uploads WHERE attachment_id = ?")
        .bind(att["id"].as_str().unwrap())
        .fetch_one(&app.state.db)
        .await
        .unwrap();
    let (s, again) = app.call("POST", &format!("/uploads/{id}/finish"), None, Some(&alice)).await;
    assert_eq!(s, StatusCode::CREATED, "{again}");
    assert_eq!(again["id"], att["id"]);
    // Once it was sent with a message, a late retry no longer finds it.
    send(&app, &alice, &chat, &att).await;
    let (s, _) = app.call("POST", &format!("/uploads/{id}/finish"), None, Some(&alice)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}
