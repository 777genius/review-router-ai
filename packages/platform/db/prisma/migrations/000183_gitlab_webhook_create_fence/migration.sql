BEGIN;
-- An uncertain provider POST must be reconciled by listing before any retry.
ALTER TABLE "GitLabProjectProvisioning"
  ADD COLUMN "webhookCreatePending" BOOLEAN NOT NULL DEFAULT false;
COMMIT;
