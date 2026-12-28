-- How far a download link has delivered the file without gaps: only a download that really covered
-- every byte counts as delivered (a lone `Range: bytes=-1` must not).
ALTER TABLE download_tokens ADD COLUMN served INTEGER NOT NULL DEFAULT 0;
-- The attachment a finished upload became, so a retried `finish` returns it instead of failing.
ALTER TABLE large_uploads ADD COLUMN attachment_id TEXT;
