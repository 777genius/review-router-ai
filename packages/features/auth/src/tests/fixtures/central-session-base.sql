-- Minimal auth/workspace schema for the current client; central tables are added separately.
-- Native tests reuse this fixture; it does not qualify unrelated historical migrations.
CREATE TYPE "ScmProvider" AS ENUM ('github', 'gitlab');
CREATE TYPE "WorkspaceRole" AS ENUM ('owner', 'admin', 'member');
CREATE TYPE "WorkspaceDeletionState" AS ENUM ('active', 'delete_pending', 'deleted');
CREATE TABLE "User" (
  "id" TEXT PRIMARY KEY,
  "githubUserId" BIGINT UNIQUE,
  "githubLogin" TEXT,
  "primaryEmail" TEXT,
  "avatarUrl" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "UserExternalIdentity" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "provider" "ScmProvider" NOT NULL,
  "providerInstance" TEXT,
  "externalUserId" TEXT NOT NULL,
  "login" TEXT NOT NULL,
  "primaryEmail" TEXT,
  "avatarUrl" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  UNIQUE ("provider", "externalUserId"),
  UNIQUE ("userId", "provider")
);
CREATE TABLE "Workspace" (
  "id" TEXT PRIMARY KEY,
  "slug" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "reviewDraftPullRequests" BOOLEAN NOT NULL DEFAULT TRUE,
  "providerManagementAdminOnly" BOOLEAN NOT NULL DEFAULT FALSE,
  "deletionState" "WorkspaceDeletionState" NOT NULL DEFAULT 'active',
  "deletionRevision" INTEGER NOT NULL DEFAULT 1,
  "deletionTombstonedAt" TIMESTAMP(3),
  "personalOwnerUserId" TEXT UNIQUE REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "WorkspaceMember" (
  "id" TEXT PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "userId" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "githubLogin" TEXT,
  "role" "WorkspaceRole" NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  UNIQUE ("workspaceId", "userId"),
  UNIQUE ("workspaceId", "githubLogin")
);
