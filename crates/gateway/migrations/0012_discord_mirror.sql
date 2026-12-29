-- Bot accounts (e.g. the Discord #updates mirror): no password, cannot log in, never space owner.
ALTER TABLE users ADD COLUMN is_bot INTEGER NOT NULL DEFAULT 0;

-- Discord -> Lumen channel mirrors: the newest Discord message id already handled per pair.
CREATE TABLE discord_mirrors (
    discord_channel_id TEXT NOT NULL,
    lumen_channel_id   TEXT NOT NULL,
    last_message_id    TEXT NOT NULL,
    updated_at         INTEGER NOT NULL,
    PRIMARY KEY (discord_channel_id, lumen_channel_id)
);
