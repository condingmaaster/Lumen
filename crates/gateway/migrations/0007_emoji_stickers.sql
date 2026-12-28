-- Custom emoji and stickers per space, and super reactions.
-- Files live in <media_dir>/emojis/<id>.<ext> and <media_dir>/stickers/<id>.<ext>; the id never
-- changes its content, so the files are served immutable.
CREATE TABLE emojis (
    id         TEXT PRIMARY KEY NOT NULL,
    space_id   TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    ext        TEXT NOT NULL,
    animated   INTEGER NOT NULL DEFAULT 0,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (space_id, name)
);

CREATE TABLE stickers (
    id         TEXT PRIMARY KEY NOT NULL,
    space_id   TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    -- Optional related unicode emoji.
    emoji      TEXT,
    ext        TEXT NOT NULL,
    animated   INTEGER NOT NULL DEFAULT 0,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (space_id, name)
);

-- 1 = super reaction (burst). A user has one reaction per emoji; a super one replaces a normal one.
ALTER TABLE reactions ADD COLUMN burst INTEGER NOT NULL DEFAULT 0;
