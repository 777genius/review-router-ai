BEGIN;
ALTER TABLE "GitLabProtectedReviewConfig"
  ADD COLUMN "submittedPipelineId" TEXT;
ALTER TABLE "GitLabProtectedReviewConfig"
  ADD CONSTRAINT "gitlab_protected_submission_identity_shape" CHECK (
    "submittedPipelineId" IS NULL OR "submittedPipelineId" ~ '^[1-9][0-9]{0,15}$'
  );
CREATE UNIQUE INDEX "GitLabProtectedReviewConfig_submittedPipelineId_key"
  ON "GitLabProtectedReviewConfig" ("submittedPipelineId");
COMMIT;
