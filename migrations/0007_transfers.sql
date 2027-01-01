-- Files sent with a link (worker/src/transfers.ts). The bytes are in R2 under sent/<id>.
CREATE TABLE transfers (
  id           TEXT PRIMARY KEY,            -- random, and also the address of the link
  user_id      TEXT NOT NULL,
  name         TEXT NOT NULL,
  size         INTEGER NOT NULL,            -- the room it takes: what was announced, then what was stored
  was          INTEGER NOT NULL,            -- before it was made smaller
  part_size    INTEGER NOT NULL,
  packed       INTEGER NOT NULL,            -- 1: a ZIP made while it is sent, so its final size is not known at first
  r2_upload_id TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL,               -- open, ready, shared, stopped (by the owner of the site)
  code         TEXT NOT NULL DEFAULT '',    -- encrypted with a key made from AUTH_SECRET; empty: no code is asked
  tries        INTEGER NOT NULL DEFAULT 0,
  locked_at    INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  touched_at   INTEGER NOT NULL,
  done_at      INTEGER NOT NULL DEFAULT 0,
  expires_at   INTEGER NOT NULL
);
CREATE INDEX transfers_user ON transfers (user_id, expires_at);
CREATE INDEX transfers_expiry ON transfers (expires_at);

CREATE TABLE transfer_parts (
  transfer_id TEXT NOT NULL,
  part        INTEGER NOT NULL,
  etag        TEXT NOT NULL,
  bytes       INTEGER NOT NULL,
  digest      TEXT NOT NULL,                -- what the sender says is in it, so a part that has not changed is not sent twice
  PRIMARY KEY (transfer_id, part)
) WITHOUT ROWID;

CREATE TABLE transfer_reports (
  id          TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL,
  reason      TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX transfer_reports_about ON transfer_reports (transfer_id);
