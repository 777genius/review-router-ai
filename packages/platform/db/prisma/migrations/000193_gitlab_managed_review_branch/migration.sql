BEGIN;

-- The existing provisioning row is the durable owner of the managed branch.
-- A pending provider mutation is not treated as a successful branch receipt.
ALTER TABLE public."GitLabProjectProvisioning"
  ADD COLUMN "managedBranchName" varchar(64),
  ADD COLUMN "managedBranchBaseSha" char(40),
  ADD COLUMN "managedBranchCommitSha" char(40),
  ADD COLUMN "managedBranchRuntimeImage" varchar(256),
  ADD COLUMN "managedBranchBaseHasRootCi" boolean,
  ADD COLUMN "managedBranchState" varchar(24),
  ADD CONSTRAINT "GitLabProjectProvisioning_managed_branch_receipt_check" CHECK (
    ("managedBranchState" IS NULL AND "managedBranchName" IS NULL
      AND "managedBranchBaseSha" IS NULL AND "managedBranchCommitSha" IS NULL
      AND "managedBranchRuntimeImage" IS NULL AND "managedBranchBaseHasRootCi" IS NULL)
    OR
    ("managedBranchState" IS NOT NULL AND "managedBranchState" IN ('create_pending', 'protect_pending', 'ready', 'repair_required')
      AND "managedBranchName" IS NOT NULL AND "managedBranchName" ~ '^reviewrouter/managed-[a-f0-9]{32}$'
      AND "managedBranchBaseSha" IS NOT NULL AND "managedBranchBaseSha" ~ '^[a-f0-9]{40}$'
      AND "managedBranchRuntimeImage" IS NOT NULL AND "managedBranchRuntimeImage" ~ '^ghcr[.]io/777genius/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$'
      AND "managedBranchBaseHasRootCi" IS NOT NULL
      AND ("managedBranchCommitSha" IS NULL OR "managedBranchCommitSha" ~ '^[a-f0-9]{40}$')
      AND ("managedBranchState" NOT IN ('protect_pending', 'ready') OR "managedBranchCommitSha" IS NOT NULL)
      AND ("managedBranchState" <> 'create_pending' OR "managedBranchCommitSha" IS NULL))
  );

COMMIT;
