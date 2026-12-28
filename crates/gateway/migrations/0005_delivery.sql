-- Attachment files are store-and-forward: each recipient is listed until their client confirms it
-- saved the file; when nobody is left (or after 7 days at the latest, like the message) the file is
-- deleted and file_gone_at set. The row stays, so
-- the message still shows the attachment and devices with a local copy keep displaying it.
ALTER TABLE attachments ADD COLUMN file_gone_at INTEGER;
CREATE TABLE attachment_recipients (
    attachment_id TEXT NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (attachment_id, user_id)
);
CREATE INDEX attachment_recipients_user_id ON attachment_recipients(user_id);

-- "Delete all my messages": the latest time per user, so devices that were offline still drop
-- their local copies of that user's messages (sent with every READY).
CREATE TABLE author_purges (
    user_id   TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purged_at INTEGER NOT NULL
);
