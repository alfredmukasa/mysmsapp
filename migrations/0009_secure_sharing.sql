-- Secure file sharing (worker/src/sharing). Only people who were invited by email can open a file, and only
-- after every file in the transfer was checked for malware. Additive: the older `transfers` tables stay as they
-- are, nothing can be sent or opened through them any more, and the sweep deletes what is left at its own deadline.
-- Times are milliseconds since 1970, UTC. Ids are random and say nothing about a person or a file.

CREATE TABLE share_transfers (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL,
  -- uploading, checking, ready, unchecked (the check could not finish), blocked. Whether it is over is `closed_at`.
  state          TEXT NOT NULL CHECK (state IN ('uploading', 'checking', 'ready', 'unchecked', 'blocked')),
  days           INTEGER NOT NULL CHECK (days BETWEEN 1 AND 7),
  files          INTEGER NOT NULL,
  bytes          INTEGER NOT NULL,           -- the room it takes, reserved before the upload starts
  download_limit INTEGER NOT NULL CHECK (download_limit BETWEEN 1 AND 20), -- of each file, for each person
  notify         INTEGER NOT NULL DEFAULT 0, -- 1: tell the sender about downloads
  early          INTEGER NOT NULL DEFAULT 0, -- 1: delete once everybody has received everything
  created_at     INTEGER NOT NULL,
  touched_at     INTEGER NOT NULL,
  finished_at    INTEGER NOT NULL DEFAULT 0, -- when the last file had arrived. The deadline counts from here
  expires_at     INTEGER NOT NULL,           -- while uploading: when an unfinished upload is given up
  held_by        TEXT NOT NULL DEFAULT '',   -- the case that holds it, while somebody looks at it
  closed_at      INTEGER NOT NULL DEFAULT 0, -- nothing can be opened from then on, whatever else is stored
  closed_why     TEXT NOT NULL DEFAULT '',   -- expired, revoked, deleted, detected, unsupported, unchecked, unfinished, received, plan, removed, account
  purge_at       INTEGER NOT NULL DEFAULT 0, -- when its files are to be deleted
  purged_at      INTEGER NOT NULL DEFAULT 0, -- when storage was found empty
  CHECK (finished_at = 0 OR expires_at <= finished_at + 604800000)
);
CREATE INDEX share_transfers_user ON share_transfers (user_id, created_at);
CREATE INDEX share_transfers_open ON share_transfers (closed_at, expires_at);
CREATE INDEX share_transfers_purge ON share_transfers (purged_at, purge_at);

-- Kept by the database itself, so no later change to the app can undo them.
CREATE TRIGGER share_transfers_deadline BEFORE UPDATE OF finished_at, expires_at ON share_transfers
WHEN OLD.finished_at != 0 AND (NEW.finished_at != OLD.finished_at OR NEW.expires_at > OLD.expires_at)
BEGIN SELECT RAISE(ABORT, 'a deadline never moves later'); END;
CREATE TRIGGER share_transfers_closed BEFORE UPDATE OF closed_at, state ON share_transfers
WHEN OLD.closed_at != 0 AND (NEW.closed_at != OLD.closed_at OR NEW.state != OLD.state)
BEGIN SELECT RAISE(ABORT, 'a closed transfer stays closed'); END;

CREATE TABLE share_objects (
  id           TEXT PRIMARY KEY,
  transfer_id  TEXT NOT NULL REFERENCES share_transfers (id) ON DELETE CASCADE,
  position     INTEGER NOT NULL,
  name         TEXT NOT NULL,                -- what people see. Never part of a storage path
  ext          TEXT NOT NULL,
  size         INTEGER NOT NULL,
  part_size    INTEGER NOT NULL,
  upload_id    TEXT NOT NULL DEFAULT '',
  state        TEXT NOT NULL CHECK (state IN ('uploading', 'pending', 'scanning', 'clean', 'detected', 'unsupported', 'skipped', 'failed', 'timeout', 'gone')),
  reason       TEXT NOT NULL DEFAULT '',     -- a short code, never text from the file
  etag         TEXT NOT NULL DEFAULT '',     -- of the copy in quarantine, with its version: which bytes were checked
  version      TEXT NOT NULL DEFAULT '',
  scan_id      TEXT NOT NULL DEFAULT '',     -- the check that may write a result now
  scans        INTEGER NOT NULL DEFAULT 0,
  sha256       TEXT NOT NULL DEFAULT '',     -- computed by the scanner from what it read
  engine       TEXT NOT NULL DEFAULT '',
  signatures   INTEGER NOT NULL DEFAULT 0,   -- when the malware signatures it used were made
  scan_ms      INTEGER NOT NULL DEFAULT 0,
  checked_at   INTEGER NOT NULL DEFAULT 0,
  approved_key TEXT NOT NULL DEFAULT '',     -- the only copy that can be downloaded
  approved_etag TEXT NOT NULL DEFAULT '',
  UNIQUE (transfer_id, position),
  CHECK (state != 'clean' OR (sha256 != '' AND scan_id != '' AND checked_at > 0))
);

CREATE TABLE share_parts (
  object_id TEXT NOT NULL REFERENCES share_objects (id) ON DELETE CASCADE,
  part      INTEGER NOT NULL,
  etag      TEXT NOT NULL,
  bytes     INTEGER NOT NULL,
  digest    TEXT NOT NULL,                   -- what the sender says is in it, so an unchanged part is not sent twice
  PRIMARY KEY (object_id, part)
) WITHOUT ROWID;

CREATE TABLE share_recipients (
  id           TEXT PRIMARY KEY,
  transfer_id  TEXT NOT NULL REFERENCES share_transfers (id) ON DELETE CASCADE,
  email        TEXT NOT NULL,                -- emptied when the files are deleted
  address_hash TEXT NOT NULL,                -- keyed, to keep to limits without knowing the address
  state        TEXT NOT NULL CHECK (state IN ('waiting', 'invited', 'undelivered', 'removed')),
  turn         INTEGER NOT NULL DEFAULT 0,   -- goes up with every new invitation; older sessions stop working
  token_hash   TEXT UNIQUE,                  -- of the secret in the link. The secret itself is stored nowhere
  invited_at   INTEGER NOT NULL DEFAULT 0,
  opened_at    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (transfer_id, address_hash)
);

-- One browser that opened an invitation. It may ask for a code and report; only until `open_until` may it start a
-- download, which a correct code allows for a quarter of an hour.
CREATE TABLE share_sessions (
  id           TEXT PRIMARY KEY,             -- in the address of its requests, and no secret
  recipient_id TEXT NOT NULL REFERENCES share_recipients (id) ON DELETE CASCADE,
  transfer_id  TEXT NOT NULL,
  turn         INTEGER NOT NULL,
  secret_hash  TEXT NOT NULL,                -- of the cookie
  state        TEXT NOT NULL CHECK (state IN ('live', 'ended')),
  open_until   INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
);
CREATE INDEX share_sessions_recipient ON share_sessions (recipient_id, created_at);
CREATE INDEX share_sessions_expiry ON share_sessions (expires_at);

-- A code sent by email: to somebody who was invited, or to a sender to prove that the address is theirs.
CREATE TABLE share_codes (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('open', 'sender', 'staff')),
  subject    TEXT NOT NULL,                  -- the recipient's id, or the one of the account
  session_id TEXT NOT NULL,
  mac        TEXT NOT NULL DEFAULT '',       -- keyed. The code itself is stored nowhere
  state      TEXT NOT NULL CHECK (state IN ('asked', 'sent', 'used', 'void')),
  tries      INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX share_codes_subject ON share_codes (subject, created_at);
CREATE INDEX share_codes_expiry ON share_codes (expires_at);

-- One download of one file by one person. Carrying on with it does not count again.
CREATE TABLE share_downloads (
  id           TEXT PRIMARY KEY,
  transfer_id  TEXT NOT NULL,
  recipient_id TEXT NOT NULL REFERENCES share_recipients (id) ON DELETE CASCADE,
  object_id    TEXT NOT NULL,
  session_id   TEXT NOT NULL,
  requests     INTEGER NOT NULL DEFAULT 0,
  bytes        INTEGER NOT NULL DEFAULT 0,   -- promised so far, over all its requests
  started_at   INTEGER NOT NULL,
  until        INTEGER NOT NULL,             -- it can be carried on with until then
  done_at      INTEGER NOT NULL DEFAULT 0    -- when every byte had been handed over
);
CREATE INDEX share_downloads_who ON share_downloads (recipient_id, object_id);
CREATE INDEX share_downloads_transfer ON share_downloads (transfer_id);
-- What was handed over. `sure` is 0 for a stretch that broke off, until the browser carries on from inside it.
CREATE TABLE share_ranges (
  download_id TEXT NOT NULL REFERENCES share_downloads (id) ON DELETE CASCADE,
  a           INTEGER NOT NULL,
  b           INTEGER NOT NULL,
  sure        INTEGER NOT NULL
);
CREATE INDEX share_ranges_download ON share_ranges (download_id);

-- Work that must not get lost. Written in the same step as the change that needs it; a queue message only says "look".
CREATE TABLE share_tasks (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('scan', 'invite', 'code', 'notice', 'purge')),
  ref         TEXT NOT NULL,
  state       TEXT NOT NULL CHECK (state IN ('queued', 'running', 'done', 'dead')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  run_at      INTEGER NOT NULL,
  lease_until INTEGER NOT NULL DEFAULT 0,
  error       TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  UNIQUE (kind, ref)
);
CREATE INDEX share_tasks_due ON share_tasks (state, run_at);

-- What people chose for new transfers. Only things that make sharing stricter, or messages to themselves.
CREATE TABLE share_prefs (
  user_id    TEXT PRIMARY KEY,
  days       INTEGER NOT NULL DEFAULT 7 CHECK (days BETWEEN 1 AND 7),
  notify     INTEGER NOT NULL DEFAULT 0,
  early      INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
-- Senders who showed that the mailbox of their account is theirs.
CREATE TABLE share_senders (
  user_id   TEXT PRIMARY KEY,
  email     TEXT NOT NULL,
  proven_at INTEGER NOT NULL
);
-- People who want no invitations, from one sender or (empty) from anybody. Only keyed hashes of addresses.
CREATE TABLE share_refusals (
  address_hash TEXT NOT NULL,
  sender_id    TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (address_hash, sender_id)
) WITHOUT ROWID;
-- Bytes sent in and checked, for each sender and for everyone ('everyone'), by month and day.
CREATE TABLE share_usage (
  who    TEXT NOT NULL,
  period TEXT NOT NULL,                      -- 2027-01 or 2027-01-31
  bytes  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (who, period)
) WITHOUT ROWID;

CREATE TABLE abuse_cases (
  id           TEXT PRIMARY KEY,
  number       TEXT NOT NULL UNIQUE,         -- what the reporter gets. Random, and says nothing
  source       TEXT NOT NULL CHECK (source IN ('report', 'scanner')),
  category     TEXT NOT NULL CHECK (category IN ('malware', 'phishing', 'privacy', 'copyright', 'harassment', 'child_safety', 'illegal', 'other')),
  severity     INTEGER NOT NULL CHECK (severity BETWEEN 1 AND 4), -- 1 is the most urgent
  state        TEXT NOT NULL CHECK (state IN ('new', 'open', 'held', 'removed', 'resolved', 'appealed')),
  transfer_id  TEXT NOT NULL DEFAULT '',     -- empty when the report does not match anything. The reporter is not told
  sender_id    TEXT NOT NULL DEFAULT '',
  details      TEXT NOT NULL DEFAULT '',     -- encrypted: what the reporter wrote, how to reach them, rights details
  reporter     TEXT NOT NULL DEFAULT '',     -- keyed hash of the network, to notice repeats
  assigned_to  TEXT NOT NULL DEFAULT '',
  repeats      INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  due_at       INTEGER NOT NULL,
  settled_at   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX abuse_cases_queue ON abuse_cases (settled_at, severity, due_at);
CREATE INDEX abuse_cases_transfer ON abuse_cases (transfer_id);
CREATE TABLE abuse_actions (
  id      TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES abuse_cases (id) ON DELETE CASCADE,
  actor   TEXT NOT NULL,                     -- an account id, 'sender', 'reporter' or 'system'
  action  TEXT NOT NULL,
  reason  TEXT NOT NULL DEFAULT '',          -- encrypted when a person wrote it
  at      INTEGER NOT NULL
);
CREATE INDEX abuse_actions_case ON abuse_actions (case_id, at);

-- What happened, in ids and codes only: no names, addresses, links, codes or IP addresses. Kept for 90 days.
CREATE TABLE security_events (
  id      TEXT PRIMARY KEY,
  at      INTEGER NOT NULL,
  kind    TEXT NOT NULL,
  role    TEXT NOT NULL,                     -- sender, recipient, visitor, staff, system
  actor   TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',          -- usually a transfer
  code    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX security_events_at ON security_events (at);
CREATE INDEX security_events_subject ON security_events (subject, at);

-- Proof that files were deleted. Outlives the transfer, and holds nothing about what was in it.
CREATE TABLE share_deletions (
  transfer_id TEXT PRIMARY KEY,
  why         TEXT NOT NULL,
  closed_at   INTEGER NOT NULL,
  due_at      INTEGER NOT NULL,
  deleted_at  INTEGER NOT NULL,
  objects     INTEGER NOT NULL,              -- how many were removed from storage
  attempts    INTEGER NOT NULL
);
-- Warnings that are on now, so each is mailed once and not every five minutes.
CREATE TABLE share_alerts (
  kind      TEXT PRIMARY KEY,
  since     INTEGER NOT NULL,
  mailed_at INTEGER NOT NULL DEFAULT 0,
  count     INTEGER NOT NULL DEFAULT 0
);
-- Small things the checks remember between runs: where the search for stray files is, and how the scanner is.
CREATE TABLE share_state (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
