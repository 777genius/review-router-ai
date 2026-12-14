BEGIN;

-- This immutable receipt is useful only together with the existing fenced
-- ReviewRequestedIntent. It contains no token or provider credential.
CREATE TABLE "GitLabProtectedReviewConfig" (
  "requestId" TEXT PRIMARY KEY,
  "protectedBranch" TEXT NOT NULL,
  "configSha" TEXT NOT NULL,
  "configRefUri" TEXT NOT NULL,
  "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GitLabProtectedReviewConfig_request_fkey"
    FOREIGN KEY ("requestId") REFERENCES "ReviewRequestedIntent"("requestId")
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT "GitLabProtectedReviewConfig_shape" CHECK (
    length("protectedBranch") BETWEEN 1 AND 255
    AND "protectedBranch" !~ '[[:space:][:cntrl:]]'
    AND "configSha" ~ '^[a-f0-9]{40}$'
    AND length("configRefUri") BETWEEN 1 AND 2048
    AND "configRefUri" !~ '[[:space:][:cntrl:]]'
  )
);

COMMIT;
