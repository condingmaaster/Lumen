-- Per-space nicknames. Every verified user is a member of every space (see spaces.rs), so there is
-- no membership row to hang this on; one row per (space, member) that has a nickname set.
CREATE TABLE space_nicknames (
    space_id   TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nickname   TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (space_id, user_id)
);
