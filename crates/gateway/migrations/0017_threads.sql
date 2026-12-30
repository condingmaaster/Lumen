-- Threads: a thread is a row in `channels` with kind 'thread', hanging off a text channel
-- (`parent_id`) and one of its messages (`root_message_id`, at most one thread per message).
-- Messages, reactions, pins, polls, events, attachments, typing and read state then work
-- unchanged with `channel_id = thread id`; access is the parent's (every verified user is a
-- member of the space). Threads have no category, so channel lists never show them.
--
-- SQLite cannot change a CHECK constraint in place: the table is rebuilt. Nothing references
-- `channels` with a foreign key (messages keep `channel_id` without one).

CREATE TABLE channels_new (
    id              TEXT PRIMARY KEY NOT NULL,
    space_id        TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    category_id     TEXT REFERENCES categories(id) ON DELETE SET NULL,
    kind            TEXT NOT NULL CHECK (kind IN ('text', 'voice', 'thread')),
    name            TEXT NOT NULL,
    topic           TEXT,
    position        INTEGER NOT NULL,
    -- Threads only (NULL for channels). No foreign key (it would point at this table while it is
    -- being renamed); deleting a channel deletes its threads in spaces.rs.
    parent_id       TEXT,
    -- No foreign key: the root message may be deleted (or purged) while the thread lives on.
    root_message_id TEXT,
    creator_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at      INTEGER,
    -- Kept here because cached messages are purged after 7 days.
    last_message_at INTEGER
);

INSERT INTO channels_new (id, space_id, category_id, kind, name, topic, position)
    SELECT id, space_id, category_id, kind, name, topic, position FROM channels;

DROP TABLE channels;
ALTER TABLE channels_new RENAME TO channels;

CREATE INDEX channels_space_id ON channels(space_id);
CREATE INDEX channels_parent_id ON channels(parent_id);
CREATE UNIQUE INDEX channels_root_message_id ON channels(root_message_id) WHERE root_message_id IS NOT NULL;
