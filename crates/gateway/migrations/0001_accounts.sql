-- Accounts, login sessions and one-time tokens for the built-in email+password login.
-- Timestamps are unix milliseconds. IDs are UUIDv7 strings. Token columns hold SHA-256 hashes only.

CREATE TABLE users (
    id                TEXT PRIMARY KEY NOT NULL,
    -- Always stored lowercased; NOCASE is a second line of defence.
    email             TEXT NOT NULL COLLATE NOCASE UNIQUE,
    username          TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash     TEXT NOT NULL,
    email_verified_at INTEGER,
    created_at        INTEGER NOT NULL
);

CREATE TABLE sessions (
    id                 TEXT PRIMARY KEY NOT NULL,
    user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    refresh_token_hash BLOB NOT NULL UNIQUE,
    device_name        TEXT NOT NULL,
    ip                 TEXT NOT NULL,
    created_at         INTEGER NOT NULL,
    last_used_at       INTEGER NOT NULL,
    expires_at         INTEGER NOT NULL
);
CREATE INDEX sessions_user_id ON sessions(user_id);
CREATE INDEX sessions_expires_at ON sessions(expires_at);

-- Refresh tokens that were rotated away. Presenting one again means the token leaked,
-- so the owning session gets revoked.
CREATE TABLE rotated_refresh_tokens (
    token_hash BLOB PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE INDEX rotated_refresh_tokens_session_id ON rotated_refresh_tokens(session_id);

CREATE TABLE one_time_tokens (
    id         TEXT PRIMARY KEY NOT NULL,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose    TEXT NOT NULL CHECK (purpose IN ('verify_email', 'password_reset')),
    token_hash BLOB NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at    INTEGER
);
CREATE INDEX one_time_tokens_user_id ON one_time_tokens(user_id);
CREATE INDEX one_time_tokens_expires_at ON one_time_tokens(expires_at);
