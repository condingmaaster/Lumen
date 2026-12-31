use std::{net::SocketAddr, time::Duration};

use lumen_gateway::{AppState, config::Config, db, mail::Mailer, router};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "lumen_gateway=info,tower_http=info".into()),
        )
        .init();

    // reqwest is built without a bundled crypto provider; use ring (pure Rust build, no
    // aws-lc C toolchain). Its missing post-quantum key exchange is irrelevant for the
    // gateway -> lumen-mail hop.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();

    let config = Config::from_env()?;
    let addr = config.bind;
    let pool = db::connect(&config.db_path).await?;
    let mailer = Mailer::from_config(&config)?;
    let state = AppState::new(config, pool, mailer)?;

    // Uploads create their folders on demand; one that can't be created (a media folder owned by root) only
    // shows later as "Etwas ist schiefgelaufen" on every upload. Say so right at the start instead.
    for sub in ["avatars", "banners", "attachments", "attachments/partial", "sounds", "emojis", "stickers"] {
        let path = state.config.media_dir.join(sub);
        if let Err(e) = std::fs::create_dir_all(&path) {
            tracing::error!("media folder {} is not writable ({e}): uploads there fail until it belongs to the gateway's user", path.display());
        }
    }

    // Housekeeping: hourly, drop expired sessions/tokens and stale unverified accounts; every five
    // minutes, delete attachment files that are due (large files expire after 24 h to the minute).
    let cleanup_db = state.db.clone();
    let media_dir = state.config.media_dir.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(5 * 60));
        let mut round: u64 = 0;
        loop {
            tick.tick().await;
            if round.is_multiple_of(12)
                && let Err(e) = db::cleanup(&cleanup_db).await
            {
                tracing::warn!("database cleanup failed: {e}");
            }
            round += 1;
            if let Err(e) = lumen_gateway::attachments::purge(&cleanup_db, &media_dir).await {
                tracing::warn!("attachment cleanup failed: {e}");
            }
        }
    });

    // Discord #updates -> Lumen mirror (only when LUMEN_DISCORD_BOT_TOKEN/LUMEN_DISCORD_MIRRORS are set).
    lumen_gateway::discord_mirror::spawn(state.clone());

    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!("Lumen gateway listening on http://{addr}");
    axum::serve(listener, router(state).into_make_service_with_connect_info::<SocketAddr>()).await?;
    Ok(())
}
