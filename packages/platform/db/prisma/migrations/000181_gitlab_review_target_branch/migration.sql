BEGIN;
-- Existing unfinished receipts have no trustworthy target; they remain denied.
ALTER TABLE "GitLabProtectedReviewConfig" ADD COLUMN "targetBranch" TEXT;
ALTER TABLE "GitLabProtectedReviewConfig" ADD CONSTRAINT "gitlab_review_target_branch_shape"
  CHECK ("targetBranch" IS NULL OR (length("targetBranch") BETWEEN 1 AND 1024 AND "targetBranch" !~ '[[:space:][:cntrl:]]'));
COMMIT;
