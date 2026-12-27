//! SQLite connection setup, migrations and housekeeping.

use std::{path::Path, str::FromStr, time::Duration};

use anyhow::Context;
use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions},
};

use crate::now_millis;

/// Unverified accounts are deleted after this long, freeing their email and username.
const UNVERIFIED_ACCOUNT_TTL_MS: i64 = 7 * 24 * 60 * 60 * 1000;

/// Opens (creating if needed) the database file and runs pending migrations.
pub async fn connect(path: &Path) -> anyhow::Result<SqlitePool> {
    if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir).with_context(|| format!("cannot create {}", dir.display()))?;
    }
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(5));
    let pool = SqlitePoolOptions::new()
        .max_connections(4)
        .connect_with(options)
        .await
        .with_context(|| format!("cannot open database {}", path.display()))?;
    migrate(&pool).await?;
    Ok(pool)
}

/// A private in-memory database (single connection, so all queries see the same data).
pub async fn connect_in_memory() -> anyhow::Result<SqlitePool> {
    let options = SqliteConnectOptions::from_str("sqlite::memory:")?.foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .min_connections(1)
        .idle_timeout(None)
        .max_lifetime(None)
        .connect_with(options)
        .await?;
    migrate(&pool).await?;
    Ok(pool)
}

async fn migrate(pool: &SqlitePool) -> anyhow::Result<()> {
    sqlx::migrate!("./migrations").run(pool).await.context("database migration failed")?;
    crate::spaces::ensure_default_space(pool).await.context("seeding the default space failed")
}

pub async fn cleanup(pool: &SqlitePool) -> anyhow::Result<()> {
    let now = now_millis();
    sqlx::query("DELETE FROM sessions WHERE expires_at <= ?").bind(now).execute(pool).await?;
    sqlx::query("DELETE FROM one_time_tokens WHERE expires_at <= ? OR used_at IS NOT NULL")
        .bind(now)
        .execute(pool)
        .await?;
    sqlx::query("DELETE FROM users WHERE email_verified_at IS NULL AND created_at <= ?")
        .bind(now - UNVERIFIED_ACCOUNT_TTL_MS)
        .execute(pool)
        .await?;
    crate::messages::purge(pool).await?;
    crate::spaces::ensure_default_space(pool).await?;
    Ok(())
}
