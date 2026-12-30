mod common;

use axum::http::StatusCode;
use common::{SPACE_TEXT, TestApp};
use serde_json::{Value, json};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01\x08\x06\0\0\0\x1f\x15\xc4\x89";

async fn upload(app: &TestApp, token: &str, name: &str, body: &[u8], extra: &[(&str, &str)]) -> (StatusCode, Value) {
    let auth = format!("Bearer {token}");
    let mut headers = vec![("authorization", auth.as_str()), ("x-filename", name)];
    headers.extend_from_slice(extra);
    let (s, _, bytes) = app.raw("POST", &format!("/channels/{SPACE_TEXT}/attachments"), &headers, body.to_vec()).await;
    (s, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn upload_send_serve_and_delete() {
    let app = TestApp::new().await;
    let (_, alice) = app.user("alice").await;
    let (_, bob) = app.user("bob").await;

    let (s, img) = upload(&app, &alice, "bild%201.png", PNG, &[("x-width", "640"), ("x-height", "480")]).await;
    assert_eq!(s, StatusCode::CREATED, "{img}");
    assert_eq!(img["content_type"], "image/png");
    assert_eq!(img["filename"], "bild 1.png");
    assert_eq!(img["width"], 640);
    let (s, doc) = upload(&app, &alice, "..%2F..%2Fetc%2Fpasswd.html", b"<script>alert(1)</script>", &[("x-width", "5")]).await;
    assert_eq!(s, StatusCode::CREATED);
    assert_eq!(doc["content_type"], "application/octet-stream");
    assert_eq!(doc["width"], Value::Null);
    assert!(!doc["filename"].as_str().unwrap().contains('/'));

    // Pending uploads are not served yet.
    let (s, _, _) = app.raw("GET", img["url"].as_str().unwrap(), &[], vec![]).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Someone else cannot claim alice's upload.
    let body = json!({ "content": "", "attachments": [img["id"]] });
    let (s, err) = app.call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(body.clone()), Some(&bob)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert_eq!(err["error"], "invalid_attachment");
    // Empty text without files stays invalid.
    let (s, _) =
        app.call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(json!({ "content": " " })), Some(&alice)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    let body = json!({ "content": "", "attachments": [img["id"], doc["id"]] });
    let (s, msg) = app.call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(body.clone()), Some(&alice)).await;
    assert_eq!(s, StatusCode::OK, "{msg}");
    assert_eq!(msg["attachments"].as_array().unwrap().len(), 2);
    assert_eq!(msg["attachments"][0]["id"], img["id"]);
    // An attachment can only be sent once.
    let (s, _) = app.call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(body), Some(&alice)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    let (_, list) = app.call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&bob)).await;
    assert_eq!(list[0]["attachments"][1]["filename"], doc["filename"]);

    let (s, h, bytes) = app.raw("GET", img["url"].as_str().unwrap(), &[], vec![]).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(bytes, PNG);
    assert_eq!(h["content-type"], "image/png");
    assert!(h["content-disposition"].to_str().unwrap().starts_with("inline"));
    let (s, h, _) = app.raw("GET", doc["url"].as_str().unwrap(), &[], vec![]).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(h["content-type"], "application/octet-stream");
    assert!(h["content-disposition"].to_str().unwrap().starts_with("attachment; filename*=UTF-8''"));
    assert_eq!(h["x-content-type-options"], "nosniff");

    // Editing to empty text is fine while files are attached.
    let mid = msg["id"].as_str().unwrap();
    let (s, _) = app
        .call("PATCH", &format!("/channels/{SPACE_TEXT}/messages/{mid}"), Some(json!({ "content": "" })), Some(&alice))
        .await;
    assert_eq!(s, StatusCode::OK);

    let dir = app.state.config.media_dir.join("attachments");
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 2);
    let (s, _) = app.call("DELETE", &format!("/channels/{SPACE_TEXT}/messages/{mid}"), None, Some(&alice)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    lumen_gateway::attachments::purge(&app.state.db, &app.state.config.media_dir).await.unwrap();
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attachments").fetch_one(&app.state.db).await.unwrap();
    assert_eq!(rows, 0);
    let (s, _, _) = app.raw("GET", img["url"].as_str().unwrap(), &[], vec![]).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn expired_and_unsent_uploads_are_purged() {
    let app = TestApp::new().await;
    let (_, alice) = app.user("alice").await;
    app.user("bob").await;
    let (s, old) = upload(&app, &alice, "alt.png", PNG, &[]).await;
    assert_eq!(s, StatusCode::CREATED);
    let (_, sent) = upload(&app, &alice, "gesendet.png", PNG, &[]).await;
    let body = json!({ "content": "x", "attachments": [sent["id"]] });
    let (s, _) = app.call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(body), Some(&alice)).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = upload(&app, &alice, "leer.bin", b"", &[]).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // Unsent upload older than an hour: dropped, and no longer claimable.
    sqlx::query("UPDATE attachments SET created_at = created_at - 2 * 3600 * 1000 WHERE id = ?")
        .bind(old["id"].as_str().unwrap())
        .execute(&app.state.db)
        .await
        .unwrap();
    let body = json!({ "content": "x", "attachments": [old["id"]] });
    let (s, _) = app.call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(body), Some(&alice)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    lumen_gateway::attachments::purge(&app.state.db, &app.state.config.media_dir).await.unwrap();
    let left: Vec<String> = sqlx::query_scalar("SELECT filename FROM attachments").fetch_all(&app.state.db).await.unwrap();
    assert_eq!(left, vec!["gesendet.png"]);

    // Sent files wait for their recipient (bob) – even when the upload itself is old.
    sqlx::query("UPDATE attachments SET created_at = created_at - 8 * 86400 * 1000").execute(&app.state.db).await.unwrap();
    lumen_gateway::attachments::purge(&app.state.db, &app.state.config.media_dir).await.unwrap();
    assert_eq!(std::fs::read_dir(app.state.config.media_dir.join("attachments")).unwrap().count(), 1);

    // Nobody picked it up within 7 days: the file goes (and with the next cleanup its message too).
    sqlx::query("UPDATE attachments SET attached_at = attached_at - 8 * 86400 * 1000").execute(&app.state.db).await.unwrap();
    lumen_gateway::attachments::purge(&app.state.db, &app.state.config.media_dir).await.unwrap();
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attachments").fetch_one(&app.state.db).await.unwrap();
    assert_eq!(rows, 1);
    assert_eq!(std::fs::read_dir(app.state.config.media_dir.join("attachments")).unwrap().count(), 0);
    let (_, list) = app.call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&alice)).await;
    assert_eq!(list[0]["attachments"][0]["filename"], "gesendet.png");
    let (s, _, _) = app.raw("GET", sent["url"].as_str().unwrap(), &[], vec![]).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn files_are_deleted_once_everyone_has_them() {
    let app = TestApp::new().await;
    let (_, alice) = app.user("alice").await;
    let (_, bob) = app.user("bob").await;
    let (_, carol) = app.user("carol").await;
    let (_, img) = upload(&app, &alice, "bild.png", PNG, &[]).await;
    let body = json!({ "content": "", "attachments": [img["id"]] });
    let (s, _) = app.call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(body), Some(&alice)).await;
    assert_eq!(s, StatusCode::OK);
    let id = img["id"].as_str().unwrap();
    let url = img["url"].as_str().unwrap();
    let ack = |token: String| {
        let app = &app;
        async move { app.call("POST", &format!("/attachments/{id}/received"), None, Some(&token)).await.0 }
    };

    let (_, w) = app.call("GET", "/attachments/waiting", None, Some(&bob)).await;
    assert_eq!(w[0]["id"], id);
    let (_, w) = app.call("GET", "/attachments/waiting", None, Some(&alice)).await;
    assert!(w.as_array().unwrap().is_empty(), "the sender has the original");

    // The sender's receipt changes nothing; bob's alone isn't enough.
    assert_eq!(ack(alice.clone()).await, StatusCode::NO_CONTENT);
    assert_eq!(ack(bob.clone()).await, StatusCode::NO_CONTENT);
    assert_eq!(ack(bob.clone()).await, StatusCode::NO_CONTENT);
    assert_eq!(app.raw("GET", url, &[], vec![]).await.0, StatusCode::OK);
    let (_, w) = app.call("GET", "/attachments/waiting", None, Some(&bob)).await;
    assert!(w.as_array().unwrap().is_empty());
    // Carol was the last one: the file is gone, the message still lists it.
    assert_eq!(ack(carol).await, StatusCode::NO_CONTENT);
    assert_eq!(app.raw("GET", url, &[], vec![]).await.0, StatusCode::NOT_FOUND);
    assert_eq!(std::fs::read_dir(app.state.config.media_dir.join("attachments")).unwrap().count(), 0);
    let (_, list) = app.call("GET", &format!("/channels/{SPACE_TEXT}/messages"), None, Some(&bob)).await;
    assert_eq!(list[0]["attachments"][0]["id"], id);
    let (s, _) = app.call("POST", "/attachments/00000000-0000-0000-0000-000000000000/received", None, None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn waiting_files_are_capped_per_user() {
    let app = TestApp::new().await;
    let (_, alice) = app.user("alice").await;
    app.user("bob").await;
    let (_, img) = upload(&app, &alice, "bild.png", PNG, &[]).await;
    let body = json!({ "content": "", "attachments": [img["id"]] });
    app.call("POST", &format!("/channels/{SPACE_TEXT}/messages"), Some(body), Some(&alice)).await;
    let first = img["id"].as_str().unwrap().to_owned();
    // Pretend 99 more are still waiting for bob.
    for i in 0..99 {
        sqlx::query(
            "INSERT INTO attachments (id, channel_id, uploader_id, message_id, filename, content_type, size, created_at, attached_at) \
             SELECT ?, channel_id, uploader_id, message_id, filename, content_type, size, created_at, attached_at FROM attachments WHERE id = ?",
        )
        .bind(format!("fake-{i}"))
        .bind(&first)
        .execute(&app.state.db)
        .await
        .unwrap();
    }
    let (s, err) = upload(&app, &alice, "noch-eins.png", PNG, &[]).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert_eq!(err["error"], "too_many_waiting");
}

#[tokio::test]
async fn stored_bytes_and_parallel_uploads_are_capped_per_user() {
    let app = TestApp::new().await;
    let (alice_id, alice) = app.user("alice").await;
    let (_, img) = upload(&app, &alice, "bild.png", PNG, &[]).await;
    let first = img["id"].as_str().unwrap();
    // Pretend the pending file is nearly 1 GB: there is no room for another one.
    sqlx::query("UPDATE attachments SET size = ? WHERE id = ?")
        .bind(lumen_gateway::attachments::MAX_STORED_BYTES_PER_USER - 10)
        .bind(first)
        .execute(&app.state.db)
        .await
        .unwrap();
    let (s, err) = upload(&app, &alice, "noch-eins.png", PNG, &[]).await;
    assert_eq!((s, err["error"].as_str()), (StatusCode::BAD_REQUEST, Some("storage_quota")));
    // Others are not affected.
    let (_, bob) = app.user("bob").await;
    assert_eq!(upload(&app, &bob, "bild.png", PNG, &[]).await.0, StatusCode::CREATED);

    // Three uploads already receiving their body: a fourth is refused before it is read.
    sqlx::query("UPDATE attachments SET size = 1 WHERE id = ?").bind(first).execute(&app.state.db).await.unwrap();
    app.state.uploads_in_flight.lock().unwrap().insert(alice_id, 3);
    let (s, err) = upload(&app, &alice, "noch-eins.png", PNG, &[]).await;
    assert_eq!((s, err["error"].as_str()), (StatusCode::TOO_MANY_REQUESTS, Some("too_many_parallel_uploads")));
}

#[tokio::test]
async fn removed_group_member_no_longer_waits_for_its_files() {
    let app = TestApp::new().await;
    let (_, alice) = app.user("alice").await;
    let (bob_id, bob) = app.user("bob").await;
    let (carol_id, carol) = app.user("carol").await;
    let (s, group) = app.call("POST", "/dms", Some(json!({ "user_ids": [bob_id, carol_id] })), Some(&alice)).await;
    assert_eq!(s, StatusCode::OK, "{group}");
    let gid = group["id"].as_str().unwrap();
    let auth = format!("Bearer {alice}");
    let (s, _, bytes) = app
        .raw("POST", &format!("/channels/{gid}/attachments"), &[("authorization", auth.as_str()), ("x-filename", "bild.png")], PNG.to_vec())
        .await;
    assert_eq!(s, StatusCode::CREATED);
    let img: Value = serde_json::from_slice(&bytes).unwrap();
    let body = json!({ "content": "", "attachments": [img["id"]] });
    let (s, _) = app.call("POST", &format!("/channels/{gid}/messages"), Some(body), Some(&alice)).await;
    assert_eq!(s, StatusCode::OK);
    let (_, w) = app.call("GET", "/attachments/waiting", None, Some(&bob)).await;
    assert_eq!(w[0]["id"], img["id"]);

    let (s, _) = app.call("DELETE", &format!("/dms/{gid}/recipients/{bob_id}"), None, Some(&alice)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, w) = app.call("GET", "/attachments/waiting", None, Some(&bob)).await;
    assert!(w.as_array().unwrap().is_empty(), "{w}");
    let (_, w) = app.call("GET", "/attachments/waiting", None, Some(&carol)).await;
    assert_eq!(w[0]["id"], img["id"]);
}
