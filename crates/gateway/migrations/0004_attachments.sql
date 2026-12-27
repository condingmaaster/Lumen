-- Files sent with messages. Same retention as the relay cache: max 7 days on the server.
-- A row is "pending" until a message claims it (attached_at set); losing its message
-- (delete, purge, channel removal) leaves message_id NULL with attached_at set, and the
-- next purge removes the file.
CREATE TABLE attachments (
    id           TEXT PRIMARY KEY NOT NULL,
    channel_id   TEXT NOT NULL,
    uploader_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message_id   TEXT REFERENCES messages(id) ON DELETE SET NULL,
    filename     TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size         INTEGER NOT NULL,
    width        INTEGER,
    height       INTEGER,
    position     INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL,
    attached_at  INTEGER
);
CREATE INDEX attachments_message_id ON attachments(message_id);
CREATE INDEX attachments_created_at ON attachments(created_at);
