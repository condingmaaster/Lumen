//! Client for the separate lumen-mail service (`POST /send`).
//!
//! Sending is fire-and-forget: lumen-mail has its own retry queue, so a failed hand-off
//! is only logged.

use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use serde::Serialize;
use serde_json::Value;

use crate::config::Config;

#[derive(Debug, Clone, Serialize)]
pub struct MailJob {
    pub template: &'static str,
    pub to: String,
    pub locale: &'static str,
    pub vars: Value,
}

enum Transport {
    Http { client: reqwest::Client, url: String, key: String },
    /// No mail service configured; jobs are dropped (and logged in dev).
    Disabled,
    /// Test hook: jobs are collected in memory.
    Capture(Arc<Mutex<Vec<MailJob>>>),
}

pub struct Mailer {
    transport: Transport,
    /// Log mail links at info level so development works without lumen-mail.
    log_links: bool,
}

impl Mailer {
    pub fn from_config(config: &Config) -> anyhow::Result<Self> {
        let transport = match &config.mail {
            Some(m) => Transport::Http {
                client: reqwest::Client::builder().timeout(Duration::from_secs(10)).build()?,
                url: format!("{}/send", m.url),
                key: m.key.clone(),
            },
            None => Transport::Disabled,
        };
        Ok(Self { transport, log_links: config.dev })
    }

    /// A mailer that records jobs instead of sending them (for tests).
    pub fn capturing() -> (Self, Arc<Mutex<Vec<MailJob>>>) {
        let outbox = Arc::new(Mutex::new(Vec::new()));
        (Self { transport: Transport::Capture(outbox.clone()), log_links: false }, outbox)
    }

    pub fn send(&self, template: &'static str, to: &str, vars: Value) {
        let job = MailJob { template, to: to.to_owned(), locale: "de", vars };
        if self.log_links {
            match job.vars.get("link").and_then(Value::as_str) {
                Some(link) => tracing::info!(template, to, "mail link: {link}"),
                None => tracing::info!(template, to, "mail queued"),
            }
        }
        match &self.transport {
            Transport::Http { client, url, key } => {
                let req = client.post(url).header("X-Lumen-Mail-Key", key).json(&job);
                tokio::spawn(async move {
                    match req.send().await {
                        Ok(res) if res.status().is_success() => {}
                        Ok(res) => {
                            let status = res.status();
                            let body: String = res.text().await.unwrap_or_default().chars().take(300).collect();
                            tracing::warn!(template = job.template, "lumen-mail rejected job: {status} {body}");
                        }
                        Err(e) => tracing::warn!(template = job.template, "lumen-mail unreachable: {e}"),
                    }
                });
            }
            Transport::Disabled => {
                tracing::debug!(template, "mail service not configured; dropping mail");
            }
            Transport::Capture(outbox) => outbox.lock().unwrap_or_else(|e| e.into_inner()).push(job),
        }
    }
}

/// Formats unix milliseconds as German UTC time for mail templates, e.g. "27.12.2026, 15:42 Uhr UTC".
pub fn format_time_de(unix_ms: i64) -> String {
    let secs = unix_ms.div_euclid(1000);
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Civil-from-days (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{day:02}.{month:02}.{year}, {:02}:{:02} Uhr UTC", rem / 3600, rem % 3600 / 60)
}

#[cfg(test)]
mod tests {
    use super::format_time_de;

    #[test]
    fn german_time() {
        assert_eq!(format_time_de(0), "01.01.1970, 00:00 Uhr UTC");
        // 2026-12-27T15:42:00Z
        assert_eq!(format_time_de(1_798_386_120_000), "27.12.2026, 15:42 Uhr UTC");
        // Leap day 2024-02-29T23:59:00Z
        assert_eq!(format_time_de(1_709_251_140_000), "29.02.2024, 23:59 Uhr UTC");
    }
}
