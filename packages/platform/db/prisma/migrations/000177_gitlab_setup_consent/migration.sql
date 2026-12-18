BEGIN;

-- Preserve existing discovery intents and grants. Setup authority must be
-- requested explicitly and bound to the same durable, one-use intent.
ALTER TABLE "GitLabConnectionIntent"
  ADD COLUMN "requestedScope" VARCHAR(16) NOT NULL DEFAULT 'read_api',
  ADD CONSTRAINT "gitlab_consent_scope" CHECK ("requestedScope" IN ('read_api', 'api'));
ALTER TABLE "GitLabUserAuthorization"
  DROP CONSTRAINT "gitlab_account_scope",
  ADD CONSTRAINT "gitlab_account_scope" CHECK ("scope" IN ('read_api', 'api')),
  ADD CONSTRAINT "GitLabUserAuthorization_id_userId_key" UNIQUE ("id", "userId");

-- Only identifiers and phases belong here; publisher and human tokens remain
-- in their existing custody. Unique project ownership prevents parallel setup.
CREATE TABLE "GitLabProjectProvisioning" (
  "id" UUID PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "authorizationId" TEXT NOT NULL,
  "authorizationRevision" INTEGER NOT NULL,
  "projectId" VARCHAR(32) NOT NULL UNIQUE,
  "username" VARCHAR(64) NOT NULL UNIQUE,
  "phase" VARCHAR(32) NOT NULL,
  "accountId" VARCHAR(32),
  "tokenId" VARCHAR(32),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "gitlab_project_setup_authorization_owner" FOREIGN KEY ("authorizationId", "userId")
    REFERENCES "GitLabUserAuthorization"("id", "userId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "gitlab_project_setup_ids" CHECK (
    "projectId" ~ '^[1-9][0-9]{0,15}$' AND
    ("accountId" IS NULL OR "accountId" ~ '^[1-9][0-9]{0,15}$') AND
    ("tokenId" IS NULL OR "tokenId" ~ '^[1-9][0-9]{0,15}$') AND
    "username" = 'reviewrouter_' || replace("id"::text, '-', '') AND
    "authorizationRevision" >= 0
  ),
  CONSTRAINT "gitlab_project_setup_phase" CHECK (
    ("phase" IN ('claimed', 'account_pending') AND "accountId" IS NULL AND "tokenId" IS NULL) OR
    ("phase" IN ('account_created', 'membership_pending', 'membership_created', 'token_pending') AND "accountId" IS NOT NULL AND "tokenId" IS NULL) OR
    ("phase" IN ('token_created', 'installing', 'completed', 'suspended') AND "accountId" IS NOT NULL AND "tokenId" IS NOT NULL) OR
    "phase" = 'repair_required'
  )
);
CREATE INDEX "GitLabProjectProvisioning_workspaceId_phase_idx"
  ON "GitLabProjectProvisioning" ("workspaceId", "phase");

DO $gitlab_project_setup_acl$
DECLARE recipient record;
BEGIN
  FOR recipient IN
    SELECT DISTINCT acl.grantee, role.rolname
    FROM pg_catalog.pg_class relation
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      coalesce(relation.relacl, pg_catalog.acldefault('r', relation.relowner))) acl
    LEFT JOIN pg_catalog.pg_roles role ON role.oid = acl.grantee
    WHERE relation.oid = pg_catalog.to_regclass('public."GitLabProjectProvisioning"')
      AND acl.grantee <> relation.relowner
  LOOP
    EXECUTE pg_catalog.format('REVOKE ALL ON TABLE public."GitLabProjectProvisioning" FROM %s CASCADE',
      CASE WHEN recipient.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.quote_ident(recipient.rolname) END);
  END LOOP;
  IF pg_catalog.to_regrole('reviewrouter_web') IS NOT NULL THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."GitLabProjectProvisioning" TO reviewrouter_web;
  END IF;
  IF pg_catalog.to_regrole('reviewrouter_api') IS NOT NULL THEN
    GRANT SELECT ON TABLE public."GitLabProjectProvisioning" TO reviewrouter_api;
  END IF;
END
$gitlab_project_setup_acl$;

COMMIT;
