//! HTTP API: `POST /send`, `GET /health`.

use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::rejection::JsonRejection;
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;
use subtle::ConstantTimeEq;

use crate::queue::Mailer;
use crate::templates;
use crate::validate::validate;

pub const KEY_HEADER: &str = "x-lumen-mail-key";

#[derive(Debug, Deserialize)]
pub struct SendRequest {
    pub template: String,
    pub to: String,
    #[serde(default)]
    pub locale: Option<String>,
    #[serde(default)]
    pub vars: HashMap<String, String>,
}

pub fn router(mailer: Arc<Mailer>) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/send", post(send))
        .layer(DefaultBodyLimit::max(64 * 1024))
        .with_state(mailer)
}

fn error(status: StatusCode, code: &str, message: impl Into<String>) -> Response {
    (
        status,
        Json(json!({ "error": code, "message": message.into() })),
    )
        .into_response()
}

async fn health() -> Json<serde_json::Value> {
    Json(json!({ "status": "ok" }))
}

fn authorized(mailer: &Mailer, headers: &HeaderMap) -> bool {
    let Some(expected) = mailer.key.as_deref() else {
        return false;
    };
    let Some(given) = headers.get(KEY_HEADER) else {
        return false;
    };
    given.as_bytes().ct_eq(expected.as_bytes()).into()
}

async fn send(
    State(mailer): State<Arc<Mailer>>,
    headers: HeaderMap,
    body: Result<Json<SendRequest>, JsonRejection>,
) -> Response {
    if !authorized(&mailer, &headers) {
        return error(
            StatusCode::UNAUTHORIZED,
            "unauthorized",
            "missing or invalid X-Lumen-Mail-Key",
        );
    }
    let Json(req) = match body {
        Ok(b) => b,
        Err(rej) => return error(StatusCode::BAD_REQUEST, "invalid_json", rej.body_text()),
    };
    let valid = match validate(&req.template, &req.to, req.locale.as_deref(), req.vars) {
        Ok(v) => v,
        Err(e) => return error(StatusCode::BAD_REQUEST, e.code, e.message),
    };
    let rendered = match templates::render(valid.template, valid.locale, &valid.vars) {
        Ok(r) => r,
        Err(e) => {
            tracing::error!(error = %e, "template rendering failed");
            return error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal",
                "rendering failed",
            );
        }
    };
    match mailer
        .enqueue(valid.template, valid.to.as_ref(), &rendered)
        .await
    {
        Ok(id) => (StatusCode::ACCEPTED, Json(json!({ "id": id }))).into_response(),
        Err(e) => {
            tracing::error!(error = %format!("{e:#}"), "enqueue failed");
            error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal",
                "could not enqueue mail",
            )
        }
    }
}
