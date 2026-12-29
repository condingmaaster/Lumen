-- Event cards ("Zusagen"): at most one event per message, plus who said yes. Both go with the
-- message (ON DELETE CASCADE), so the 7-day purge and deleting the message clean them up.
CREATE TABLE events (
    message_id TEXT PRIMARY KEY NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    starts_at  INTEGER NOT NULL,
    place      TEXT
);

CREATE TABLE event_rsvps (
    message_id TEXT NOT NULL REFERENCES events(message_id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id)
);
