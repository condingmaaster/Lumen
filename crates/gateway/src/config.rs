use std::{net::SocketAddr, path::PathBuf, time::Duration};

use anyhow::{Context, bail};

/// Runtime configuration, read from environment variables (see `.env.example`).
pub struct Config {
    pub bind: SocketAddr,
    /// `LUMEN_DEV=1`: development conveniences (generated JWT secret, mail links in the log).
    pub dev: bool,
    pub db_path: PathBuf,
    /// HS256 secret for access tokens.
    pub jwt_secret: Vec<u8>,
    /// Base URL of the web client, used to build links in mails.
    pub public_url: String,
    pub mail: Option<MailConfig>,
    /// Honor `CF-Connecting-IP` (only when running behind cloudflared).
    pub trust_proxy: bool,
    pub livekit: Option<LiveKitConfig>,
    /// "Login with Discord" (`DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_REDIRECT_URI`).
    pub discord: Option<DiscordConfig>,
    /// Discord -> Lumen channel mirror (`LUMEN_DISCORD_BOT_TOKEN`, `LUMEN_DISCORD_MIRRORS`, ...).
    pub discord_mirror: Option<DiscordMirrorConfig>,
    /// Dev only (requires `dev`): hand out voice tokens without login. Never enable in production.
    pub insecure_dev_tokens: bool,
    /// Argon2id cost. Production uses the OWASP recommendation; tests use cheap params.
    pub argon2_params: argon2::Params,
    /// Avatars and banners live in `<media_dir>/{avatars,banners}/<user_id>.<ext>` (`LUMEN_MEDIA_DIR`).
    pub media_dir: PathBuf,
    /// Built web client (`LUMEN_WEB_DIR`, e.g. apps/client/dist built with base /app/): served under
    /// /app with index.html as the SPA fallback (/app/verify, /app/reset). Unset: no web client.
    pub web_dir: Option<PathBuf>,
    /// Static landing page (`LUMEN_SITE_DIR`, e.g. apps/website): served for every other path no API
    /// route matches; unknown paths are 404. Unset: nothing at /.
    pub site_dir: Option<PathBuf>,
    /// How long a voice state survives after the user's last socket closed (reconnect keeps it).
    pub voice_grace: Duration,
    /// How long a DM call rings before the ringing list is cleared.
    pub ring_timeout: Duration,
    /// Read receipts of one user in one DM are broadcast at most this often (later marks are coalesced).
    pub receipt_interval: Duration,
    /// Large files (chunked uploads above the normal attachment cap): see [`LargeFileConfig`].
    pub large_files: LargeFileConfig,
    /// `LUMEN_BRIDGE_TOKEN`: shared secret of the voice bridge hub (integrations/voice-bridge), which
    /// reports who is in its Discord channel / Minecraft group (`POST /bridge/voice`). Unset: endpoint off.
    pub bridge_token: Option<String>,
    /// Bridge members not reported again within this time disappear (the hub resends every 30 s).
    pub bridge_ttl: Duration,
}

/// Limits for large files. Each can be set by an environment variable; the defaults suit a server
/// with a few dozen GB free.
#[derive(Clone, Debug)]
pub struct LargeFileConfig {
    /// `LUMEN_LARGE_MAX_FILE_MB` (default 5120 = 5 GB): biggest single large file.
    pub max_file_bytes: i64,
    /// `LUMEN_LARGE_MAX_FILES` (default 3): large files of one user stored at once (incl. uploads in progress).
    pub max_files_per_user: i64,
    /// `LUMEN_LARGE_DAILY_MB` (default 10240 = 10 GB): large-file bytes one user may upload per rolling
    /// 24 hours. Deleting a file does not refund it.
    pub daily_bytes_per_user: i64,
    /// `LUMEN_LARGE_DISK_RESERVE_MB` (default 5120 = 5 GB): uploads are refused when the free space on
    /// the media disk would drop below this (checked at start and for every chunk).
    pub disk_reserve_bytes: i64,
    /// `LUMEN_LARGE_TTL_HOURS` (default 24): how long a large file stays on the server.
    pub ttl_ms: i64,
}

const MB: i64 = 1024 * 1024;

impl Default for LargeFileConfig {
    fn default() -> Self {
        Self {
            max_file_bytes: 5 * 1024 * MB,
            max_files_per_user: 3,
            daily_bytes_per_user: 10 * 1024 * MB,
            disk_reserve_bytes: 5 * 1024 * MB,
            ttl_ms: 24 * 60 * 60 * 1000,
        }
    }
}

impl LargeFileConfig {
    pub fn from_env() -> anyhow::Result<Self> {
        fn num(name: &str, default: i64) -> anyhow::Result<i64> {
            match std::env::var(name).ok().filter(|s| !s.trim().is_empty()) {
                None => Ok(default),
                Some(v) => {
                    let n: i64 = v.trim().parse().with_context(|| format!("{name} must be a whole number"))?;
                    if n < 0 {
                        bail!("{name} must not be negative");
                    }
                    Ok(n)
                }
            }
        }
        let d = Self::default();
        Ok(Self {
            max_file_bytes: num("LUMEN_LARGE_MAX_FILE_MB", d.max_file_bytes / MB)? * MB,
            max_files_per_user: num("LUMEN_LARGE_MAX_FILES", d.max_files_per_user)?,
            daily_bytes_per_user: num("LUMEN_LARGE_DAILY_MB", d.daily_bytes_per_user / MB)? * MB,
            disk_reserve_bytes: num("LUMEN_LARGE_DISK_RESERVE_MB", d.disk_reserve_bytes / MB)? * MB,
            ttl_ms: num("LUMEN_LARGE_TTL_HOURS", d.ttl_ms / 3_600_000)?.max(1) * 3_600_000,
        })
    }
}

pub const VOICE_GRACE: Duration = Duration::from_secs(15);
pub const RING_TIMEOUT: Duration = Duration::from_secs(45);
pub const RECEIPT_INTERVAL: Duration = Duration::from_secs(1);
pub const BRIDGE_TTL: Duration = Duration::from_secs(90);

pub struct MailConfig {
    pub url: String,
    pub key: String,
}

pub struct LiveKitConfig {
    pub url: String,
    pub api_key: String,
    pub api_secret: String,
}

pub struct DiscordConfig {
    pub client_id: String,
    pub client_secret: String,
    /// Must match a redirect registered in the Discord developer portal, e.g.
    /// `https://lumen.example.org/auth/discord/callback`.
    pub redirect_uri: String,
    /// `https://discord.com`; tests point this at a fake.
    pub api_base: String,
}

/// Mirrors Discord channels (e.g. CousinSMP #updates) into Lumen text channels, posted by a bot
/// account. Off unless `LUMEN_DISCORD_BOT_TOKEN` and `LUMEN_DISCORD_MIRRORS` are both set.
pub struct DiscordMirrorConfig {
    /// `LUMEN_DISCORD_BOT_TOKEN`: token of a Discord bot that can read the source channels (needs the
    /// "Message Content" intent, View Channel and Read Message History). Never logged.
    pub bot_token: String,
    /// `LUMEN_DISCORD_MIRRORS`: `<discordChannelId>:<lumenChannelId>`, comma separated.
    pub mirrors: Vec<Mirror>,
    /// `LUMEN_DISCORD_MIRROR_NAME` (default "CousinSMP"): display name of the bot account.
    pub bot_name: String,
    /// `LUMEN_DISCORD_MIRROR_INTERVAL_SECS` (default 60, at least 10): how often Discord is polled.
    pub interval: Duration,
    /// `https://discord.com`; tests point this at a fake.
    pub api_base: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Mirror {
    pub discord_channel_id: String,
    pub lumen_channel_id: String,
}

pub const DISCORD_MIRROR_INTERVAL: Duration = Duration::from_secs(60);

impl DiscordMirrorConfig {
    /// `None` when the feature is not configured. Malformed entries are skipped with a warning:
    /// a typo in the mirror list must not keep the gateway from starting.
    pub fn from_env() -> Option<Self> {
        let bot_token = std::env::var("LUMEN_DISCORD_BOT_TOKEN").ok().map(|t| t.trim().to_owned()).filter(|t| !t.is_empty())?;
        let mirrors = parse_mirrors(&std::env::var("LUMEN_DISCORD_MIRRORS").unwrap_or_default());
        if mirrors.is_empty() {
            tracing::warn!("LUMEN_DISCORD_BOT_TOKEN is set but LUMEN_DISCORD_MIRRORS has no valid entry; Discord mirror off");
            return None;
        }
        let bot_name = std::env::var("LUMEN_DISCORD_MIRROR_NAME")
            .ok()
            .map(|n| n.chars().filter(|c| !c.is_control()).take(32).collect::<String>().trim().to_owned())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| "CousinSMP".into());
        let interval = match std::env::var("LUMEN_DISCORD_MIRROR_INTERVAL_SECS").ok().filter(|s| !s.trim().is_empty()) {
            None => DISCORD_MIRROR_INTERVAL,
            Some(v) => match v.trim().parse::<u64>() {
                Ok(n) => Duration::from_secs(n.max(10)),
                Err(_) => {
                    tracing::warn!("LUMEN_DISCORD_MIRROR_INTERVAL_SECS is not a whole number; using 60");
                    DISCORD_MIRROR_INTERVAL
                }
            },
        };
        Some(Self { bot_token, mirrors, bot_name, interval, api_base: "https://discord.com".into() })
    }
}

/// `"123:abc, 456:def"` -> pairs; entries without both ids, or with a non-numeric Discord id, are skipped.
pub fn parse_mirrors(raw: &str) -> Vec<Mirror> {
    let mut out: Vec<Mirror> = Vec::new();
    for entry in raw.split(',').map(str::trim).filter(|e| !e.is_empty()) {
        let parsed = entry.split_once(':').map(|(d, l)| (d.trim(), l.trim()));
        match parsed {
            Some((d, l)) if !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()) && !l.is_empty() => {
                let m = Mirror { discord_channel_id: d.into(), lumen_channel_id: l.into() };
                if !out.contains(&m) {
                    out.push(m);
                }
            }
            _ => tracing::warn!(entry, "ignoring malformed LUMEN_DISCORD_MIRRORS entry (expected <discordChannelId>:<lumenChannelId>)"),
        }
    }
    out
}

/// OWASP recommendation for Argon2id: m=19 MiB, t=2, p=1.
pub fn owasp_argon2_params() -> argon2::Params {
    argon2::Params::new(19 * 1024, 2, 1, None).expect("valid argon2 params")
}

fn flag(name: &str) -> bool {
    std::env::var(name).as_deref() == Ok("1")
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        let bind = std::env::var("LUMEN_BIND")
            .unwrap_or_else(|_| "127.0.0.1:8740".into())
            .parse()
            .context("LUMEN_BIND is not a valid socket address")?;
        let dev = flag("LUMEN_DEV");

        let jwt_secret = match std::env::var("LUMEN_JWT_SECRET").ok().filter(|s| !s.is_empty()).ok_or(()) {
            Ok(s) if s.len() >= 32 => s.into_bytes(),
            Ok(_) => bail!("LUMEN_JWT_SECRET must be at least 32 characters"),
            Err(_) if dev => {
                tracing::warn!(
                    "LUMEN_JWT_SECRET is not set; using a random secret (LUMEN_DEV=1). \
                     All tokens become invalid on restart."
                );
                crate::auth::tokens::random_bytes::<32>().to_vec()
            }
            Err(_) => bail!("LUMEN_JWT_SECRET is required (or set LUMEN_DEV=1 for development)"),
        };

        let mail_url = std::env::var("LUMEN_MAIL_URL").unwrap_or_else(|_| "http://127.0.0.1:8741".into());
        let mail = match std::env::var("LUMEN_MAIL_KEY") {
            Ok(key) if !key.is_empty() => Some(MailConfig { url: mail_url.trim_end_matches('/').into(), key }),
            _ => {
                tracing::warn!("LUMEN_MAIL_KEY is not set; mails will not be sent");
                None
            }
        };

        let livekit = match (
            std::env::var("LIVEKIT_URL"),
            std::env::var("LIVEKIT_API_KEY"),
            std::env::var("LIVEKIT_API_SECRET"),
        ) {
            (Ok(url), Ok(api_key), Ok(api_secret)) => Some(LiveKitConfig { url, api_key, api_secret }),
            _ => None,
        };

        let discord = match (
            std::env::var("DISCORD_CLIENT_ID"),
            std::env::var("DISCORD_CLIENT_SECRET"),
            std::env::var("DISCORD_REDIRECT_URI"),
        ) {
            (Ok(client_id), Ok(client_secret), Ok(redirect_uri))
                if !client_id.is_empty() && !client_secret.is_empty() && !redirect_uri.is_empty() =>
            {
                Some(DiscordConfig { client_id, client_secret, redirect_uri, api_base: "https://discord.com".into() })
            }
            _ => None,
        };

        let mut insecure_dev_tokens = flag("LUMEN_INSECURE_DEV_TOKENS");
        if insecure_dev_tokens && !dev {
            tracing::warn!("LUMEN_INSECURE_DEV_TOKENS=1 is ignored without LUMEN_DEV=1");
            insecure_dev_tokens = false;
        }

        Ok(Self {
            bind,
            dev,
            db_path: std::env::var("LUMEN_DB").unwrap_or_else(|_| "data/lumen.db".into()).into(),
            jwt_secret,
            public_url: std::env::var("LUMEN_PUBLIC_URL")
                .unwrap_or_else(|_| "http://localhost:5173".into())
                .trim_end_matches('/')
                .into(),
            mail,
            trust_proxy: flag("LUMEN_TRUST_PROXY"),
            livekit,
            discord,
            discord_mirror: DiscordMirrorConfig::from_env(),
            insecure_dev_tokens,
            argon2_params: owasp_argon2_params(),
            media_dir: std::env::var("LUMEN_MEDIA_DIR")
                .ok()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "data/media".into())
                .into(),
            web_dir: std::env::var("LUMEN_WEB_DIR").ok().filter(|s| !s.is_empty()).map(Into::into),
            site_dir: std::env::var("LUMEN_SITE_DIR").ok().filter(|s| !s.is_empty()).map(Into::into),
            voice_grace: VOICE_GRACE,
            ring_timeout: RING_TIMEOUT,
            receipt_interval: RECEIPT_INTERVAL,
            large_files: LargeFileConfig::from_env()?,
            bridge_token: std::env::var("LUMEN_BRIDGE_TOKEN").ok().map(|t| t.trim().to_owned()).filter(|t| !t.is_empty()),
            bridge_ttl: BRIDGE_TTL,
        })
    }
}
