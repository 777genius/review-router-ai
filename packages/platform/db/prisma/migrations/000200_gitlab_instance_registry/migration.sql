BEGIN;
SET LOCAL lock_timeout = '500ms';

-- Self-managed GitLab instances and the OAuth applications users register on
-- them. Runtime privileges come from the release ACL.
CREATE TABLE public."GitLabInstance" (
  "id" TEXT NOT NULL,
  "baseUrl" VARCHAR(2048) NOT NULL,
  "createdByUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "disabledAt" TIMESTAMPTZ(3),
  CONSTRAINT "GitLabInstance_pkey" PRIMARY KEY ("id"),
  -- GitLab.com is built in; a row for it would take over the product app.
  CONSTRAINT gitlab_instance_origin CHECK (
    "baseUrl" ~ '^https://[a-z0-9.-]+$'
    AND "baseUrl" !~ '^https://([a-z0-9.-]+\.)?gitlab\.com$'
  ),
  CONSTRAINT "GitLabInstance_createdByUserId_fkey" FOREIGN KEY ("createdByUserId")
    REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "GitLabInstance_baseUrl_key" ON public."GitLabInstance" ("baseUrl");

CREATE TABLE public."GitLabInstanceApp" (
  "id" TEXT NOT NULL,
  "instanceId" TEXT NOT NULL,
  "ownerUserId" TEXT NOT NULL,
  "clientId" VARCHAR(256) NOT NULL,
  "encryptedClientSecret" TEXT NOT NULL,
  "isInstanceDefault" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "GitLabInstanceApp_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GitLabInstanceApp_instanceId_fkey" FOREIGN KEY ("instanceId")
    REFERENCES public."GitLabInstance"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "GitLabInstanceApp_ownerUserId_fkey" FOREIGN KEY ("ownerUserId")
    REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "GitLabInstanceApp_instanceId_ownerUserId_key"
  ON public."GitLabInstanceApp" ("instanceId", "ownerUserId");
CREATE INDEX "GitLabInstanceApp_ownerUserId_idx"
  ON public."GitLabInstanceApp" ("ownerUserId");
CREATE UNIQUE INDEX "GitLabInstanceApp_one_default_per_instance"
  ON public."GitLabInstanceApp" ("instanceId") WHERE "isInstanceDefault";

-- The app a consent and its grant belong to. NULL is the GitLab.com product app.
ALTER TABLE public."GitLabUserAuthorization"
  ADD COLUMN "instanceAppId" TEXT,
  ADD CONSTRAINT "GitLabUserAuthorization_instanceAppId_fkey" FOREIGN KEY ("instanceAppId")
    REFERENCES public."GitLabInstanceApp"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT gitlab_account_instance_app CHECK (
    "instanceAppId" IS NULL OR "sourceBaseUrl" <> 'https://gitlab.com');
ALTER TABLE public."GitLabConnectionIntent"
  ADD COLUMN "instanceAppId" TEXT,
  ADD CONSTRAINT "GitLabConnectionIntent_instanceAppId_fkey" FOREIGN KEY ("instanceAppId")
    REFERENCES public."GitLabInstanceApp"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT gitlab_consent_instance_app CHECK (
    "instanceAppId" IS NULL OR "sourceBaseUrl" <> 'https://gitlab.com');

COMMIT;
