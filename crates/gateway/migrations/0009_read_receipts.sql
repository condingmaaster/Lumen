-- Read receipts (WhatsApp-style ticks in DMs and group DMs). One row per DM member at most, never one
-- per message: the newest message id their client received over the socket and the newest one they saw.
-- Leaving a DM (or the DM going away) drops the row with the membership.
CREATE TABLE read_markers (
    channel_id   TEXT NOT NULL,
    user_id      TEXT NOT NULL,
    delivered_id TEXT,
    delivered_at INTEGER,
    -- Always NULL while the user has read receipts turned off.
    read_id      TEXT,
    read_at      INTEGER,
    PRIMARY KEY (channel_id, user_id),
    FOREIGN KEY (channel_id, user_id) REFERENCES dm_members(channel_id, user_id) ON DELETE CASCADE
);
CREATE INDEX read_markers_user_id ON read_markers(user_id);

-- "Lesebestätigungen senden". Reciprocal: whoever turns it off neither sends nor sees read state.
ALTER TABLE users ADD COLUMN read_receipts INTEGER NOT NULL DEFAULT 1;
