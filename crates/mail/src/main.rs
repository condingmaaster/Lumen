use anyhow::Result;
use lumen_mail::config::{Config, TransportConfig};
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let cfg = Config::from_env()?;
    if cfg.key.is_none() {
        tracing::warn!("LUMEN_MAIL_KEY is not set: every /send request will be rejected");
    }
    match &cfg.transport {
        TransportConfig::File { outbox } => {
            tracing::info!(outbox = %outbox.display(), "using file transport (no mails leave this machine)")
        }
        TransportConfig::Smtp {
            host, port, tls, ..
        } => {
            tracing::info!(%host, port, ?tls, "using smtp transport")
        }
    }

    let mailer = lumen_mail::build(&cfg).await?;
    tokio::spawn(lumen_mail::queue::run_worker(mailer.clone()));

    let listener = tokio::net::TcpListener::bind(cfg.bind).await?;
    tracing::info!(bind = %cfg.bind, "lumen-mail listening");
    axum::serve(listener, lumen_mail::api::router(mailer))
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
