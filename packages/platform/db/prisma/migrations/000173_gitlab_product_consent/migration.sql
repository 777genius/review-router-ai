BEGIN;
-- Extend the existing one-use SCM consent owner; historical GitHub rows remain GitHub.
ALTER TABLE "GitHubConnectionIntent"
  ADD COLUMN "provider" VARCHAR(16) NOT NULL DEFAULT 'github',
  ADD COLUMN "providerInstance" VARCHAR(2048),
  ADD COLUMN "actorSnapshot" CHAR(64),
  ADD COLUMN "expectedNativeUserId" VARCHAR(32),
  ADD COLUMN "expectedInventoryRevision" INTEGER,
  ADD COLUMN "resumeContext" JSONB,
  ADD COLUMN "encryptedGrant" TEXT;

ALTER TABLE "GitHubConnectionIntent" DROP CONSTRAINT "GitHubConnectionIntent_purpose";
ALTER TABLE "GitHubConnectionIntent" DROP CONSTRAINT "GitHubConnectionIntent_state";
ALTER TABLE "GitHubConnectionIntent" ADD CONSTRAINT "GitHubConnectionIntent_purpose" CHECK ((
  ("provider" = 'github' AND (
    ("purpose" = 'github-connect' AND "expectedRevision" IS NULL) OR
    ("purpose" = 'github-reconnect' AND "expectedRevision" BETWEEN 0 AND 2147483645)
  )) OR
  ("provider" = 'gitlab' AND "purpose" IN ('gitlab-inventory', 'gitlab-setup') AND
    ("expectedRevision" IS NULL OR "expectedRevision" BETWEEN 0 AND 2147483645))
) IS TRUE);
ALTER TABLE "GitHubConnectionIntent" ADD CONSTRAINT "GitHubConnectionIntent_state" CHECK ((
  ("status" = 'pending' AND "encryptedVerifier" IS NOT NULL AND "claimedAt" IS NULL AND "completedAt" IS NULL AND "encryptedGrant" IS NULL) OR
  ("status" = 'claimed' AND "encryptedVerifier" IS NULL AND "claimedAt" IS NOT NULL AND "completedAt" IS NULL AND "encryptedGrant" IS NULL) OR
  ("provider" = 'gitlab' AND "status" = 'confirming' AND "encryptedVerifier" IS NULL AND "claimedAt" IS NOT NULL AND "completedAt" IS NULL AND "encryptedGrant" IS NOT NULL) OR
  ("status" = 'completed' AND "encryptedVerifier" IS NULL AND "claimedAt" IS NOT NULL AND "completedAt" IS NOT NULL AND "encryptedGrant" IS NULL) OR
  ("status" = 'cancelled' AND "encryptedVerifier" IS NULL AND "completedAt" IS NOT NULL AND "encryptedGrant" IS NULL)
) IS TRUE);
ALTER TABLE "GitHubConnectionIntent" ADD CONSTRAINT "scm_consent_provider_fields" CHECK ((
  ("provider" = 'github' AND "providerInstance" IS NULL AND "actorSnapshot" IS NULL AND "expectedNativeUserId" IS NULL AND "expectedInventoryRevision" IS NULL AND "resumeContext" IS NULL AND "encryptedGrant" IS NULL) OR
  ("provider" = 'gitlab' AND "providerInstance" IS NOT NULL AND "actorSnapshot" ~ '^[0-9a-f]{64}$' AND
    "expectedGithubUserId" IS NULL AND "resumeContext" IS NOT NULL AND
    octet_length("resumeContext"::text) <= 16384 AND
    ("expectedNativeUserId" IS NULL OR "expectedNativeUserId" ~ '^[1-9][0-9]{0,18}$') AND
    (("purpose" = 'gitlab-inventory' AND "expectedInventoryRevision" IS NULL) OR
      ("purpose" = 'gitlab-setup' AND "expectedInventoryRevision" BETWEEN 0 AND 2147483645)))
) IS TRUE);
CREATE INDEX "scm_consent_expiry_idx" ON "GitHubConnectionIntent" ("provider", "expiresAt", "stateDigest");

-- These are product grants. They never enroll a native login or central binding.
CREATE TABLE "GitLabUserAuthorization" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "providerInstance" VARCHAR(2048) NOT NULL,
  "clientId" VARCHAR(256) NOT NULL,
  "purpose" VARCHAR(16) NOT NULL,
  "nativeUserId" VARCHAR(32) NOT NULL,
  "login" VARCHAR(256) NOT NULL,
  "grantedScopes" TEXT[] NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "status" VARCHAR(24) NOT NULL,
  "encryptedAccessToken" TEXT,
  "encryptedRefreshToken" TEXT,
  "accessTokenExpiresAt" TIMESTAMPTZ(3) NOT NULL,
  "inventoryRevision" INTEGER,
  "sessionDigest" CHAR(64),
  "setupContext" JSONB,
  "setupExpiresAt" TIMESTAMPTZ(3),
  "refreshAttemptId" UUID,
  "refreshDeadline" TIMESTAMPTZ(3),
  "consentedAt" TIMESTAMPTZ(3) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "gitlab_grant_revision" CHECK ("revision" BETWEEN 0 AND 2147483646),
  CONSTRAINT "gitlab_grant_native_id" CHECK ("nativeUserId" ~ '^[1-9][0-9]{0,18}$'),
  CONSTRAINT "gitlab_grant_purpose" CHECK ((
    ("purpose" = 'inventory' AND "inventoryRevision" IS NULL AND "sessionDigest" IS NULL AND "setupContext" IS NULL AND "setupExpiresAt" IS NULL AND "grantedScopes" = ARRAY['read_api']::TEXT[]) OR
    ("purpose" = 'setup' AND "inventoryRevision" BETWEEN 0 AND 2147483645 AND "sessionDigest" ~ '^[0-9a-f]{64}$' AND "setupContext" IS NOT NULL AND
      octet_length("setupContext"::text) <= 16384 AND "encryptedRefreshToken" IS NULL AND
      "setupExpiresAt" > "consentedAt" AND "setupExpiresAt" <= "consentedAt" + INTERVAL '10 minutes' AND
      "grantedScopes" = ARRAY['api']::TEXT[])
  ) IS TRUE),
  CONSTRAINT "gitlab_grant_state" CHECK ((
    ("status" = 'active' AND "encryptedAccessToken" IS NOT NULL AND "refreshAttemptId" IS NULL AND "refreshDeadline" IS NULL) OR
    ("status" = 'in-use' AND "purpose" = 'setup' AND "encryptedAccessToken" IS NOT NULL AND "refreshAttemptId" IS NOT NULL AND "refreshDeadline" IS NULL) OR
    ("status" = 'refreshing' AND "purpose" = 'inventory' AND "encryptedAccessToken" IS NOT NULL AND "encryptedRefreshToken" IS NOT NULL AND "refreshAttemptId" IS NOT NULL AND "refreshDeadline" IS NOT NULL) OR
    ("status" IN ('revoked', 'reconnect-required') AND "encryptedAccessToken" IS NULL AND "encryptedRefreshToken" IS NULL AND "refreshAttemptId" IS NULL AND "refreshDeadline" IS NULL)
  ) IS TRUE),
  CONSTRAINT "gitlab_grant_owner_key" UNIQUE ("userId", "providerInstance", "clientId", "purpose"),
  CONSTRAINT "gitlab_grant_native_owner_key" UNIQUE ("providerInstance", "nativeUserId", "purpose")
);
CREATE INDEX "gitlab_grant_setup_expiry_idx" ON "GitLabUserAuthorization" ("purpose", "setupExpiresAt");
CREATE INDEX "gitlab_grant_refresh_expiry_idx" ON "GitLabUserAuthorization" ("status", "refreshDeadline");
COMMIT;
