-- Polls ("Umfragen"): at most one poll per message, its answer options (in order) and the votes.
-- Everything goes with the message (ON DELETE CASCADE), so the 7-day purge and deleting the
-- message clean it up.
CREATE TABLE polls (
    message_id TEXT PRIMARY KEY NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    question   TEXT NOT NULL,
    multi      INTEGER NOT NULL DEFAULT 0,
    closed_at  INTEGER
);

CREATE TABLE poll_options (
    message_id TEXT NOT NULL REFERENCES polls(message_id) ON DELETE CASCADE,
    idx        INTEGER NOT NULL,
    text       TEXT NOT NULL,
    PRIMARY KEY (message_id, idx)
);

CREATE TABLE poll_votes (
    message_id TEXT NOT NULL,
    idx        INTEGER NOT NULL,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, idx, user_id),
    FOREIGN KEY (message_id, idx) REFERENCES poll_options(message_id, idx) ON DELETE CASCADE
);
CREATE INDEX poll_votes_user ON poll_votes (message_id, user_id);
