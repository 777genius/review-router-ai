BEGIN;
SET LOCAL lock_timeout = '500ms';

-- The runner tag chosen at setup. It is our record of what the managed job may
-- contain: the branch content is checked against it and never supplies it.
ALTER TABLE public."GitLabProjectProvisioning"
  ADD COLUMN "managedBranchRunnerTag" varchar(64),
  ADD CONSTRAINT "GitLabProjectProvisioning_managed_branch_runner_tag_check" CHECK (
    "managedBranchRunnerTag" IS NULL
    OR ("managedBranchState" IS NOT NULL
      AND "sourceBaseUrl" <> 'https://gitlab.com'
      AND "managedBranchRunnerTag" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')
  );

COMMIT;
