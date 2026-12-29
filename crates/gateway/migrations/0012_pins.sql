-- Pinned messages ("Anheften"), at most 50 per channel. A pin lives exactly as long as its message:
-- deleting it, "delete all my messages", a deleted channel or group and the 7-day purge all drop
-- the pin with the message.
CREATE TABLE pins (
    message_id TEXT PRIMARY KEY NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL,
    pinned_by  TEXT NOT NULL,
    pinned_at  INTEGER NOT NULL
);
CREATE INDEX pins_channel_id ON pins(channel_id, pinned_at);
