//! Persistent SQLite queue and the worker that drains it.

use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result};
use lettre::message::Mailbox;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::{Row, SqlitePool};
use tokio::sync::Notify;

use crate::templates::{Rendered, Template};
use crate::transport::{OutgoingMail, Transport};
use crate::validate::mask_email;

/// Delay before retry N (after the N-th failed attempt). After the last entry the job
/// gets one final attempt; if that fails too it is marked failed (6 attempts in total).
pub const BACKOFF_SECS: [i64; 5] = [30, 120, 600, 3600, 6 * 3600];
pub const MAX_ATTEMPTS: i64 = BACKOFF_SECS.len() as i64 + 1;
pub const LOG_RETENTION_SECS: i64 = 7 * 24 * 3600;
const BATCH: i64 = 20;

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub async fn open_db(path: &Path) -> Result<SqlitePool> {
    if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
    }
    let opts = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(Duration::from_secs(5));
    let pool = SqlitePoolOptions::new()
        .max_connections(4)
        .connect_with(opts)
        .await
        .with_context(|| format!("opening {}", path.display()))?;
    sqlx::migrate!("./migrations").run(&pool).await?;
    Ok(pool)
}

/// Shared state of the service (HTTP handlers + worker).
pub struct Mailer {
    pub db: SqlitePool,
    pub transport: Transport,
    pub from: Mailbox,
    pub key: Option<String>,
    /// Wakes the worker right after a job was enqueued.
    pub wake: Notify,
}

impl Mailer {
    pub async fn enqueue(&self, template: Template, to: &str, mail: &Rendered) -> Result<String> {
        let id = uuid::Uuid::now_v7().to_string();
        let ts = now();
        let mut tx = self.db.begin().await?;
        sqlx::query(
            "INSERT INTO jobs (id, template, recipient, subject, body_html, body_text, attempts, next_attempt_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)",
        )
        .bind(&id)
        .bind(template.name())
        .bind(to)
        .bind(&mail.subject)
        .bind(&mail.html)
        .bind(&mail.text)
        .bind(ts)
        .bind(ts)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO send_log (id, template, recipient_masked, status, attempts, created_at, updated_at)
             VALUES (?, ?, ?, 'queued', 0, ?, ?)",
        )
        .bind(&id)
        .bind(template.name())
        .bind(mask_email(to))
        .bind(ts)
        .bind(ts)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.wake.notify_one();
        Ok(id)
    }

    /// Process all due jobs once and prune old log rows. Returns the number of jobs handled.
    pub async fn tick(&self) -> Result<usize> {
        let ts = now();
        sqlx::query("DELETE FROM send_log WHERE updated_at < ?")
            .bind(ts - LOG_RETENTION_SECS)
            .execute(&self.db)
            .await?;

        let rows = sqlx::query(
            "SELECT id, template, recipient, subject, body_html, body_text, attempts
             FROM jobs WHERE next_attempt_at <= ? ORDER BY next_attempt_at LIMIT ?",
        )
        .bind(ts)
        .bind(BATCH)
        .fetch_all(&self.db)
        .await?;

        for row in &rows {
            let id: String = row.get("id");
            let template: String = row.get("template");
            let recipient: String = row.get("recipient");
            let attempts: i64 = row.get::<i64, _>("attempts") + 1;
            let mail = OutgoingMail {
                id: &id,
                to: &recipient,
                subject: row.get("subject"),
                html: row.get("body_html"),
                text: row.get("body_text"),
            };
            match self.transport.send(&self.from, &mail).await {
                Ok(()) => {
                    tracing::info!(%id, %template, to = %mask_email(&recipient), attempts, "mail sent");
                    self.finish(&id, "sent", attempts, None).await?;
                }
                Err(err) => {
                    let msg = format!("{err:#}");
                    if attempts >= MAX_ATTEMPTS {
                        tracing::error!(%id, %template, attempts, error = %msg, "mail failed permanently");
                        self.finish(&id, "failed", attempts, Some(&msg)).await?;
                    } else {
                        let delay = BACKOFF_SECS[(attempts - 1) as usize];
                        tracing::warn!(%id, %template, attempts, retry_in_secs = delay, error = %msg, "mail send failed, will retry");
                        let ts = now();
                        let mut tx = self.db.begin().await?;
                        sqlx::query(
                            "UPDATE jobs SET attempts = ?, next_attempt_at = ? WHERE id = ?",
                        )
                        .bind(attempts)
                        .bind(ts + delay)
                        .bind(&id)
                        .execute(&mut *tx)
                        .await?;
                        sqlx::query("UPDATE send_log SET attempts = ?, last_error = ?, updated_at = ? WHERE id = ?")
                            .bind(attempts)
                            .bind(&msg)
                            .bind(ts)
                            .bind(&id)
                            .execute(&mut *tx)
                            .await?;
                        tx.commit().await?;
                    }
                }
            }
        }
        Ok(rows.len())
    }

    /// Remove the job (and with it the rendered body) and record the final status.
    async fn finish(
        &self,
        id: &str,
        status: &str,
        attempts: i64,
        error: Option<&str>,
    ) -> Result<()> {
        let mut tx = self.db.begin().await?;
        sqlx::query("DELETE FROM jobs WHERE id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE send_log SET status = ?, attempts = ?, last_error = ?, updated_at = ? WHERE id = ?",
        )
        .bind(status)
        .bind(attempts)
        .bind(error)
        .bind(now())
        .bind(id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}

/// Worker loop: runs a tick on every enqueue notification and at least every 10 seconds.
pub async fn run_worker(mailer: Arc<Mailer>) {
    let mut interval = tokio::time::interval(Duration::from_secs(10));
    loop {
        tokio::select! {
            _ = interval.tick() => {}
            _ = mailer.wake.notified() => {}
        }
        if let Err(err) = mailer.tick().await {
            tracing::error!(error = %format!("{err:#}"), "worker tick failed");
        }
    }
}
