-- Resumable uploads into private R2.
CREATE TABLE uploads (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  purpose      TEXT NOT NULL,
  file_name    TEXT NOT NULL,
  size         INTEGER NOT NULL,
  part_size    INTEGER NOT NULL,
  r2_key       TEXT NOT NULL,
  r2_upload_id TEXT NOT NULL,
  status       TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
);
CREATE INDEX uploads_user ON uploads (user_id, status);
CREATE INDEX uploads_expiry ON uploads (expires_at);
CREATE TABLE upload_parts (
  upload_id TEXT NOT NULL,
  part      INTEGER NOT NULL,
  etag      TEXT NOT NULL,
  size      INTEGER NOT NULL,
  PRIMARY KEY (upload_id, part)
);

-- Background transcription jobs. `runner` + `lease_until` is a time-limited claim.
CREATE TABLE jobs (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  source_url  TEXT,
  upload_id   TEXT,
  status      TEXT NOT NULL,
  progress    TEXT NOT NULL DEFAULT '{"phase":"queued"}',
  attempts    INTEGER NOT NULL DEFAULT 0,
  runner      TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  result_key  TEXT,
  error       TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX jobs_user ON jobs (user_id, status);
CREATE INDEX jobs_status ON jobs (status, updated_at);
CREATE INDEX jobs_runner ON jobs (runner, status);

-- Daily per-user counters for work that costs container time.
CREATE TABLE usage_daily (
  user_id TEXT NOT NULL,
  day     TEXT NOT NULL,
  kind    TEXT NOT NULL,
  count   INTEGER NOT NULL,
  PRIMARY KEY (user_id, day, kind)
);
