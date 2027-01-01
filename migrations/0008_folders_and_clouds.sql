-- Which tool made a kept file, so that it goes into the right folder. Empty for files from before this.
ALTER TABLE uploads ADD COLUMN made_by TEXT;
-- A person's Dropbox or OneDrive, to add files from. The token is stored locked, like the one for Google Drive.
CREATE TABLE clouds (
  user_id    TEXT NOT NULL,
  cloud      TEXT NOT NULL,
  token      TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, cloud)
);
-- Files somebody has just chosen in Google's own window. Good for an hour.
CREATE TABLE picks (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  token      TEXT NOT NULL,
  files      TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX picks_user ON picks (user_id);
CREATE INDEX picks_expiry ON picks (expires_at);
