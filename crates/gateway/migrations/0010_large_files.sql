-- Large files (above the normal 100 MB attachment cap, up to 5 GB). They are uploaded in chunks
-- (`large_uploads`), stay on the server for 24 hours at most (`expires_at`) and have their own
-- per-user limits; they never count against the normal 1 GB attachment quota.
ALTER TABLE attachments ADD COLUMN large INTEGER NOT NULL DEFAULT 0;
ALTER TABLE attachments ADD COLUMN expires_at INTEGER;
ALTER TABLE attachments ADD COLUMN sha256 TEXT;
-- Known recipients when the message was sent (DM/group members minus the sender); NULL in space
-- channels, which have no membership list (they show a download count instead).
ALTER TABLE attachments ADD COLUMN recipient_count INTEGER;
CREATE INDEX attachments_uploader_large ON attachments(uploader_id, large);

-- Chunked upload sessions. The partial file lives in `<media_dir>/attachments/partial/<id>`.
-- A finished session stays (finished_at set) for 24 hours: it is the ledger of the daily byte budget,
-- which deleting a file does not refund. Sessions without progress for an hour are dropped.
CREATE TABLE large_uploads (
    id            TEXT PRIMARY KEY NOT NULL,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel_id    TEXT NOT NULL,
    filename      TEXT NOT NULL,
    size          INTEGER NOT NULL,
    chunk_size    INTEGER NOT NULL,
    received      INTEGER NOT NULL DEFAULT 0,
    -- Lowercase hex SHA-256 of each received chunk, concatenated (64 chars per chunk).
    chunk_hashes  TEXT NOT NULL DEFAULT '',
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    finished_at   INTEGER
);
CREATE INDEX large_uploads_user_id ON large_uploads(user_id);

-- Who downloaded a large file completely (kept after the file is gone, for "angekommen bei 2/3").
CREATE TABLE large_deliveries (
    attachment_id TEXT NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    delivered_at  INTEGER NOT NULL,
    PRIMARY KEY (attachment_id, user_id)
);

-- Short-lived download links for large files: they say who downloads, so a completed download can be
-- recorded as delivered, and a 5 GB file can't be hotlinked anonymously.
CREATE TABLE download_tokens (
    token         TEXT PRIMARY KEY NOT NULL,
    attachment_id TEXT NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at    INTEGER NOT NULL
);
CREATE INDEX download_tokens_attachment_id ON download_tokens(attachment_id);
