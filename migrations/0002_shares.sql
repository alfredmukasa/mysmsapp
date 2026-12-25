-- Shared personalized messages. Temporary: the scheduled sweep deletes each one
-- (its D1 row and its R2 card image) once it has expired.
CREATE TABLE shares (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL DEFAULT '',
  text       TEXT NOT NULL,
  card_key   TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX shares_expiry ON shares (expires_at);
