//! In-memory fixed-window rate limiting plus a login lockout after repeated failures.
//!
//! State lives only in this process; a restart resets all limits, which is acceptable
//! for a single small gateway.

use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use crate::error::ApiError;

const HOUR: Duration = Duration::from_secs(60 * 60);

/// A named limit: at most `max` hits per `window`.
#[derive(Clone, Copy)]
pub struct Limit {
    pub name: &'static str,
    pub max: u32,
    pub window: Duration,
}

pub const REGISTER_PER_IP: Limit = Limit { name: "register_ip", max: 5, window: HOUR };
pub const LOGIN_PER_IP_EMAIL: Limit = Limit { name: "login_ip_email", max: 10, window: Duration::from_secs(15 * 60) };
/// Caps distributed guessing against one account from many IPs.
pub const LOGIN_PER_EMAIL: Limit = Limit { name: "login_email", max: 50, window: HOUR };
pub const MAIL_PER_EMAIL: Limit = Limit { name: "mail_email", max: 3, window: HOUR };
/// Coarse per-IP cap for the mail-triggering endpoints, so one IP cannot spray many addresses.
pub const MAIL_PER_IP: Limit = Limit { name: "mail_ip", max: 20, window: HOUR };

/// Starting a Discord login (per IP) or link (per user).
pub const DISCORD_START: Limit = Limit { name: "discord_start", max: 30, window: HOUR };

pub const PASSWORD_CHANGE_PER_USER: Limit =
    Limit { name: "password_change", max: 10, window: Duration::from_secs(15 * 60) };
/// Chat sends (WS and REST): a burst of 10 per 10 s per user.
pub const MESSAGE_PER_USER: Limit = Limit { name: "message", max: 10, window: Duration::from_secs(10) };
/// Edits, deletes and reactions share one budget.
pub const MESSAGE_ACTION_PER_USER: Limit = Limit { name: "message_action", max: 30, window: Duration::from_secs(10) };
/// Custom emoji, sticker and sound uploads (owner only, so generous).
pub const EMOJI_UPLOAD_PER_USER: Limit = Limit { name: "emoji_upload", max: 200, window: HOUR };
/// Super reactions: they animate on every screen, so tighter than ordinary reactions.
pub const BURST_PER_USER: Limit = Limit { name: "burst", max: 10, window: Duration::from_secs(60) };
pub const ATTACHMENT_PER_USER: Limit = Limit { name: "attachment", max: 30, window: Duration::from_secs(60) };
/// Soundboard plays: one per 1.5 s per user.
pub const SOUNDBOARD_PLAY_PER_USER: Limit =
    Limit { name: "soundboard_play", max: 1, window: Duration::from_millis(1500) };
/// Join sounds: one per 5 s per user, so alternating between voice channels is not a siren.
pub const SOUNDBOARD_JOIN_PER_USER: Limit =
    Limit { name: "soundboard_join", max: 1, window: Duration::from_secs(5) };
pub const FRIEND_REQUEST_PER_USER: Limit = Limit { name: "friend_request", max: 30, window: HOUR };
pub const DM_CREATE_PER_USER: Limit = Limit { name: "dm_create", max: 30, window: HOUR };
/// `mark_delivered` / `mark_read`: clients send at most about one per DM and second.
pub const RECEIPT_PER_USER: Limit = Limit { name: "receipt", max: 60, window: Duration::from_secs(10) };

/// Consecutive failed logins (per IP+email) before a lockout.
const LOCKOUT_AFTER_FAILURES: u32 = 5;
const LOCKOUT_DURATION: Duration = Duration::from_secs(5 * 60);

/// Above this many tracked keys, expired entries are pruned on the next hit.
const PRUNE_THRESHOLD: usize = 10_000;

struct Window {
    started: Instant,
    count: u32,
    window: Duration,
}

#[derive(Default)]
struct Failures {
    consecutive: u32,
    locked_until: Option<Instant>,
}

#[derive(Default)]
pub struct RateLimiter {
    windows: Mutex<HashMap<String, Window>>,
    failures: Mutex<HashMap<String, Failures>>,
}

impl RateLimiter {
    /// Counts one hit for `key` under `limit`; errors with `429 rate_limited` when exceeded.
    pub fn hit(&self, limit: Limit, key: &str) -> Result<(), ApiError> {
        let now = Instant::now();
        let mut map = self.windows.lock().unwrap_or_else(|e| e.into_inner());
        if map.len() > PRUNE_THRESHOLD {
            map.retain(|_, w| now.duration_since(w.started) < w.window);
        }
        let w = map
            .entry(format!("{}:{key}", limit.name))
            .or_insert(Window { started: now, count: 0, window: limit.window });
        if now.duration_since(w.started) >= w.window {
            w.started = now;
            w.count = 0;
        }
        if w.count >= limit.max {
            return Err(ApiError::rate_limited(w.window.saturating_sub(now.duration_since(w.started))));
        }
        w.count += 1;
        Ok(())
    }

    /// Errors if `key` is currently locked out after repeated failed logins.
    pub fn check_lockout(&self, key: &str) -> Result<(), ApiError> {
        let now = Instant::now();
        let map = self.failures.lock().unwrap_or_else(|e| e.into_inner());
        match map.get(key).and_then(|f| f.locked_until) {
            Some(until) if until > now => Err(ApiError::rate_limited(until - now)),
            _ => Ok(()),
        }
    }

    pub fn record_login_failure(&self, key: &str) {
        let now = Instant::now();
        let mut map = self.failures.lock().unwrap_or_else(|e| e.into_inner());
        if map.len() > PRUNE_THRESHOLD {
            map.retain(|_, f| f.locked_until.is_some_and(|u| u > now));
        }
        let f = map.entry(key.to_owned()).or_default();
        if f.locked_until.is_some_and(|u| u <= now) {
            *f = Failures::default();
        }
        f.consecutive += 1;
        if f.consecutive >= LOCKOUT_AFTER_FAILURES {
            f.locked_until = Some(now + LOCKOUT_DURATION);
        }
    }

    pub fn record_login_success(&self, key: &str) {
        self.failures.lock().unwrap_or_else(|e| e.into_inner()).remove(key);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_window_blocks_after_max() {
        let rl = RateLimiter::default();
        let limit = Limit { name: "t", max: 2, window: HOUR };
        assert!(rl.hit(limit, "a").is_ok());
        assert!(rl.hit(limit, "a").is_ok());
        assert!(rl.hit(limit, "a").is_err());
        assert!(rl.hit(limit, "b").is_ok());
    }

    #[test]
    fn lockout_after_consecutive_failures() {
        let rl = RateLimiter::default();
        for _ in 0..LOCKOUT_AFTER_FAILURES - 1 {
            rl.record_login_failure("k");
        }
        assert!(rl.check_lockout("k").is_ok());
        rl.record_login_failure("k");
        assert!(rl.check_lockout("k").is_err());
        rl.record_login_success("k");
        assert!(rl.check_lockout("k").is_ok());
    }
}
