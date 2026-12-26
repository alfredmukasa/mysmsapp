-- Finished files people keep are uploads with purpose 'keep' (see worker/src/files.ts), so the same
-- resumable upload, expiry and deletion code looks after them.
CREATE INDEX uploads_kept ON uploads (user_id, purpose, status, expires_at);

-- Which plan the subscription is for: 'monthly' or 'max'.
ALTER TABLE subscriptions ADD COLUMN tier TEXT NOT NULL DEFAULT 'monthly';

-- Where finished files go, and the Google Drive they may go to. `drive_token` is encrypted with a key
-- made from AUTH_SECRET, so the database alone cannot open anybody's Drive.
CREATE TABLE saving (
  user_id      TEXT PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  save_to      TEXT NOT NULL DEFAULT 'device',
  drive_email  TEXT,
  drive_token  TEXT,
  drive_folder TEXT,
  updated_at   INTEGER NOT NULL
);
