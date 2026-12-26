-- Admin-editable settings that take effect at runtime. Only an allowlist of non-secret keys
-- (see worker/src/settings.ts) is ever read back onto the environment; secrets never live here.
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- A record of what administrators did, for accountability. It never holds a secret value.
CREATE TABLE admin_log (
  id      TEXT PRIMARY KEY,
  actor   TEXT NOT NULL,
  action  TEXT NOT NULL,
  target  TEXT,
  detail  TEXT,
  at      INTEGER NOT NULL
);
CREATE INDEX admin_log_at_idx ON admin_log (at);

-- A suspended person cannot sign in or use any tool. Set from the admin panel; cleared the same way.
ALTER TABLE "user" ADD COLUMN "suspended" INTEGER NOT NULL DEFAULT 0;
