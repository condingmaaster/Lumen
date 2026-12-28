-- Soundboard: short audio clips per space, played locally by every client in a voice channel.
CREATE TABLE soundboard_sounds (
    id          TEXT PRIMARY KEY NOT NULL,
    space_id    TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    emoji       TEXT,
    volume      INTEGER NOT NULL DEFAULT 100,
    ext         TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at  INTEGER NOT NULL
);
CREATE INDEX soundboard_sounds_space_id ON soundboard_sounds(space_id, created_at);

-- Personal join sound: a soundboard sound id or a built-in "default:<key>".
ALTER TABLE users ADD COLUMN join_sound TEXT;
