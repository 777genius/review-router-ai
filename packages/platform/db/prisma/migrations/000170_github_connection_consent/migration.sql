BEGIN;
-- SCM metadata belongs to this grant, never to a sign-in identity binding.
ALTER TABLE "GitHubUserAuthorization" ADD COLUMN "githubLogin" TEXT;
-- Consent-only logout denial survives intents, grants and user deletion.
CREATE TABLE "GitHubConsentSessionFence" (
  "sessionDigest" CHAR(64) PRIMARY KEY,
  "closedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "GitHubConsentSessionFence_digest" CHECK ("sessionDigest" ~ '^[0-9a-f]{64}$')
);
CREATE TABLE "GitHubConnectionIntent" (
  "stateDigest" CHAR(64) PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "sessionDigest" CHAR(64) NOT NULL,
  "appSlug" VARCHAR(256) NOT NULL,
  "clientId" VARCHAR(256) NOT NULL,
  "callbackUrl" VARCHAR(2048) NOT NULL,
  "purpose" VARCHAR(32) NOT NULL,
  "expectedRevision" INTEGER,
  "expectedGithubUserId" BIGINT,
  "encryptedVerifier" TEXT,
  "status" VARCHAR(16) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "claimedAt" TIMESTAMPTZ(3),
  "completedAt" TIMESTAMPTZ(3),
  CONSTRAINT "GitHubConnectionIntent_digest" CHECK (
    "stateDigest" ~ '^[0-9a-f]{64}$' AND "sessionDigest" ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT "GitHubConnectionIntent_purpose" CHECK ((
    ("purpose" = 'github-connect' AND "expectedRevision" IS NULL) OR
    ("purpose" = 'github-reconnect' AND "expectedRevision" BETWEEN 0 AND 2147483645)
  ) IS TRUE),
  CONSTRAINT "GitHubConnectionIntent_lifetime" CHECK (
    "expiresAt" > "createdAt" AND "expiresAt" <= "createdAt" + interval '10 minutes'
  ),
  CONSTRAINT "GitHubConnectionIntent_state" CHECK (
    ("status" = 'pending' AND "encryptedVerifier" IS NOT NULL AND "claimedAt" IS NULL AND "completedAt" IS NULL) OR
    ("status" = 'claimed' AND "encryptedVerifier" IS NULL AND "claimedAt" IS NOT NULL AND "completedAt" IS NULL) OR
    ("status" = 'completed' AND "encryptedVerifier" IS NULL AND "claimedAt" IS NOT NULL AND "completedAt" IS NOT NULL) OR
    ("status" = 'cancelled' AND "encryptedVerifier" IS NULL AND "completedAt" IS NOT NULL)
  )
);
CREATE INDEX "GitHubConnectionIntent_userId_appSlug_expiresAt_idx"
  ON "GitHubConnectionIntent" ("userId", "appSlug", "expiresAt");
CREATE INDEX "GitHubConnectionIntent_sessionDigest_status_idx"
  ON "GitHubConnectionIntent" ("sessionDigest", "status");
COMMIT;
