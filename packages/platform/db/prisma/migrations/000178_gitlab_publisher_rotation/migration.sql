BEGIN;

-- No credential material is persisted: only the exact replacement identity
-- and the attempt that owns the transition are retained.
ALTER TABLE "GitLabProjectProvisioning"
  ADD COLUMN "rotationAttemptId" UUID,
  ADD COLUMN "replacementTokenId" VARCHAR(32),
  DROP CONSTRAINT "gitlab_project_setup_phase",
  ADD CONSTRAINT "gitlab_project_setup_phase" CHECK (
    ("phase" IN ('claimed', 'account_pending') AND "accountId" IS NULL AND "tokenId" IS NULL AND "rotationAttemptId" IS NULL AND "replacementTokenId" IS NULL) OR
    ("phase" IN ('account_created', 'membership_pending', 'membership_created', 'token_pending') AND "accountId" IS NOT NULL AND "tokenId" IS NULL AND "rotationAttemptId" IS NULL AND "replacementTokenId" IS NULL) OR
    ("phase" IN ('token_created', 'installing', 'completed', 'suspended') AND "accountId" IS NOT NULL AND "tokenId" IS NOT NULL AND "rotationAttemptId" IS NULL AND "replacementTokenId" IS NULL) OR
    ("phase" = 'rotation_create_pending' AND "accountId" IS NOT NULL AND "tokenId" IS NOT NULL AND "rotationAttemptId" IS NOT NULL AND "replacementTokenId" IS NULL) OR
    ("phase" IN ('rotation_file_pending', 'rotation_retire_pending') AND "accountId" IS NOT NULL AND "tokenId" IS NOT NULL AND "rotationAttemptId" IS NOT NULL AND "replacementTokenId" IS NOT NULL AND "replacementTokenId" ~ '^[1-9][0-9]{0,15}$' AND "replacementTokenId" <> "tokenId") OR
    "phase" = 'repair_required'
  );

COMMIT;
