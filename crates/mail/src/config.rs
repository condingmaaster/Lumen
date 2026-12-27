//! Configuration from environment variables.

use std::env;
use std::net::SocketAddr;
use std::path::PathBuf;

use anyhow::{Context, Result, bail};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SmtpTls {
    StartTls,
    Tls,
    None,
}

#[derive(Debug, Clone)]
pub enum TransportConfig {
    Smtp {
        host: String,
        port: u16,
        user: Option<String>,
        password: Option<String>,
        tls: SmtpTls,
    },
    File {
        outbox: PathBuf,
    },
}

#[derive(Debug, Clone)]
pub struct Config {
    pub bind: SocketAddr,
    /// Shared secret the gateway sends in `X-Lumen-Mail-Key`. `None` rejects every request.
    pub key: Option<String>,
    pub db_path: PathBuf,
    pub from: String,
    pub transport: TransportConfig,
}

fn var(name: &str) -> Option<String> {
    env::var(name).ok().filter(|v| !v.trim().is_empty())
}

impl Config {
    pub fn from_env() -> Result<Self> {
        let bind = var("LUMEN_MAIL_BIND")
            .unwrap_or_else(|| "127.0.0.1:8741".into())
            .parse()
            .context("LUMEN_MAIL_BIND is not a valid socket address")?;
        let transport = match var("LUMEN_MAIL_TRANSPORT").as_deref().unwrap_or("file") {
            "file" => TransportConfig::File {
                outbox: var("LUMEN_MAIL_OUTBOX")
                    .unwrap_or_else(|| "data/outbox".into())
                    .into(),
            },
            "smtp" => TransportConfig::Smtp {
                host: var("SMTP_HOST").context("SMTP_HOST is required for the smtp transport")?,
                port: var("SMTP_PORT")
                    .map(|p| p.parse())
                    .transpose()
                    .context("SMTP_PORT is not a number")?
                    .unwrap_or(587),
                user: var("SMTP_USER"),
                password: var("SMTP_PASSWORD"),
                tls: match var("SMTP_TLS").as_deref().unwrap_or("starttls") {
                    "starttls" => SmtpTls::StartTls,
                    "tls" => SmtpTls::Tls,
                    "none" => SmtpTls::None,
                    other => bail!("SMTP_TLS must be starttls, tls or none (got '{other}')"),
                },
            },
            other => bail!("LUMEN_MAIL_TRANSPORT must be smtp or file (got '{other}')"),
        };
        Ok(Self {
            bind,
            key: var("LUMEN_MAIL_KEY"),
            db_path: var("LUMEN_MAIL_DB")
                .unwrap_or_else(|| "data/mail.db".into())
                .into(),
            from: var("LUMEN_MAIL_FROM").unwrap_or_else(|| "Lumen <lumen@lumen.cousinsmp.de>".into()),
            transport,
        })
    }
}
