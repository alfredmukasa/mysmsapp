-- People and their sign-ins. The names and columns are the ones better-auth expects
-- (worker/test/accounts.test.ts fails if a new version of it needs something else).
CREATE TABLE "user" (
  "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "email" TEXT NOT NULL UNIQUE, "emailVerified" INTEGER NOT NULL,
  "image" TEXT, "createdAt" DATE NOT NULL, "updatedAt" DATE NOT NULL
);
CREATE TABLE "session" (
  "id" TEXT NOT NULL PRIMARY KEY, "expiresAt" DATE NOT NULL, "token" TEXT NOT NULL UNIQUE, "createdAt" DATE NOT NULL, "updatedAt" DATE NOT NULL,
  "ipAddress" TEXT, "userAgent" TEXT, "userId" TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE
);
CREATE TABLE "account" (
  "id" TEXT NOT NULL PRIMARY KEY, "accountId" TEXT NOT NULL, "providerId" TEXT NOT NULL, "userId" TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "accessToken" TEXT, "refreshToken" TEXT, "idToken" TEXT, "accessTokenExpiresAt" DATE, "refreshTokenExpiresAt" DATE, "scope" TEXT, "password" TEXT,
  "createdAt" DATE NOT NULL, "updatedAt" DATE NOT NULL
);
CREATE TABLE "verification" (
  "id" TEXT NOT NULL PRIMARY KEY, "identifier" TEXT NOT NULL, "value" TEXT NOT NULL, "expiresAt" DATE NOT NULL, "createdAt" DATE NOT NULL, "updatedAt" DATE NOT NULL
);
CREATE TABLE "rateLimit" ("id" TEXT NOT NULL PRIMARY KEY, "key" TEXT NOT NULL UNIQUE, "count" INTEGER NOT NULL, "lastRequest" BIGINT NOT NULL);
CREATE INDEX "session_userId_idx" ON "session" ("userId");
CREATE INDEX "account_userId_idx" ON "account" ("userId");
CREATE INDEX "verification_identifier_idx" ON "verification" ("identifier");

-- What Stripe last told us about each person's plan. Stripe holds the cards; nothing here can charge anyone.
CREATE TABLE subscriptions (
  user_id         TEXT PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  customer_id     TEXT UNIQUE,
  subscription_id TEXT,
  status          TEXT NOT NULL DEFAULT 'none',
  paid_until      INTEGER NOT NULL DEFAULT 0,
  cancel_at_end   INTEGER NOT NULL DEFAULT 0,
  checkout_id     TEXT,
  updated_at      INTEGER NOT NULL
);

-- One free try per person. `person` is a keyed hash of the email address, so it says nothing by itself
-- but still counts after an account is deleted and made again. `use_id` is empty while the try is unused.
CREATE TABLE free_tries (
  person  TEXT PRIMARY KEY,
  use_id  TEXT UNIQUE,
  used_at INTEGER NOT NULL,
  returns INTEGER NOT NULL DEFAULT 0
);
ALTER TABLE jobs ADD COLUMN free INTEGER NOT NULL DEFAULT 0;
