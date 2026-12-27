-- Messages are now kept on the server for good. Attachment files are store-and-forward instead:
-- each recipient is listed until their client confirms it saved the file; when nobody is left
-- (or after 30 days at the latest) the file is deleted and file_gone_at set. The row stays, so
-- the message still shows the attachment and devices with a local copy keep displaying it.
ALTER TABLE attachments ADD COLUMN file_gone_at INTEGER;
CREATE TABLE attachment_recipients (
    attachment_id TEXT NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (attachment_id, user_id)
);
CREATE INDEX attachment_recipients_user_id ON attachment_recipients(user_id);
