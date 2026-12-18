BEGIN;
-- Older requests did not capture image identity, so do not infer it from today's
-- deployment configuration or accept them for protected admission.
ALTER TABLE "GitLabProtectedReviewConfig" ADD COLUMN "runtimeImage" TEXT;
ALTER TABLE "GitLabProtectedReviewConfig" ADD CONSTRAINT "gitlab_review_runtime_image_shape"
  CHECK ("runtimeImage" IS NULL OR "runtimeImage" ~ '^ghcr[.]io/777genius/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$');
COMMIT;
