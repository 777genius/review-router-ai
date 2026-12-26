BEGIN;
SET LOCAL lock_timeout = '500ms';
ALTER TABLE public."GitLabInstanceApp"
  ADD COLUMN "autoRegistered" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "expectedExternalUserId" VARCHAR(256),
  ADD CONSTRAINT gitlab_automatic_app_personal CHECK (
    NOT "autoRegistered" OR ("expectedExternalUserId" IS NOT NULL AND NOT "isInstanceDefault")
  );
CREATE TABLE public."GitLabInstanceRegistrationAttempt" (
  "id" TEXT PRIMARY KEY,
  "instanceId" TEXT NOT NULL REFERENCES public."GitLabInstance"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "ownerUserId" TEXT NOT NULL REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "externalUserId" VARCHAR(256) NOT NULL,
  "recoveredClientId" VARCHAR(256),
  "status" VARCHAR(16) NOT NULL CHECK ("status" IN ('reserved', 'unknown', 'completed', 'failed')),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "GitLabInstanceRegistrationAttempt_instanceId_ownerUserId_key" UNIQUE ("instanceId", "ownerUserId")
);
COMMIT;
