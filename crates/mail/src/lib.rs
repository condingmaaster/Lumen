//! Lumen Mail: small standalone mail service. The gateway posts mail jobs over
//! localhost HTTP; jobs are queued in SQLite and sent with retries.

pub mod api;
pub mod config;
pub mod queue;
pub mod templates;
pub mod transport;
pub mod validate;

use std::sync::Arc;

use anyhow::{Context, Result};

use crate::config::Config;
use crate::queue::Mailer;
use crate::transport::Transport;

/// Build the shared service state from a config (opens DB, runs migrations, sets up transport).
pub async fn build(cfg: &Config) -> Result<Arc<Mailer>> {
    let db = queue::open_db(&cfg.db_path).await?;
    let transport = Transport::from_config(&cfg.transport)?;
    let from = cfg
        .from
        .parse()
        .with_context(|| format!("LUMEN_MAIL_FROM '{}' is not a valid mailbox", cfg.from))?;
    Ok(Arc::new(Mailer {
        db,
        transport,
        from,
        key: cfg.key.clone(),
        wake: tokio::sync::Notify::new(),
    }))
}
