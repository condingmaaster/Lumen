//! Discord -> Lumen channel mirror: polls Discord channels (CousinSMP #updates: server reports,
//! news, events) with a bot token and reposts new messages into Lumen text channels as a bot
//! account. Off unless configured (see [`DiscordMirrorConfig`]).
//!
//! - The bot account is a verified user with `is_bot = 1` (so it is a member of the space) and no
//!   password; every login path refuses it (see `auth`).
//! - Progress is the last handled Discord message id per mirror (`discord_mirrors`). The very first
//!   poll only remembers the newest id, so turning the mirror on does not flood the channel.
//! - Discord errors and rate limits are logged and retried on the next tick; nothing here can stop
//!   the gateway.

use std::{sync::Arc, time::Duration};

use anyhow::{Context, bail};
use lumen_protocol::{MAX_MESSAGE_LEN, Message, ServerFrame};
use serde::Deserialize;
use serde_json::Value;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::{
    AppState,
    config::{DiscordMirrorConfig, Mirror},
    error::ApiError,
    messages, now_millis,
    realtime::Audience,
};

/// Username of the mirror's bot account.
pub const BOT_USERNAME: &str = "cousinsmp-updates";
/// Placeholder address (`.invalid` never resolves), only there because `users.email` is required.
pub const BOT_EMAIL: &str = "cousinsmp-updates@bot.invalid";
/// `password_hash` of bot accounts: not a PHC string, so no password can ever match it.
pub const BOT_PASSWORD: &str = "!bot";

/// Discord returns at most this many messages per request.
const PAGE: usize = 50;
/// Pages fetched per mirror and tick when catching up after downtime.
const MAX_PAGES: usize = 10;
/// Longest wait honoured for a 429; Discord's own values are seconds.
const MAX_RETRY_AFTER: Duration = Duration::from_secs(10 * 60);
/// Message types that are real posts: default, reply, slash-command and context-menu responses.
/// Pins, joins, boosts, thread notices etc. are skipped.
const RELAYED_TYPES: [u8; 4] = [0, 19, 20, 23];

// ---- Discord message JSON (only the parts we use) -------------------------------------------

#[derive(Deserialize, Debug, Clone, Default)]
pub struct DiscordMessage {
    pub id: String,
    #[serde(rename = "type", default)]
    pub kind: u8,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub mentions: Vec<DiscordUser>,
    #[serde(default)]
    pub embeds: Vec<Embed>,
    #[serde(default)]
    pub attachments: Vec<Attachment>,
}

#[derive(Deserialize, Debug, Clone, Default)]
pub struct DiscordUser {
    pub id: String,
    #[serde(default)]
    pub username: String,
    pub global_name: Option<String>,
}

#[derive(Deserialize, Debug, Clone, Default)]
pub struct Embed {
    /// `rich` for bot-made embeds; `link`, `article`, `image`, `video`, `gifv` are link previews.
    #[serde(rename = "type")]
    pub kind: Option<String>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub url: Option<String>,
    #[serde(default)]
    pub fields: Vec<EmbedField>,
    pub image: Option<EmbedMedia>,
    pub thumbnail: Option<EmbedMedia>,
    pub footer: Option<EmbedFooter>,
}

#[derive(Deserialize, Debug, Clone, Default)]
pub struct EmbedField {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub value: String,
}

#[derive(Deserialize, Debug, Clone, Default)]
pub struct EmbedMedia {
    pub url: Option<String>,
}

#[derive(Deserialize, Debug, Clone, Default)]
pub struct EmbedFooter {
    #[serde(default)]
    pub text: String,
}

#[derive(Deserialize, Debug, Clone, Default)]
pub struct Attachment {
    pub url: String,
}

// ---- content conversion ---------------------------------------------------------------------

/// Discord markup inside text: mentions become plain text, custom emoji `:name:`, timestamps a
/// German date. Everything else (markdown, links) passes through.
pub fn convert_inline(text: &str, mentions: &[DiscordUser]) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let replaced = after.find('>').filter(|&end| end <= 100).and_then(|end| {
            let inner = &after[..end];
            replace_tag(inner, mentions).map(|r| (r, end))
        });
        match replaced {
            Some((r, end)) => {
                out.push_str(&r);
                rest = &after[end + 1..];
            }
            None => {
                out.push('<');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

fn is_id(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

/// The plain text for `<inner>`, or `None` if it is not Discord markup.
fn replace_tag(inner: &str, mentions: &[DiscordUser]) -> Option<String> {
    if let Some(id) = inner.strip_prefix("@&") {
        return is_id(id).then(|| "@Rolle".into());
    }
    if let Some(id) = inner.strip_prefix('@') {
        let id = id.strip_prefix('!').unwrap_or(id);
        if !is_id(id) {
            return None;
        }
        let name = mentions
            .iter()
            .find(|u| u.id == id)
            .map(|u| u.global_name.clone().filter(|n| !n.trim().is_empty()).unwrap_or_else(|| u.username.clone()))
            .filter(|n| !n.trim().is_empty());
        return Some(format!("@{}", name.as_deref().unwrap_or("Unbekannt")));
    }
    if let Some(id) = inner.strip_prefix('#') {
        return is_id(id).then(|| "#Kanal".into());
    }
    if let Some(t) = inner.strip_prefix("t:") {
        let secs = t.split_once(':').map_or(t, |(s, _)| s);
        let secs: i64 = secs.parse().ok()?;
        return Some(crate::mail::format_time_de(secs.saturating_mul(1000)));
    }
    if let Some(cmd) = inner.strip_prefix('/') {
        let (name, id) = cmd.rsplit_once(':')?;
        return (is_id(id) && !name.is_empty()).then(|| format!("/{name}"));
    }
    // <:name:id> and animated <a:name:id>
    let emoji = inner.strip_prefix("a:").or_else(|| inner.strip_prefix(':'))?;
    let (name, id) = emoji.split_once(':')?;
    let valid_name = !name.is_empty() && name.chars().all(|c| c.is_alphanumeric() || c == '_');
    (valid_name && is_id(id)).then(|| format!(":{name}:"))
}

/// Cuts `s` to Lumen's message limit (in characters), ending in "…" when shortened.
pub fn truncate(s: &str) -> String {
    if s.chars().count() <= MAX_MESSAGE_LEN {
        return s.to_owned();
    }
    let mut out: String = s.chars().take(MAX_MESSAGE_LEN - 1).collect();
    out.push('…');
    out
}

/// The Lumen message text for a Discord message: content, then each embed (title bold,
/// description, `**name**: value` fields, image/thumbnail URL, footer), then attachment URLs.
/// Empty if nothing is left.
pub fn convert(msg: &DiscordMessage) -> String {
    let inline = |s: &str| convert_inline(s, &msg.mentions).trim().to_owned();
    let push = |lines: &mut Vec<String>, s: String| {
        if !s.trim().is_empty() {
            lines.push(s);
        }
    };
    let mut blocks: Vec<String> = Vec::new();
    push(&mut blocks, inline(&msg.content));
    for e in &msg.embeds {
        // Link previews Discord generated for a URL in the text: the URL is already there.
        let preview = e.kind.as_deref().is_some_and(|k| k != "rich");
        if preview && e.url.as_deref().is_some_and(|u| msg.content.contains(u)) {
            continue;
        }
        let mut lines: Vec<String> = Vec::new();
        if let Some(t) = e.title.as_deref().map(&inline).filter(|t| !t.is_empty()) {
            lines.push(format!("**{t}**"));
        }
        if let Some(u) = e.url.as_deref() {
            push(&mut lines, u.trim().to_owned());
        }
        if let Some(d) = e.description.as_deref() {
            push(&mut lines, inline(d));
        }
        for f in &e.fields {
            let (name, value) = (inline(&f.name), inline(&f.value));
            match (name.is_empty(), value.is_empty()) {
                (true, true) => {}
                (false, true) => lines.push(format!("**{name}**")),
                (true, false) => lines.push(value),
                (false, false) => lines.push(format!("**{name}**: {value}")),
            }
        }
        for media in [&e.image, &e.thumbnail] {
            if let Some(u) = media.as_ref().and_then(|m| m.url.as_deref()) {
                push(&mut lines, u.trim().to_owned());
            }
        }
        if let Some(f) = &e.footer {
            push(&mut lines, inline(&f.text));
        }
        push(&mut blocks, lines.join("\n"));
    }
    let files: Vec<String> = msg.attachments.iter().map(|a| a.url.trim().to_owned()).filter(|u| !u.is_empty()).collect();
    push(&mut blocks, files.join("\n"));
    truncate(&blocks.join("\n\n"))
}

// ---- bot account ----------------------------------------------------------------------------

/// Creates the mirror's bot account if needed (verified, so it is a member of the space) and keeps
/// its display name in sync. Returns its user id.
pub async fn ensure_bot(state: &AppState, display_name: &str) -> anyhow::Result<String> {
    let db = &state.db;
    let existing: Option<(String, Option<String>, Option<i64>)> =
        sqlx::query_as("SELECT id, display_name, email_verified_at FROM users WHERE username = ? AND is_bot = 1")
            .bind(BOT_USERNAME)
            .fetch_optional(db)
            .await?;
    if let Some((id, name, verified)) = existing {
        if name.as_deref() != Some(display_name) || verified.is_none() {
            sqlx::query(
                "UPDATE users SET display_name = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?",
            )
            .bind(display_name)
            .bind(now_millis())
            .bind(&id)
            .execute(db)
            .await?;
            announce(state, &id).await;
        }
        return Ok(id);
    }

    let id = Uuid::now_v7().to_string();
    let now = now_millis();
    let inserted = sqlx::query(
        "INSERT INTO users (id, email, username, password_hash, email_verified_at, created_at, display_name, is_bot) \
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)",
    )
    .bind(&id)
    .bind(BOT_EMAIL)
    .bind(BOT_USERNAME)
    .bind(BOT_PASSWORD)
    .bind(now)
    .bind(now)
    .bind(display_name)
    .execute(db)
    .await;
    match inserted {
        Ok(_) => {}
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => {
            bail!("username {BOT_USERNAME} or email {BOT_EMAIL} belongs to a regular account; not taking it over")
        }
        Err(e) => return Err(e.into()),
    }
    crate::spaces::ensure_default_space(db).await?;
    announce(state, &id).await;
    tracing::info!(user_id = %id, "discord mirror bot account created");
    Ok(id)
}

async fn announce(state: &AppState, id: &str) {
    if let Ok(Some(user)) = crate::users::public_user(&state.db, id).await {
        state.hub.send(&Audience::All, &ServerFrame::UserUpdate { user });
    }
}

// ---- posting ---------------------------------------------------------------------------------

/// Posts one Discord message (raw API JSON) into `lumen_channel_id` as the bot. `Ok(None)` when it
/// is skipped: a system message, or nothing left after conversion.
pub async fn post_discord_message(
    state: &AppState,
    bot_id: &str,
    lumen_channel_id: &str,
    raw: &Value,
) -> Result<Option<Message>, ApiError> {
    let msg: DiscordMessage = serde_json::from_value(raw.clone())
        .map_err(|_| ApiError::bad_request("invalid_discord_message", "Unbekanntes Discord-Nachrichtenformat."))?;
    if !RELAYED_TYPES.contains(&msg.kind) {
        return Ok(None);
    }
    let content = convert(&msg);
    if content.trim().is_empty() {
        return Ok(None);
    }
    messages::send_as_bot(state, bot_id, lumen_channel_id, content).await.map(Some)
}

// ---- progress --------------------------------------------------------------------------------

async fn last_id(db: &SqlitePool, m: &Mirror) -> anyhow::Result<Option<String>> {
    Ok(sqlx::query_scalar(
        "SELECT last_message_id FROM discord_mirrors WHERE discord_channel_id = ? AND lumen_channel_id = ?",
    )
    .bind(&m.discord_channel_id)
    .bind(&m.lumen_channel_id)
    .fetch_optional(db)
    .await?)
}

async fn save_last_id(db: &SqlitePool, m: &Mirror, id: &str) -> anyhow::Result<()> {
    sqlx::query(
        "INSERT INTO discord_mirrors (discord_channel_id, lumen_channel_id, last_message_id, updated_at) \
         VALUES (?, ?, ?, ?) ON CONFLICT (discord_channel_id, lumen_channel_id) \
         DO UPDATE SET last_message_id = excluded.last_message_id, updated_at = excluded.updated_at",
    )
    .bind(&m.discord_channel_id)
    .bind(&m.lumen_channel_id)
    .bind(id)
    .bind(now_millis())
    .execute(db)
    .await?;
    Ok(())
}

/// Snowflakes sort by time; unparsable ids sort first.
fn snowflake(id: &str) -> u64 {
    id.parse().unwrap_or(0)
}

// ---- polling ---------------------------------------------------------------------------------

enum Fetched {
    Messages(Vec<Value>),
    RateLimited(Duration),
}

async fn fetch(
    http: &reqwest::Client,
    cfg: &DiscordMirrorConfig,
    channel: &str,
    after: Option<&str>,
    limit: usize,
) -> anyhow::Result<Fetched> {
    let mut url = format!("{}/api/v10/channels/{channel}/messages?limit={limit}", cfg.api_base);
    if let Some(after) = after {
        url.push_str("&after=");
        url.push_str(after);
    }
    let res = http
        .get(&url)
        .header(reqwest::header::AUTHORIZATION, format!("Bot {}", cfg.bot_token))
        .send()
        .await
        // Without the URL: reqwest's message is enough and stays short.
        .map_err(|e| anyhow::anyhow!("request failed: {}", e.without_url()))?;
    let status = res.status();
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        let header = res
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<f64>().ok());
        let body: Option<Value> = res.json().await.ok();
        let secs = body.as_ref().and_then(|b| b["retry_after"].as_f64()).or(header).unwrap_or(5.0);
        let wait = Duration::try_from_secs_f64(secs.max(0.5)).unwrap_or(MAX_RETRY_AFTER).min(MAX_RETRY_AFTER);
        return Ok(Fetched::RateLimited(wait));
    }
    if !status.is_success() {
        let hint = match status.as_u16() {
            401 => " (bot token invalid)",
            403 => " (bot lacks View Channel / Read Message History)",
            404 => " (unknown channel)",
            _ => "",
        };
        bail!("discord answered {status}{hint}");
    }
    let list: Vec<Value> = res.json().await.context("unexpected discord response")?;
    Ok(Fetched::Messages(list))
}

/// One poll of one mirror: posts every new Discord message oldest first and returns how many were
/// posted. The first poll ever only remembers the newest message id.
pub async fn poll_mirror(
    state: &AppState,
    http: &reqwest::Client,
    cfg: &DiscordMirrorConfig,
    bot_id: &str,
    m: &Mirror,
) -> anyhow::Result<usize> {
    let Some(mut last) = last_id(&state.db, m).await? else {
        let newest = match fetch(http, cfg, &m.discord_channel_id, None, 1).await? {
            Fetched::Messages(list) => list.iter().filter_map(|v| v["id"].as_str()).max_by_key(|id| snowflake(id)).map(str::to_owned),
            Fetched::RateLimited(wait) => {
                tracing::warn!(channel = %m.discord_channel_id, ?wait, "discord rate limit; waiting");
                tokio::time::sleep(wait).await;
                return Ok(0);
            }
        };
        // "0": the channel is empty, so everything posted from now on is new.
        let start = newest.unwrap_or_else(|| "0".into());
        save_last_id(&state.db, m, &start).await?;
        tracing::info!(channel = %m.discord_channel_id, after = %start, "discord mirror started (existing posts are not copied)");
        return Ok(0);
    };

    let mut posted = 0;
    for _ in 0..MAX_PAGES {
        let mut list = match fetch(http, cfg, &m.discord_channel_id, Some(&last), PAGE).await? {
            Fetched::Messages(list) => list,
            Fetched::RateLimited(wait) => {
                tracing::warn!(channel = %m.discord_channel_id, ?wait, "discord rate limit; waiting");
                tokio::time::sleep(wait).await;
                break;
            }
        };
        let full = list.len() >= PAGE;
        // Do not rely on Discord's order: oldest first, and only what is really newer.
        list.retain(|v| v["id"].as_str().is_some_and(|id| snowflake(id) > snowflake(&last)));
        list.sort_by_key(|v| v["id"].as_str().map(snowflake).unwrap_or(0));
        for raw in &list {
            let id = raw["id"].as_str().unwrap_or_default().to_owned();
            match post_discord_message(state, bot_id, &m.lumen_channel_id, raw).await {
                Ok(Some(_)) => posted += 1,
                Ok(None) => {}
                // Skipped for good (advancing below), so one bad post cannot block the mirror.
                Err(e) => tracing::warn!(discord_message = %id, lumen_channel = %m.lumen_channel_id, code = e.code, error = e.message, "could not mirror discord message"),
            }
            save_last_id(&state.db, m, &id).await?;
            last = id;
        }
        if !full || list.is_empty() {
            break;
        }
    }
    Ok(posted)
}

/// Starts the mirror task when it is configured. Never panics the caller; all failures are logged.
pub fn spawn(state: Arc<AppState>) {
    if state.config.discord_mirror.is_none() {
        return;
    }
    tokio::spawn(run(state));
}

async fn run(state: Arc<AppState>) {
    let Some(cfg) = state.config.discord_mirror.as_ref() else { return };
    let http = match reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent(concat!("DiscordBot (https://github.com/lumen, ", env!("CARGO_PKG_VERSION"), ")"))
        .build()
    {
        Ok(h) => h,
        Err(e) => {
            tracing::warn!("discord mirror disabled: http client: {e}");
            return;
        }
    };
    let bot_id = loop {
        match ensure_bot(&state, &cfg.bot_name).await {
            Ok(id) => break id,
            Err(e) => {
                tracing::warn!("discord mirror: bot account: {e:#}; retrying");
                tokio::time::sleep(cfg.interval).await;
            }
        }
    };
    for m in &cfg.mirrors {
        let kind: Option<String> = sqlx::query_scalar("SELECT kind FROM channels WHERE id = ?")
            .bind(&m.lumen_channel_id)
            .fetch_optional(&state.db)
            .await
            .ok()
            .flatten();
        match kind.as_deref() {
            Some("text") => {}
            Some(_) => tracing::warn!(lumen_channel = %m.lumen_channel_id, "discord mirror target is not a text channel"),
            None => tracing::warn!(lumen_channel = %m.lumen_channel_id, "discord mirror target channel does not exist"),
        }
    }
    tracing::info!(mirrors = cfg.mirrors.len(), interval = ?cfg.interval, "discord mirror running");
    let mut tick = tokio::time::interval(cfg.interval);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        for m in &cfg.mirrors {
            match poll_mirror(&state, &http, cfg, &bot_id, m).await {
                Ok(0) => {}
                Ok(n) => tracing::info!(channel = %m.discord_channel_id, posted = n, "discord mirror posted"),
                Err(e) => tracing::warn!(channel = %m.discord_channel_id, "discord mirror poll failed: {e:#}"),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn msg(v: Value) -> DiscordMessage {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn mentions_emoji_and_markdown() {
        let mentions = vec![
            DiscordUser { id: "1".into(), username: "steve".into(), global_name: Some("Steve".into()) },
            DiscordUser { id: "2".into(), username: "alex".into(), global_name: None },
        ];
        let out = convert_inline(
            "**Hi** <@1> und <@!2>, siehe <#33> für <@&44> <:creeper:555> <a:party:66> <@9> a<b> 3 < 4",
            &mentions,
        );
        assert_eq!(out, "**Hi** @Steve und @alex, siehe #Kanal für @Rolle :creeper: :party: @Unbekannt a<b> 3 < 4");
    }

    #[test]
    fn timestamps_and_commands() {
        assert_eq!(convert_inline("<t:1798386120:R>", &[]), "27.12.2026, 15:42 Uhr UTC");
        assert_eq!(convert_inline("<t:1798386120>", &[]), "27.12.2026, 15:42 Uhr UTC");
        assert_eq!(convert_inline("nutze </status:123>", &[]), "nutze /status");
        assert_eq!(convert_inline("<https://x.de>", &[]), "<https://x.de>");
        assert_eq!(convert_inline("unclosed <@1", &[]), "unclosed <@1");
    }

    #[test]
    fn embeds_fields_and_attachments() {
        let m = msg(json!({
            "id": "10", "type": 0, "content": "Server-Report <@&1>",
            "embeds": [{
                "type": "rich", "title": "Neustart", "url": "https://cousinsmp.de/news",
                "description": "Der Server startet neu.",
                "fields": [{ "name": "Spieler", "value": "12" }, { "name": "TPS", "value": "19.9" }],
                "image": { "url": "https://cdn.example/img.png" },
                "thumbnail": { "url": "https://cdn.example/thumb.png" },
                "footer": { "text": "CousinSMP Bot" }
            }],
            "attachments": [{ "url": "https://cdn.discordapp.com/a.txt" }]
        }));
        assert_eq!(
            convert(&m),
            "Server-Report @Rolle\n\n**Neustart**\nhttps://cousinsmp.de/news\nDer Server startet neu.\n**Spieler**: 12\n\
             **TPS**: 19.9\nhttps://cdn.example/img.png\nhttps://cdn.example/thumb.png\nCousinSMP Bot\n\n\
             https://cdn.discordapp.com/a.txt"
        );
    }

    #[test]
    fn link_previews_of_urls_in_the_text_are_dropped() {
        let m = msg(json!({
            "id": "1", "content": "Schaut mal https://youtu.be/x",
            "embeds": [{ "type": "video", "url": "https://youtu.be/x", "title": "Video" }]
        }));
        assert_eq!(convert(&m), "Schaut mal https://youtu.be/x");
    }

    #[test]
    fn empty_and_null_fields() {
        let m = msg(json!({
            "id": "1", "type": 0, "content": "  ", "mentions": [],
            "embeds": [{ "title": null, "description": "", "fields": [] }], "attachments": []
        }));
        assert_eq!(convert(&m), "");
        let m = msg(json!({ "id": "1", "content": "", "embeds": [{ "fields": [{ "name": "Nur Name", "value": "" }] }] }));
        assert_eq!(convert(&m), "**Nur Name**");
    }

    #[test]
    fn mirror_list_parsing() {
        let m = crate::config::parse_mirrors(" 123:abc-def , bad, :x, 12a:y, 456:ghi,123:abc-def,");
        let pairs: Vec<(&str, &str)> =
            m.iter().map(|m| (m.discord_channel_id.as_str(), m.lumen_channel_id.as_str())).collect();
        assert_eq!(pairs, [("123", "abc-def"), ("456", "ghi")]);
    }

    #[test]
    fn long_posts_are_truncated_to_the_limit() {
        let m = msg(json!({ "id": "1", "content": "ä".repeat(MAX_MESSAGE_LEN + 50) }));
        let out = convert(&m);
        assert_eq!(out.chars().count(), MAX_MESSAGE_LEN);
        assert!(out.ends_with('…'));
        assert_eq!(truncate("kurz"), "kurz");
    }
}
