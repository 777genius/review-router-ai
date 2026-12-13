BEGIN;

-- Product OAuth is not a sign-in identity and cannot create or re-parent Users.
-- This increment admits only GitLab.com read_api. Setup authority is separate.
CREATE TABLE "GitLabUserAuthorization" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "sourceBaseUrl" VARCHAR(2048) NOT NULL,
  "clientId" VARCHAR(256) NOT NULL,
  "externalUserId" VARCHAR(32) NOT NULL,
  "login" VARCHAR(256) NOT NULL,
  "scope" VARCHAR(16) NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "status" VARCHAR(24) NOT NULL,
  "encryptedAccessToken" TEXT,
  "encryptedRefreshToken" TEXT,
  "accessTokenExpiresAt" TIMESTAMPTZ(3) NOT NULL,
  "refreshAttemptId" UUID,
  "refreshDeadline" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "gitlab_account_origin" CHECK ("sourceBaseUrl" = 'https://gitlab.com'),
  CONSTRAINT "gitlab_account_scope" CHECK ("scope" = 'read_api'),
  CONSTRAINT "gitlab_account_native_id" CHECK ("externalUserId" ~ '^[1-9][0-9]{0,19}$'),
  CONSTRAINT "gitlab_account_revision" CHECK ("revision" BETWEEN 0 AND 2147483646),
  CONSTRAINT "gitlab_account_status" CHECK (
    ("status" = 'active' AND "encryptedAccessToken" IS NOT NULL AND
      "encryptedRefreshToken" IS NOT NULL AND "refreshAttemptId" IS NULL AND "refreshDeadline" IS NULL) OR
    ("status" = 'refreshing' AND "encryptedAccessToken" IS NOT NULL AND
      "encryptedRefreshToken" IS NOT NULL AND "refreshAttemptId" IS NOT NULL AND "refreshDeadline" IS NOT NULL) OR
    ("status" IN ('revoked', 'reconnect-required') AND "encryptedAccessToken" IS NULL AND
      "encryptedRefreshToken" IS NULL AND "refreshAttemptId" IS NULL AND "refreshDeadline" IS NULL)
  )
);
CREATE UNIQUE INDEX "GitLabUserAuthorization_userId_sourceBaseUrl_key"
  ON "GitLabUserAuthorization" ("userId", "sourceBaseUrl");
CREATE UNIQUE INDEX "GitLabUserAuthorization_sourceBaseUrl_externalUserId_key"
  ON "GitLabUserAuthorization" ("sourceBaseUrl", "externalUserId");

CREATE TABLE "GitLabConnectionIntent" (
  "stateDigest" CHAR(64) PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "sessionDigest" CHAR(64) NOT NULL,
  "sourceBaseUrl" VARCHAR(2048) NOT NULL,
  "clientId" VARCHAR(256) NOT NULL,
  "callbackUrl" VARCHAR(2048) NOT NULL,
  "expectedRevision" INTEGER,
  "encryptedVerifier" TEXT,
  "status" VARCHAR(16) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "claimedAt" TIMESTAMPTZ(3),
  "completedAt" TIMESTAMPTZ(3),
  CONSTRAINT "gitlab_consent_origin" CHECK ("sourceBaseUrl" = 'https://gitlab.com'),
  CONSTRAINT "gitlab_consent_digest" CHECK (
    "stateDigest" ~ '^[0-9a-f]{64}$' AND "sessionDigest" ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT "gitlab_consent_revision" CHECK ("expectedRevision" IS NULL OR
    "expectedRevision" BETWEEN 0 AND 2147483645),
  CONSTRAINT "gitlab_consent_lifetime" CHECK ("expiresAt" > "createdAt" AND
    "expiresAt" <= "createdAt" + INTERVAL '10 minutes'),
  CONSTRAINT "gitlab_consent_status" CHECK (
    ("status" = 'pending' AND "encryptedVerifier" IS NOT NULL AND "claimedAt" IS NULL AND "completedAt" IS NULL) OR
    ("status" = 'claimed' AND "encryptedVerifier" IS NULL AND "claimedAt" IS NOT NULL AND "completedAt" IS NULL) OR
    ("status" = 'completed' AND "encryptedVerifier" IS NULL AND "claimedAt" IS NOT NULL AND "completedAt" IS NOT NULL) OR
    ("status" = 'cancelled' AND "encryptedVerifier" IS NULL AND "completedAt" IS NOT NULL)
  )
);
CREATE INDEX "GitLabConnectionIntent_userId_sourceBaseUrl_expiresAt_idx"
  ON "GitLabConnectionIntent" ("userId", "sourceBaseUrl", "expiresAt");
CREATE INDEX "GitLabConnectionIntent_sessionDigest_status_idx"
  ON "GitLabConnectionIntent" ("sessionDigest", "status");

-- The release owner may have broad default table ACLs. Remove inherited
-- explicit grants before committing these new credential tables.
DO $gitlab_account_acl$
DECLARE relation_name text;
DECLARE recipient record;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['GitLabUserAuthorization', 'GitLabConnectionIntent'] LOOP
    FOR recipient IN
      SELECT DISTINCT acl.grantee, role.rolname
      FROM pg_catalog.pg_class relation
      CROSS JOIN LATERAL pg_catalog.aclexplode(
        coalesce(relation.relacl, pg_catalog.acldefault('r', relation.relowner))) acl
      LEFT JOIN pg_catalog.pg_roles role ON role.oid = acl.grantee
      WHERE relation.oid = pg_catalog.to_regclass(pg_catalog.format('public.%I', relation_name))
        AND acl.grantee <> relation.relowner
    LOOP
      EXECUTE pg_catalog.format('REVOKE ALL ON TABLE public.%I FROM %s CASCADE',
        relation_name, CASE WHEN recipient.grantee = 0 THEN 'PUBLIC'
          ELSE pg_catalog.quote_ident(recipient.rolname) END);
    END LOOP;
    IF pg_catalog.to_regrole('reviewrouter_web') IS NOT NULL THEN
      EXECUTE pg_catalog.format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO reviewrouter_web',
        relation_name);
    END IF;
  END LOOP;
END
$gitlab_account_acl$;

COMMIT;
