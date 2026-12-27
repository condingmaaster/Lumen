-- Pending mail jobs. Rows are deleted as soon as a mail is sent or finally failed,
-- so rendered bodies never stay on disk longer than necessary.
CREATE TABLE jobs (
    id              TEXT PRIMARY KEY NOT NULL,
    template        TEXT NOT NULL,
    recipient       TEXT NOT NULL,
    subject         TEXT NOT NULL,
    body_html       TEXT NOT NULL,
    body_text       TEXT NOT NULL,
    attempts        INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER NOT NULL,
    created_at      INTEGER NOT NULL
);
CREATE INDEX jobs_due ON jobs (next_attempt_at);

-- Slim send log (no content, masked recipient), pruned after 7 days.
CREATE TABLE send_log (
    id               TEXT PRIMARY KEY NOT NULL,
    template         TEXT NOT NULL,
    recipient_masked TEXT NOT NULL,
    status           TEXT NOT NULL, -- queued | sent | failed
    attempts         INTEGER NOT NULL DEFAULT 0,
    last_error       TEXT,
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL
);
CREATE INDEX send_log_updated ON send_log (updated_at);
