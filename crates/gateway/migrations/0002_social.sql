-- Profiles, spaces/channels, DMs, relay-cache messages, reactions, tombstones, friends/blocks.
-- Timestamps are unix milliseconds. IDs are UUIDv7 strings.
-- The default space is seeded by the gateway on startup (see spaces.rs), not here.

-- ---- profiles ------------------------------------------------------------------------------
ALTER TABLE users ADD COLUMN display_name TEXT;
ALTER TABLE users ADD COLUMN bio TEXT;
ALTER TABLE users ADD COLUMN accent_color TEXT;
-- File extension of the stored avatar/banner (png|jpg|gif|webp), NULL = none.
ALTER TABLE users ADD COLUMN avatar_ext TEXT;
ALTER TABLE users ADD COLUMN avatar_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN banner_ext TEXT;
ALTER TABLE users ADD COLUMN banner_version INTEGER NOT NULL DEFAULT 0;

-- ---- spaces --------------------------------------------------------------------------------
CREATE TABLE spaces (
    id         TEXT PRIMARY KEY NOT NULL,
    name       TEXT NOT NULL,
    icon_url   TEXT,
    -- NULL until the first user is verified; see spaces.rs.
    owner_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE categories (
    id       TEXT PRIMARY KEY NOT NULL,
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    name     TEXT NOT NULL,
    position INTEGER NOT NULL
);
CREATE INDEX categories_space_id ON categories(space_id);

CREATE TABLE channels (
    id          TEXT PRIMARY KEY NOT NULL,
    space_id    TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('text', 'voice')),
    name        TEXT NOT NULL,
    topic       TEXT,
    position    INTEGER NOT NULL
);
CREATE INDEX channels_space_id ON channels(space_id);

-- ---- direct messages -----------------------------------------------------------------------
CREATE TABLE dm_channels (
    id              TEXT PRIMARY KEY NOT NULL,
    kind            TEXT NOT NULL CHECK (kind IN ('dm', 'group_dm')),
    name            TEXT,
    owner_id        TEXT REFERENCES users(id) ON DELETE SET NULL,
    -- 1:1 DMs only: "<smaller user id>:<larger user id>", for dedupe.
    dm_key          TEXT UNIQUE,
    created_at      INTEGER NOT NULL,
    -- Kept here because cached messages are purged after 7 days.
    last_message_at INTEGER
);

CREATE TABLE dm_members (
    channel_id TEXT NOT NULL REFERENCES dm_channels(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at  INTEGER NOT NULL,
    PRIMARY KEY (channel_id, user_id)
);
CREATE INDEX dm_members_user_id ON dm_members(user_id);

-- ---- relay cache (max 7 days, see PLAN.md 2.3) ----------------------------------------------
-- channel_id is a space channel or a dm channel, so it has no foreign key.
CREATE TABLE messages (
    id          TEXT PRIMARY KEY NOT NULL,
    channel_id  TEXT NOT NULL,
    author_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content     TEXT NOT NULL,
    reply_to_id TEXT,
    created_at  INTEGER NOT NULL,
    edited_at   INTEGER
);
CREATE INDEX messages_channel_id ON messages(channel_id, id);
CREATE INDEX messages_created_at ON messages(created_at);

CREATE TABLE reactions (
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    emoji      TEXT NOT NULL,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, emoji, user_id)
);

-- Deleted messages, kept 30 days so offline clients learn about deletions.
CREATE TABLE tombstones (
    message_id TEXT PRIMARY KEY NOT NULL,
    channel_id TEXT NOT NULL,
    deleted_at INTEGER NOT NULL
);
CREATE INDEX tombstones_deleted_at ON tombstones(deleted_at);

-- ---- friends and blocks ----------------------------------------------------------------------
-- Directed rows: (A, B, 'outgoing') pairs with (B, A, 'incoming'); friends have a row each way.
-- A block is a single row on the blocker's side.
CREATE TABLE relationships (
    user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    other_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind     TEXT NOT NULL CHECK (kind IN ('friend', 'incoming', 'outgoing', 'blocked')),
    since    INTEGER NOT NULL,
    PRIMARY KEY (user_id, other_id)
);
CREATE INDEX relationships_other_id ON relationships(other_id);
