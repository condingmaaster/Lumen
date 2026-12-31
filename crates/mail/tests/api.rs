//! End-to-end: POST /send through the router, then one worker tick with the file transport.

use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use lumen_mail::config::{Config, TransportConfig};
use serde_json::{Value, json};
use sqlx::Row;
use tower::ServiceExt;

const KEY: &str = "test-key-123";

async fn setup(
    dir: &std::path::Path,
    key: Option<&str>,
) -> std::sync::Arc<lumen_mail::queue::Mailer> {
    let cfg = Config {
        bind: "127.0.0.1:0".parse().unwrap(),
        key: key.map(str::to_owned),
        db_path: dir.join("db/mail.db"),
        from: "Lumen <lumen@lumen.cousinsmp.de>".into(),
        transport: TransportConfig::File {
            outbox: dir.join("outbox"),
        },
    };
    lumen_mail::build(&cfg).await.unwrap()
}

fn send_req(key: Option<&str>, body: Value) -> Request<Body> {
    let mut b = Request::post("/send").header("content-type", "application/json");
    if let Some(k) = key {
        b = b.header("X-Lumen-Mail-Key", k);
    }
    b.body(Body::from(body.to_string())).unwrap()
}

async fn json_body(resp: axum::response::Response) -> Value {
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap()
}

fn verify_body() -> Value {
    json!({
        "template": "verify_email",
        "to": "jona@gmail.com",
        "vars": { "username": "jona", "link": "https://lumen.example/verify?token=abc" }
    })
}

#[tokio::test]
async fn enqueue_and_send_via_file_transport() {
    let dir = tempfile::tempdir().unwrap();
    let mailer = setup(dir.path(), Some(KEY)).await;
    let app = lumen_mail::api::router(mailer.clone());

    let resp = app
        .clone()
        .oneshot(Request::get("/health").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(json_body(resp).await, json!({"status": "ok"}));

    let resp = app
        .clone()
        .oneshot(send_req(Some(KEY), verify_body()))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);
    let id = json_body(resp).await["id"].as_str().unwrap().to_owned();

    assert_eq!(mailer.tick().await.unwrap(), 1);

    let eml = std::fs::read_to_string(dir.path().join("outbox").join(format!("{id}.eml"))).unwrap();
    assert!(eml.contains("To: jona@gmail.com"));
    assert!(eml.contains("multipart/alternative"));
    assert!(eml.contains(&format!("Message-ID: <{id}@lumen.cousinsmp.de>")));
    assert!(eml.contains("text/html"));

    let jobs: i64 = sqlx::query("SELECT COUNT(*) AS n FROM jobs")
        .fetch_one(&mailer.db)
        .await
        .unwrap()
        .get("n");
    assert_eq!(jobs, 0, "job row must be deleted after sending");
    let row = sqlx::query("SELECT status, recipient_masked, attempts FROM send_log WHERE id = ?")
        .bind(&id)
        .fetch_one(&mailer.db)
        .await
        .unwrap();
    assert_eq!(row.get::<String, _>("status"), "sent");
    assert_eq!(row.get::<String, _>("recipient_masked"), "j***@gmail.com");
    assert_eq!(row.get::<i64, _>("attempts"), 1);

    // Nothing left to do.
    assert_eq!(mailer.tick().await.unwrap(), 0);
}

#[tokio::test]
async fn rejects_bad_key_and_bad_input() {
    let dir = tempfile::tempdir().unwrap();
    let app = lumen_mail::api::router(setup(dir.path(), Some(KEY)).await);

    for key in [None, Some("wrong"), Some("test-key-1234")] {
        let resp = app
            .clone()
            .oneshot(send_req(key, verify_body()))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }

    let mut body = verify_body();
    body["template"] = json!("nope");
    let resp = app
        .clone()
        .oneshot(send_req(Some(KEY), body))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    assert_eq!(json_body(resp).await["error"], "unknown_template");

    let mut body = verify_body();
    body["vars"] = json!({ "username": "jona" });
    let resp = app
        .clone()
        .oneshot(send_req(Some(KEY), body))
        .await
        .unwrap();
    assert_eq!(json_body(resp).await["error"], "missing_var");

    let resp = app
        .clone()
        .oneshot(
            Request::post("/send")
                .header("X-Lumen-Mail-Key", KEY)
                .header("content-type", "application/json")
                .body(Body::from("{oops"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    assert_eq!(json_body(resp).await["error"], "invalid_json");
}

#[tokio::test]
async fn unset_key_rejects_everything() {
    let dir = tempfile::tempdir().unwrap();
    let app = lumen_mail::api::router(setup(dir.path(), None).await);
    let resp = app
        .oneshot(send_req(Some(""), verify_body()))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn failed_send_is_retried_later() {
    let dir = tempfile::tempdir().unwrap();
    let mailer = setup(dir.path(), Some(KEY)).await;
    let app = lumen_mail::api::router(mailer.clone());
    // Make the outbox unwritable by replacing it with a plain file.
    std::fs::remove_dir(dir.path().join("outbox")).unwrap();
    std::fs::write(dir.path().join("outbox"), b"").unwrap();

    let resp = app
        .oneshot(send_req(Some(KEY), verify_body()))
        .await
        .unwrap();
    let id = json_body(resp).await["id"].as_str().unwrap().to_owned();
    assert_eq!(mailer.tick().await.unwrap(), 1);

    let row = sqlx::query("SELECT attempts, next_attempt_at FROM jobs WHERE id = ?")
        .bind(&id)
        .fetch_one(&mailer.db)
        .await
        .unwrap();
    assert_eq!(row.get::<i64, _>("attempts"), 1);
    assert!(row.get::<i64, _>("next_attempt_at") >= lumen_mail::queue::now() + 25);
    let log = sqlx::query("SELECT status, last_error FROM send_log WHERE id = ?")
        .bind(&id)
        .fetch_one(&mailer.db)
        .await
        .unwrap();
    assert_eq!(log.get::<String, _>("status"), "queued");
    assert!(log.get::<Option<String>, _>("last_error").is_some());
    // Not due yet.
    assert_eq!(mailer.tick().await.unwrap(), 0);
}
