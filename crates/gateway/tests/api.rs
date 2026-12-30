mod common;

use axum::http::StatusCode;
use common::{PASSWORD, SPACE_TEXT, SPACE_TEXT_2, SPACE_VOICE, TestApp, Ws, test_config};
use serde_json::{Value, json};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

#[tokio::test]
async fn default_space_is_seeded_with_first_user_as_owner() {
    let app = TestApp::new().await;
    let (a_id, a) = app.user("first").await;
    let (_, b) = app.user("second").await;
    let (s, spaces) = app.call("GET", "/spaces", None, Some(&b)).await;
    assert_eq!(s, StatusCode::OK);
    let space = &spaces[0];
    assert_eq!(space["name"], "CousinSMP");
    assert_eq!(space["owner_id"], a_id.as_str());
    let members = space["members"].as_array().unwrap();
    assert_eq!(members.len(), 2);
    assert_eq!(members[0]["id"], a_id.as_str());
    assert!(members[0].get("email").is_none());
    let cats = space["categories"].as_array().unwrap();
    assert_eq!(cats.iter().map(|c| c["name"].as_str().unwrap()).collect::<Vec<_>>(), ["Allgemein", "SMP", "Sprachkanäle"]);
    let chat = &cats[0]["channels"][1];
    assert_eq!(chat["id"], SPACE_TEXT);
    assert_eq!(chat["name"], "chat");
    assert_eq!(chat["kind"], "text");
    assert_eq!(chat["space_id"], space["id"]);
    assert_eq!(cats[0]["channels"][3]["topic"], Value::Null);
    assert_eq!(cats[2]["channels"][0]["kind"], "voice");
    assert_eq!(cats[2]["channels"][0]["id"], SPACE_VOICE);
    let (s, _) = app.call("GET", "/spaces", None, None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let _ = a;
}

#[tokio::test]
async fn dm_create_dedupes_and_groups_are_managed() {
    let app = TestApp::new().await;
    let (a_id, a) = app.user("alice").await;
    let (b_id, b) = app.user("bob").await;
    let (c_id, c) = app.user("carol").await;

    let (s, dm) = app.call("POST", "/dms", Some(json!({ "user_ids": [b_id] })), Some(&a)).await;
    assert_eq!(s, StatusCode::OK, "{dm}");
    assert_eq!(dm["kind"], "dm");
    assert_eq!(dm["recipients"][0]["id"], b_id.as_str());
    assert_eq!(dm["name"], Value::Null);
    let (_, again) = app.call("POST", "/dms", Some(json!({ "user_ids": [b_id, a_id] })), Some(&a)).await;
    assert_eq!(again["id"], dm["id"]);
    let (_, from_b) = app.call("POST", "/dms", Some(json!({ "user_ids": [a_id] })), Some(&b)).await;
    assert_eq!(from_b["id"], dm["id"]);
    assert_eq!(from_b["recipients"][0]["id"], a_id.as_str());

    let (s, _) = app.call("POST", "/dms", Some(json!({ "user_ids": [] })), Some(&a)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = app.call("POST", "/dms", Some(json!({ "user_ids": ["nope"] })), Some(&a)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let many: Vec<String> = (0..10).map(|i| format!("id{i}")).collect();
    let (s, body) = app.call("POST", "/dms", Some(json!({ "user_ids": many })), Some(&a)).await;
    assert_eq!((s, body["error"].as_str()), (StatusCode::BAD_REQUEST, Some("too_many_recipients")));

    let (s, group) = app.call("POST", "/dms", Some(json!({ "user_ids": [b_id, c_id] })), Some(&a)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(group["kind"], "group_dm");
    assert_eq!(group["owner_id"], a_id.as_str());
    assert_eq!(group["recipients"].as_array().unwrap().len(), 2);
    let gid = group["id"].as_str().unwrap();

    let (s, renamed) = app.call("PATCH", &format!("/dms/{gid}"), Some(json!({ "name": " Bauteam " })), Some(&b)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(renamed["name"], "Bauteam");
    let (s, _) = app.call("PATCH", &format!("/dms/{}", dm["id"].as_str().unwrap()), Some(json!({ "name": "x" })), Some(&a)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // Only the owner removes others; anyone may leave.
    let (s, _) = app.call("DELETE", &format!("/dms/{gid}/recipients/{c_id}"), None, Some(&b)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = app.call("DELETE", &format!("/dms/{gid}/recipients/{c_id}"), None, Some(&c)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, list) = app.call("GET", "/dms", None, Some(&c)).await;
    assert!(list.as_array().unwrap().is_empty());
    let (s, _) = app.call("GET", &format!("/channels/{gid}/messages"), None, Some(&c)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, g) = app.call("PUT", &format!("/dms/{gid}/recipients/{c_id}"), None, Some(&b)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(g["recipients"].as_array().unwrap().len(), 2);

    // Owner leaving hands the group over.
    let (s, _) = app.call("DELETE", &format!("/dms/{gid}/recipients/{a_id}"), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, list) = app.call("GET", "/dms", None, Some(&b)).await;
    let g = list.as_array().unwrap().iter().find(|d| d["id"] == gid).unwrap();
    assert_eq!(g["owner_id"], b_id.as_str());

    // DMs are sorted by last activity.
    let (s, _) = app
        .call("POST", &format!("/channels/{}/messages", dm["id"].as_str().unwrap()), Some(json!({ "content": "hey" })), Some(&b))
        .await;
    assert_eq!(s, StatusCode::OK);
    let (_, list) = app.call("GET", "/dms", None, Some(&b)).await;
    assert_eq!(list[0]["id"], dm["id"]);
    assert!(list[0]["last_message_at"].is_i64());
}

#[tokio::test]
async fn message_send_edit_delete_and_tombstones() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (_, a) = app.user("writer").await;
    let (_, b) = app.user("other").await;
    let path = format!("/channels/{SPACE_TEXT}/messages");

    let (s, m1) = app.call("POST", &path, Some(json!({ "content": "eins", "nonce": "x1" })), Some(&a)).await;
    assert_eq!(s, StatusCode::OK, "{m1}");
    assert_eq!(m1["nonce"], "x1");
    let m1_id = m1["id"].as_str().unwrap().to_owned();
    let long = "y".repeat(300);
    let (s, m2) = app.call("POST", &path, Some(json!({ "content": long, "reply_to": m1_id })), Some(&b)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(m2["reply_to"]["id"], m1_id.as_str());
    assert_eq!(m2["reply_to"]["content"], "eins");

    let (s, body) = app.call("POST", &path, Some(json!({ "content": "z".repeat(4001) })), Some(&a)).await;
    assert_eq!((s, body["error"].as_str()), (StatusCode::BAD_REQUEST, Some("message_too_long")));
    let (s, _) = app.call("POST", &path, Some(json!({ "content": "   " })), Some(&a)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // reply_to must be in the same channel.
    let (s, body) = app
        .call("POST", &format!("/channels/{SPACE_TEXT_2}/messages"), Some(json!({ "content": "x", "reply_to": m1_id })), Some(&a))
        .await;
    assert_eq!((s, body["error"].as_str()), (StatusCode::BAD_REQUEST, Some("invalid_reply")));
    let (s, _) = app.call("POST", &format!("/channels/{SPACE_VOICE}/messages"), Some(json!({ "content": "x" })), Some(&a)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    let (s, list) = app.call("GET", &format!("{path}?limit=100"), None, Some(&b)).await;
    assert_eq!(s, StatusCode::OK);
    let list = list.as_array().unwrap();
    assert_eq!(list.len(), 2);
    assert_eq!(list[0]["id"], m1_id.as_str()); // ascending
    assert_eq!(list[0]["nonce"], Value::Null);
    let (_, page) = app.call("GET", &format!("{path}?limit=1"), None, Some(&b)).await;
    assert_eq!(page[0]["id"], m2["id"]);
    let (_, page) = app.call("GET", &format!("{path}?before={}", m2["id"].as_str().unwrap()), None, Some(&b)).await;
    assert_eq!(page.as_array().unwrap().len(), 1);
    let (_, page) = app.call("GET", &format!("{path}?after={m1_id}"), None, Some(&b)).await;
    assert_eq!(page[0]["id"], m2["id"]);

    // Edit: author only.
    let (mut wb, _) = Ws::identify(addr, &b).await;
    let (s, _) = app.call("PATCH", &format!("{path}/{m1_id}"), Some(json!({ "content": "hack" })), Some(&b)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, edited) = app.call("PATCH", &format!("{path}/{m1_id}"), Some(json!({ "content": "zwei" })), Some(&a)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(edited["content"], "zwei");
    assert!(edited["edited_at"].is_i64());
    let up = wb.expect("message_update").await;
    assert_eq!(up["message"]["content"], "zwei");

    // Delete: b is neither author nor owner (a registered first and owns the space).
    let (s, _) = app.call("DELETE", &format!("{path}/{}", m2["id"].as_str().unwrap()), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT, "space owner may delete");
    let (s, _) = app.call("DELETE", &format!("{path}/{m1_id}"), None, Some(&b)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = app.call("DELETE", &format!("{path}/{m1_id}"), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let del = wb.expect_where("message_delete", |f| f["message_id"] == m1_id.as_str()).await;
    assert_eq!(del["channel_id"], SPACE_TEXT);
    let (_, list) = app.call("GET", &path, None, Some(&b)).await;
    assert!(list.as_array().unwrap().is_empty());

    // READY carries tombstones newer than `since`.
    let mut ws = Ws::connect(addr).await;
    ws.send(json!({ "op": "hello", "protocol": 1, "token": b, "since": 0 })).await;
    let ready = ws.expect("ready").await;
    let ts = ready["tombstones"].as_array().unwrap();
    assert_eq!(ts.len(), 2);
    assert!(ts.iter().any(|t| t["message_id"] == m1_id.as_str() && t["channel_id"] == SPACE_TEXT && t["deleted_at"].is_i64()));
    let mut ws = Ws::connect(addr).await;
    ws.send(json!({ "op": "hello", "protocol": 1, "token": b, "since": 9_999_999_999_999i64 })).await;
    assert!(ws.expect("ready").await["tombstones"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn messages_are_purged_after_seven_days() {
    let app = TestApp::new().await;
    let (_, a) = app.user("oldtimer").await;
    let path = format!("/channels/{SPACE_TEXT}/messages");
    let (_, m) = app.call("POST", &path, Some(json!({ "content": "alt" })), Some(&a)).await;
    sqlx::query("UPDATE messages SET created_at = created_at - 8 * 86400000 WHERE id = ?")
        .bind(m["id"].as_str().unwrap())
        .execute(&app.state.db)
        .await
        .unwrap();
    let (_, list) = app.call("GET", &path, None, Some(&a)).await;
    assert!(list.as_array().unwrap().is_empty(), "expired messages are never served");
    lumen_gateway::db::cleanup(&app.state.db).await.unwrap();
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM messages").fetch_one(&app.state.db).await.unwrap();
    assert_eq!(n, 0);
}

#[tokio::test]
async fn reactions_toggle_and_broadcast() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a_id, a) = app.user("reactor").await;
    let (b_id, b) = app.user("reactor2").await;
    let path = format!("/channels/{SPACE_TEXT}/messages");
    let (_, m) = app.call("POST", &path, Some(json!({ "content": "react to me" })), Some(&a)).await;
    let mid = m["id"].as_str().unwrap();
    let thumbs = "%F0%9F%91%8D"; // 👍
    let (mut wa, _) = Ws::identify(addr, &a).await;

    let (s, _) = app.call("PUT", &format!("{path}/{mid}/reactions/{thumbs}"), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = app.call("PUT", &format!("{path}/{mid}/reactions/{thumbs}"), None, Some(&b)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let up = wa.expect("reaction_update").await;
    assert_eq!(up["reactions"], json!([{ "emoji": "👍", "user_ids": [a_id] }]));
    let up = wa.expect("reaction_update").await;
    assert_eq!(up["reactions"], json!([{ "emoji": "👍", "user_ids": [a_id, b_id] }]));
    assert_eq!(up["message_id"], mid);

    let (_, list) = app.call("GET", &path, None, Some(&a)).await;
    assert_eq!(list[0]["reactions"][0]["user_ids"].as_array().unwrap().len(), 2);

    let (s, _) = app.call("DELETE", &format!("{path}/{mid}/reactions/{thumbs}"), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let up = wa.expect("reaction_update").await;
    assert_eq!(up["reactions"], json!([{ "emoji": "👍", "user_ids": [b_id] }]));

    let (s, _) = app.call("PUT", &format!("{path}/{mid}/reactions/abc"), None, Some(&a)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = app.call("PUT", &format!("{path}/nope/reactions/{thumbs}"), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn friends_flow_and_blocks() {
    let app = TestApp::new().await;
    let addr = app.serve().await;
    let (a_id, a) = app.user("friendA").await;
    let (b_id, b) = app.user("friendB").await;
    let (mut wb, _) = Ws::identify(addr, &b).await;

    let (s, f) = app.call("POST", "/friends", Some(json!({ "username": "FRIENDB" })), Some(&a)).await;
    assert_eq!(s, StatusCode::OK, "{f}");
    assert_eq!(f["kind"], "outgoing");
    assert_eq!(f["user"]["id"], b_id.as_str());
    let up = wb.expect("friend_update").await;
    assert_eq!((up["friend"]["kind"].as_str(), up["friend"]["user"]["id"].as_str()), (Some("incoming"), Some(a_id.as_str())));
    let (_, list) = app.call("GET", "/friends", None, Some(&b)).await;
    assert_eq!(list[0]["kind"], "incoming");

    let (s, _) = app.call("POST", "/friends", Some(json!({ "username": "nobody" })), Some(&a)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app.call("POST", "/friends", Some(json!({ "username": "friendA" })), Some(&a)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = app.call("PUT", &format!("/friends/{b_id}"), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NOT_FOUND, "cannot accept own outgoing request");

    let (s, f) = app.call("PUT", &format!("/friends/{a_id}"), None, Some(&b)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(f["kind"], "friend");
    let (_, list) = app.call("GET", "/friends", None, Some(&a)).await;
    assert_eq!(list[0]["kind"], "friend");

    let (s, _) = app.call("DELETE", &format!("/friends/{b_id}"), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let rm = wb.expect("friend_remove").await;
    assert_eq!(rm["user_id"], a_id.as_str());
    let (_, list) = app.call("GET", "/friends", None, Some(&b)).await;
    assert!(list.as_array().unwrap().is_empty());

    // Mutual requests become a friendship.
    app.call("POST", "/friends", Some(json!({ "username": "friendB" })), Some(&a)).await;
    let (_, f) = app.call("POST", "/friends", Some(json!({ "username": "friendA" })), Some(&b)).await;
    assert_eq!(f["kind"], "friend");

    // Search: prefix, excludes self; blocks hide in both directions and stop DMs/requests.
    let (_, found) = app.call("GET", "/users/search?q=friend", None, Some(&a)).await;
    assert_eq!(found.as_array().unwrap().iter().map(|u| u["id"].clone()).collect::<Vec<_>>(), [json!(b_id)]);
    let (_, found) = app.call("GET", "/users/search?q=fr%25", None, Some(&a)).await;
    assert!(found.as_array().unwrap().is_empty(), "LIKE wildcards are escaped");

    let (s, _) = app.call("PUT", &format!("/blocks/{a_id}"), None, Some(&b)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, list) = app.call("GET", "/friends", None, Some(&b)).await;
    assert_eq!(list[0]["kind"], "blocked");
    let (_, list) = app.call("GET", "/friends", None, Some(&a)).await;
    assert!(list.as_array().unwrap().is_empty());
    let (_, found) = app.call("GET", "/users/search?q=friend", None, Some(&a)).await;
    assert!(found.as_array().unwrap().is_empty());
    let (s, body) = app.call("POST", "/dms", Some(json!({ "user_ids": [b_id] })), Some(&a)).await;
    assert_eq!((s, body["error"].as_str()), (StatusCode::FORBIDDEN, Some("user_blocked")));
    let (s, _) = app.call("POST", "/friends", Some(json!({ "username": "friendB" })), Some(&a)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    let (s, _) = app.call("DELETE", &format!("/blocks/{a_id}"), None, Some(&b)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = app.call("POST", "/dms", Some(json!({ "user_ids": [b_id] })), Some(&a)).await;
    assert_eq!(s, StatusCode::OK);
    let (s, u) = app.call("GET", &format!("/users/{b_id}"), None, Some(&a)).await;
    assert_eq!((s, u["username"].as_str()), (StatusCode::OK, Some("friendB")));
    assert!(u.get("email").is_none());
}

#[tokio::test]
async fn profile_patch_validates_and_null_clears() {
    let app = TestApp::new().await;
    let (_, a) = app.user("profiler").await;
    let (s, me) = app
        .call("PATCH", "/me", Some(json!({ "display_name": " Pro ", "bio": "Hallo", "accent_color": "#8B5CF6" })), Some(&a))
        .await;
    assert_eq!(s, StatusCode::OK, "{me}");
    assert_eq!((me["display_name"].as_str(), me["bio"].as_str()), (Some("Pro"), Some("Hallo")));
    assert_eq!(me["accent_color"], "#8b5cf6");
    assert_eq!(me["email"], "profiler@test.de");
    // Absent fields stay, null clears.
    let (_, me) = app.call("PATCH", "/me", Some(json!({ "bio": null })), Some(&a)).await;
    assert_eq!((me["display_name"].as_str(), &me["bio"]), (Some("Pro"), &Value::Null));
    let (s, _) = app.call("PATCH", "/me", Some(json!({ "bio": "b".repeat(191) })), Some(&a)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = app.call("PATCH", "/me", Some(json!({ "accent_color": "red" })), Some(&a)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (_, me) = app.call("GET", "/me", None, Some(&a)).await;
    assert_eq!(me["display_name"], "Pro");
    assert_eq!(me["avatar_url"], Value::Null);
}

#[tokio::test]
async fn profile_cosmetics_use_allow_lists() {
    let app = TestApp::new().await;
    let (a_id, a) = app.user("decorated").await;
    let (s, me) = app
        .call(
            "PATCH",
            "/me",
            Some(json!({
                "avatar_decoration": "creeper", "profile_effect": "matrixregen", "nameplate": "ender",
                "profile_frame": "pixelrahmen", "name_font": "pixel", "name_effect": "gradient",
                "name_color": "#22C55E", "name_color2": "#0ea5e9", "theme_primary": "#1e1b4b",
                "theme_secondary": "#831843", "pronouns": " sie/ihr "
            })),
            Some(&a),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{me}");
    assert_eq!((me["avatar_decoration"].as_str(), me["name_color"].as_str()), (Some("creeper"), Some("#22c55e")));
    assert_eq!((me["profile_frame"].as_str(), me["pronouns"].as_str()), (Some("pixelrahmen"), Some("sie/ihr")));
    for bad in [
        json!({ "avatar_decoration": "nitro" }),
        json!({ "profile_effect": "../x" }),
        json!({ "name_effect": "blink" }),
        json!({ "name_effect": "fx-welle+gradient" }),
        json!({ "name_effect": "gradient+neon" }),
        json!({ "name_effect": "gradient+fx-welle+fx-neon" }),
        json!({ "theme_primary": "#12345" }),
        json!({ "pronouns": "p".repeat(41) }),
    ] {
        let (s, _) = app.call("PATCH", "/me", Some(bad.clone()), Some(&a)).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{bad}");
    }
    // A color style and a text effect combine.
    let (s, me) = app.call("PATCH", "/me", Some(json!({ "name_effect": "gradient+fx-welle" })), Some(&a)).await;
    assert_eq!((s, me["name_effect"].as_str()), (StatusCode::OK, Some("gradient+fx-welle")));
    // Null and empty clear, absent fields stay.
    let (_, me) = app.call("PATCH", "/me", Some(json!({ "avatar_decoration": null, "nameplate": "" })), Some(&a)).await;
    assert_eq!((&me["avatar_decoration"], &me["nameplate"]), (&Value::Null, &Value::Null));
    assert_eq!(me["profile_effect"], "matrixregen");
    let (_, u) = app.call("GET", &format!("/users/{a_id}"), None, Some(&a)).await;
    assert_eq!((u["name_font"].as_str(), u["theme_secondary"].as_str()), (Some("pixel"), Some("#831843")));
}

#[tokio::test]
async fn media_upload_validates_bytes_and_serves_files() {
    let app = TestApp::new().await;
    let (a_id, a) = app.user("pictured").await;
    let auth = format!("Bearer {a}");

    let (s, _, body) = app
        .raw("PUT", "/me/avatar", &[("authorization", &auth), ("content-type", "image/png")], b"not an image at all".to_vec())
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert!(String::from_utf8_lossy(&body).contains("invalid_image"));
    let (s, _, _) = app.raw("PUT", "/me/avatar", &[("authorization", &auth), ("content-type", "text/plain")], PNG.to_vec()).await;
    assert_eq!(s, StatusCode::UNSUPPORTED_MEDIA_TYPE);
    // No profile picture limit of its own, only the attachment ceiling (100 MB).
    let huge = [PNG, &vec![0u8; 101 * 1024 * 1024]].concat();
    let (s, _, _) = app.raw("PUT", "/me/avatar", &[("authorization", &auth), ("content-type", "image/png")], huge).await;
    assert_eq!(s, StatusCode::PAYLOAD_TOO_LARGE);
    let (s, _, _) = app.raw("PUT", "/me/avatar", &[("content-type", "image/png")], PNG.to_vec()).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);

    let (s, _, body) =
        app.raw("PUT", "/me/avatar", &[("authorization", &auth), ("content-type", "image/png")], PNG.to_vec()).await;
    assert_eq!(s, StatusCode::OK);
    let me: Value = serde_json::from_slice(&body).unwrap();
    let url = me["avatar_url"].as_str().unwrap().to_owned();
    assert_eq!(url, format!("/media/avatars/{a_id}.png?v=1"));

    let (s, headers, body) = app.raw("GET", &url, &[], vec![]).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body, PNG);
    assert_eq!(headers["content-type"], "image/png");
    assert!(headers["cache-control"].to_str().unwrap().contains("max-age"));
    let (s, _, _) = app.raw("GET", "/media/avatars/..%2F..%2Fetc%2Fpasswd", &[], vec![]).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // A GIF banner (animated allowed), then a WebP avatar replacing the PNG.
    let (s, _, body) = app
        .raw("PUT", "/me/banner", &[("authorization", &auth), ("content-type", "image/gif")], b"GIF89a\x01\0\x01\0".to_vec())
        .await;
    assert_eq!(s, StatusCode::OK);
    let me: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(me["banner_url"], format!("/media/banners/{a_id}.gif?v=1"));
    let webp = b"RIFF\x10\0\0\0WEBPVP8 ".to_vec();
    let (_, _, body) = app.raw("PUT", "/me/avatar", &[("authorization", &auth), ("content-type", "image/webp")], webp).await;
    let me: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(me["avatar_url"], format!("/media/avatars/{a_id}.webp?v=2"));
    let (s, _, _) = app.raw("GET", &url, &[], vec![]).await;
    assert_eq!(s, StatusCode::NOT_FOUND, "old file is removed");

    let (s, me) = app.call("DELETE", "/me/avatar", None, Some(&a)).await;
    assert_eq!((s, &me["avatar_url"]), (StatusCode::OK, &Value::Null));
    let _ = std::fs::remove_dir_all(&app.state.config.media_dir);

    // Big pictures and banners go through (the old 8 and 10 MB limits are gone).
    let big = [PNG, &vec![0u8; 12 * 1024 * 1024]].concat();
    for path in ["/me/avatar", "/me/banner"] {
        let (s, _, _) = app.raw("PUT", path, &[("authorization", &auth), ("content-type", "image/png")], big.clone()).await;
        assert_eq!(s, StatusCode::OK, "{path}");
    }
}

#[tokio::test]
async fn password_change_revokes_other_sessions_and_mails() {
    let app = TestApp::new().await;
    let first = app.verified_user("pw@test.de", "pwuser").await;
    let (_, second) = app
        .post("/auth/login", json!({ "email": "pw@test.de", "password": PASSWORD, "device_name": "Handy" }))
        .await;
    let token = second["access_token"].as_str().unwrap();

    let (s, sessions) = app.call("GET", "/me/sessions", None, Some(token)).await;
    assert_eq!(s, StatusCode::OK);
    let sessions = sessions.as_array().unwrap();
    assert_eq!(sessions.len(), 2);
    let current = sessions.iter().find(|s| s["current"] == true).unwrap();
    assert_eq!(current["device_name"], "Handy");

    let (s, body) = app
        .call("POST", "/me/password", Some(json!({ "current_password": "wrong password", "new_password": "a new password!" })), Some(token))
        .await;
    assert_eq!((s, body["error"].as_str()), (StatusCode::FORBIDDEN, Some("invalid_password")));
    let (s, _) = app
        .call("POST", "/me/password", Some(json!({ "current_password": PASSWORD, "new_password": "short" })), Some(token))
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = app
        .call("POST", "/me/password", Some(json!({ "current_password": PASSWORD, "new_password": "a new password!" })), Some(token))
        .await;
    assert_eq!(s, StatusCode::NO_CONTENT);

    let mail = app.mails("password_changed").pop().expect("password_changed mail");
    assert_eq!(mail.to, "pw@test.de");
    assert!(mail.vars["time"].as_str().unwrap().ends_with("Uhr UTC"));
    let (s, _) = app.post("/auth/refresh", json!({ "refresh_token": first["refresh_token"] })).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED, "other session revoked");
    let (s, _) = app.post("/auth/refresh", json!({ "refresh_token": second["refresh_token"] })).await;
    assert_eq!(s, StatusCode::OK, "current session kept");
    let (s, _) = app.post("/auth/login", json!({ "email": "pw@test.de", "password": "a new password!" })).await;
    assert_eq!(s, StatusCode::OK);

    // Revoke one / all others.
    let (_, sessions) = app.call("GET", "/me/sessions", None, Some(token)).await;
    let other = sessions.as_array().unwrap().iter().find(|s| s["current"] == false).unwrap()["id"].as_str().unwrap().to_owned();
    let (s, _) = app.call("DELETE", &format!("/me/sessions/{other}"), None, Some(token)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = app.call("DELETE", &format!("/me/sessions/{other}"), None, Some(token)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    app.post("/auth/login", json!({ "email": "pw@test.de", "password": "a new password!" })).await;
    let (s, _) = app.call("DELETE", "/me/sessions", None, Some(token)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, sessions) = app.call("GET", "/me/sessions", None, Some(token)).await;
    assert_eq!(sessions.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn voice_token_checks_room_access() {
    let mut config = test_config();
    config.livekit = Some(lumen_gateway::config::LiveKitConfig {
        url: "wss://lk.test".into(),
        api_key: "key".into(),
        api_secret: "secret-secret-secret-secret-secret".into(),
    });
    let app = TestApp::with_config(config).await;
    let (a_id, a) = app.user("voicer").await;
    let (b_id, b) = app.user("voicer2").await;
    let (_, c) = app.user("voicer3").await;
    app.call("PATCH", "/me", Some(json!({ "display_name": "Voice Person" })), Some(&a)).await;

    let (s, body) = app.call("POST", "/voice/token", Some(json!({ "room": SPACE_VOICE })), Some(&a)).await;
    assert_eq!(s, StatusCode::OK, "{body}");
    assert_eq!(body["url"], "wss://lk.test");
    let payload = body["token"].as_str().unwrap().split('.').nth(1).unwrap();
    use base64::Engine;
    let claims: Value =
        serde_json::from_slice(&base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(payload).unwrap()).unwrap();
    assert_eq!(claims["sub"], a_id.as_str());
    assert_eq!(claims["name"], "Voice Person");
    assert_eq!(claims["video"]["room"], SPACE_VOICE);

    let (s, _) = app.call("POST", "/voice/token", Some(json!({ "room": SPACE_TEXT })), Some(&a)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = app.call("POST", "/voice/token", Some(json!({ "room": "random-room" })), Some(&a)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (_, dm) = app.call("POST", "/dms", Some(json!({ "user_ids": [b_id] })), Some(&a)).await;
    let dm_id = dm["id"].as_str().unwrap();
    let (s, _) = app.call("POST", "/voice/token", Some(json!({ "room": dm_id })), Some(&b)).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = app.call("POST", "/voice/token", Some(json!({ "room": dm_id })), Some(&c)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn cors_preflight_allows_dev_and_electron_origins() {
    let app = TestApp::new().await;
    for origin in ["http://localhost:5173", "null"] {
        let (s, headers, _) = app
            .raw(
                "OPTIONS",
                "/me",
                &[
                    ("origin", origin),
                    ("access-control-request-method", "PATCH"),
                    ("access-control-request-headers", "authorization,content-type"),
                ],
                vec![],
            )
            .await;
        assert!(s.is_success(), "{origin}: {s}");
        assert_eq!(headers["access-control-allow-origin"], "*");
        let methods = headers["access-control-allow-methods"].to_str().unwrap().to_ascii_uppercase();
        assert!(methods.contains("PATCH") || methods == "*", "{methods}");
        assert!(headers.contains_key("access-control-allow-headers"));
    }
}

#[tokio::test]
async fn distinct_reactions_per_message_are_capped() {
    let app = TestApp::new().await;
    let (_, a) = app.user("reactor").await;
    let path = format!("/channels/{SPACE_TEXT}/messages");
    let (_, m) = app.call("POST", &path, Some(json!({ "content": "react to me" })), Some(&a)).await;
    let mid = m["id"].as_str().unwrap();
    let enc = |i: u32| char::from_u32(0x1F600 + i).unwrap().to_string().bytes().map(|b| format!("%{b:02X}")).collect::<String>();
    for i in 0..20 {
        let (s, _) = app.call("PUT", &format!("{path}/{mid}/reactions/{}", enc(i)), None, Some(&a)).await;
        assert_eq!(s, StatusCode::NO_CONTENT, "reaction {i}");
    }
    let (s, err) = app.call("PUT", &format!("{path}/{mid}/reactions/{}", enc(20)), None, Some(&a)).await;
    assert_eq!((s, err["error"].as_str()), (StatusCode::BAD_REQUEST, Some("too_many_reactions")));
    // Adding an emoji that is already there is not a new distinct reaction.
    let (s, _) = app.call("PUT", &format!("{path}/{mid}/reactions/{}", enc(3)), None, Some(&a)).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn blocked_dm_partner_cannot_edit_old_messages() {
    let app = TestApp::new().await;
    let (a_id, a) = app.user("schreiber").await;
    let (b_id, b) = app.user("blocker").await;
    let (s, dm) = app.call("POST", "/dms", Some(json!({ "user_ids": [b_id] })), Some(&a)).await;
    assert!(s.is_success(), "{dm}");
    let ch = dm["id"].as_str().unwrap().to_owned();
    let (s, m) = app.call("POST", &format!("/channels/{ch}/messages"), Some(json!({ "content": "hallo" })), Some(&a)).await;
    assert_eq!(s, StatusCode::OK, "{m}");
    let mid = m["id"].as_str().unwrap();
    let (s, _) = app.call("PUT", &format!("/blocks/{a_id}"), None, Some(&b)).await;
    assert!(s.is_success());
    let (s, body) =
        app.call("PATCH", &format!("/channels/{ch}/messages/{mid}"), Some(json!({ "content": "neu" })), Some(&a)).await;
    assert_eq!((s, body["error"].as_str()), (StatusCode::FORBIDDEN, Some("user_blocked")));
}
