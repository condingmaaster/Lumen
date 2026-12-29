//! Shared test harness: in-memory SQLite, captured mails, cheap argon2 params.

#![allow(dead_code)]

use std::sync::{Arc, Mutex};

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use http_body_util::BodyExt;
use lumen_gateway::{
    AppState,
    config::Config,
    db,
    mail::{MailJob, Mailer},
    router,
};
use serde_json::Value;
use tower::ServiceExt;

pub const PASSWORD: &str = "correct horse battery";

pub struct TestApp {
    pub state: Arc<AppState>,
    pub outbox: Arc<Mutex<Vec<MailJob>>>,
    pub router: Router,
}

pub fn test_config() -> Config {
    Config {
        bind: "127.0.0.1:0".parse().unwrap(),
        dev: false,
        db_path: ":memory:".into(),
        jwt_secret: b"test-secret-test-secret-test-secret!".to_vec(),
        public_url: "https://lumen.test".into(),
        mail: None,
        trust_proxy: false,
        livekit: None,
        discord: None,
        discord_mirror: None,
        insecure_dev_tokens: false,
        argon2_params: argon2::Params::new(8, 1, 1, None).unwrap(),
        media_dir: std::env::temp_dir().join(format!("lumen-test-media-{}", uuid::Uuid::now_v7())),
        web_dir: None,
        site_dir: None,
        voice_grace: std::time::Duration::from_millis(300),
        ring_timeout: std::time::Duration::from_millis(300),
        receipt_interval: std::time::Duration::from_millis(300),
        // No disk reserve: tests must pass on machines with little free space.
        large_files: lumen_gateway::config::LargeFileConfig { disk_reserve_bytes: 0, ..Default::default() },
        bridge_token: None,
        bridge_ttl: std::time::Duration::from_millis(400),
    }
}

impl TestApp {
    pub async fn new() -> Self {
        Self::with_config(test_config()).await
    }

    pub async fn with_config(config: Config) -> Self {
        let pool = db::connect_in_memory().await.unwrap();
        let (mailer, outbox) = Mailer::capturing();
        let state = AppState::new(config, pool, mailer).unwrap();
        let router = router(state.clone());
        Self { state, outbox, router }
    }

    pub async fn call(&self, method: &str, path: &str, body: Option<Value>, bearer: Option<&str>) -> (StatusCode, Value) {
        let mut req = Request::builder().method(method).uri(path);
        if let Some(t) = bearer {
            req = req.header(header::AUTHORIZATION, format!("Bearer {t}"));
        }
        let req = match body {
            Some(b) => req.header(header::CONTENT_TYPE, "application/json").body(Body::from(b.to_string())),
            None => req.body(Body::empty()),
        }
        .unwrap();
        let res = self.router.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        let json = if bytes.is_empty() { Value::Null } else { serde_json::from_slice(&bytes).unwrap() };
        (status, json)
    }

    pub async fn post(&self, path: &str, body: Value) -> (StatusCode, Value) {
        self.call("POST", path, Some(body), None).await
    }

    /// Mails sent so far with the given template.
    pub fn mails(&self, template: &str) -> Vec<MailJob> {
        self.outbox.lock().unwrap().iter().filter(|m| m.template == template).cloned().collect()
    }

    /// Token from the `link` of the most recent mail with this template.
    pub fn last_token(&self, template: &str) -> String {
        let mail = self.mails(template).pop().unwrap_or_else(|| panic!("no {template} mail sent"));
        let link = mail.vars["link"].as_str().unwrap().to_owned();
        link.split("token=").nth(1).unwrap().to_owned()
    }

    /// Registers and verifies an account; returns the verify (login) response.
    pub async fn verified_user(&self, email: &str, username: &str) -> Value {
        let (s, _) = self
            .post("/auth/register", serde_json::json!({ "email": email, "username": username, "password": PASSWORD }))
            .await;
        assert_eq!(s, StatusCode::CREATED);
        let token = self.last_token("verify_email");
        let (s, body) = self.post("/auth/verify", serde_json::json!({ "token": token })).await;
        assert_eq!(s, StatusCode::OK, "{body}");
        body
    }
}

impl TestApp {
    /// A request with an arbitrary body and extra headers; returns status, headers and raw body.
    pub async fn raw(
        &self,
        method: &str,
        path: &str,
        headers: &[(&str, &str)],
        body: Vec<u8>,
    ) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
        let mut req = Request::builder().method(method).uri(path);
        for (k, v) in headers {
            req = req.header(*k, *v);
        }
        let res = self.router.clone().oneshot(req.body(Body::from(body)).unwrap()).await.unwrap();
        let status = res.status();
        let headers = res.headers().clone();
        let bytes = res.into_body().collect().await.unwrap().to_bytes().to_vec();
        (status, headers, bytes)
    }

    /// Registers + verifies a user; returns `(user_id, access_token)`.
    pub async fn user(&self, username: &str) -> (String, String) {
        let login = self.verified_user(&format!("{}@test.de", username.to_lowercase()), username).await;
        (login["user"]["id"].as_str().unwrap().to_owned(), login["access_token"].as_str().unwrap().to_owned())
    }

    /// Serves the router on a random local port (for WebSocket tests).
    pub async fn serve(&self) -> std::net::SocketAddr {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let router = self.router.clone();
        tokio::spawn(async move {
            axum::serve(listener, router.into_make_service_with_connect_info::<std::net::SocketAddr>())
                .await
                .unwrap();
        });
        addr
    }
}

pub const SPACE_TEXT: &str = "0190a000-0000-7000-8000-000000000002";
pub const SPACE_TEXT_2: &str = "0190a000-0000-7000-8000-000000000003";
pub const SPACE_VOICE: &str = "0190a000-0000-7000-8000-000000000020";
pub const SPACE_VOICE_2: &str = "0190a000-0000-7000-8000-000000000021";

type WsStream = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// A JSON-frame WebSocket test client.
pub struct Ws {
    pub ws: WsStream,
}

impl Ws {
    pub async fn connect(addr: std::net::SocketAddr) -> Self {
        let (ws, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/ws")).await.unwrap();
        Self { ws }
    }

    /// Connects, sends hello and returns the client plus the READY frame.
    pub async fn identify(addr: std::net::SocketAddr, token: &str) -> (Self, Value) {
        let mut ws = Self::connect(addr).await;
        ws.send(serde_json::json!({ "op": "hello", "protocol": 1, "token": token })).await;
        let ready = ws.recv().await;
        assert_eq!(ready["op"], "ready", "{ready}");
        (ws, ready)
    }

    pub async fn send(&mut self, v: Value) {
        use futures_util::SinkExt;
        self.ws.send(tokio_tungstenite::tungstenite::Message::text(v.to_string())).await.unwrap();
    }

    /// Next text frame (fails after 3 s).
    pub async fn recv(&mut self) -> Value {
        use futures_util::StreamExt;
        loop {
            let msg = tokio::time::timeout(std::time::Duration::from_secs(3), self.ws.next())
                .await
                .expect("timed out waiting for a frame")
                .expect("connection closed")
                .unwrap();
            if let tokio_tungstenite::tungstenite::Message::Text(t) = msg {
                return serde_json::from_str(&t).unwrap();
            }
        }
    }

    /// Skips frames until one with this `op` arrives.
    pub async fn expect(&mut self, op: &str) -> Value {
        loop {
            let f = self.recv().await;
            if f["op"] == op {
                return f;
            }
        }
    }

    /// Skips frames until one with this `op` matching `pred` arrives.
    pub async fn expect_where(&mut self, op: &str, pred: impl Fn(&Value) -> bool) -> Value {
        loop {
            let f = self.recv().await;
            if f["op"] == op && pred(&f) {
                return f;
            }
        }
    }

    /// Asserts that no frame with this `op` arrives within `ms`.
    pub async fn expect_none(&mut self, op: &str, ms: u64) {
        use futures_util::StreamExt;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_millis(ms);
        loop {
            match tokio::time::timeout_at(deadline, self.ws.next()).await {
                Err(_) => return,
                Ok(Some(Ok(tokio_tungstenite::tungstenite::Message::Text(t)))) => {
                    let v: Value = serde_json::from_str(&t).unwrap();
                    assert_ne!(v["op"], op, "unexpected frame {v}");
                }
                Ok(Some(Ok(_))) => {}
                Ok(_) => return,
            }
        }
    }

    pub async fn close(mut self) {
        let _ = self.ws.close(None).await;
    }
}
