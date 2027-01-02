import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { GitHubConnectionActor } from "../domain/github-connection";
import { PrismaGitHubConnectionStore } from "../infrastructure/prisma/prisma-github-connection-store";
import {
  centralAdmission,
  createCentralSessionTestDatabase,
} from "./central-session-postgres-fixture";
import { connectionTestEnvironment } from "./github-connection-oauth-fixture";

export async function createConnectionTestDatabase(adminUrl: string) {
  const database = await createCentralSessionTestDatabase(adminUrl);
  try {
    // Scalar columns match the current Prisma models for SCM asset preservation.
    // Unrelated relations remain outside this fixture; auth and consent still
    // run their unchanged owning migrations on real PostgreSQL.
    await database.sql.query(`
      CREATE TYPE "GitHubInstallationStatus" AS ENUM ('pending', 'active', 'suspended', 'removed', 'permission_error', 'sync_error');
      CREATE TYPE "RepositoryVisibility" AS ENUM ('public', 'private', 'internal');
      CREATE TYPE "RepositorySetupStatus" AS ENUM ('not_configured', 'setup_pr_open', 'configured', 'needs_attention');
      CREATE TABLE "GitHubInstallation" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "githubInstallationId" BIGINT NOT NULL UNIQUE,
        "accountLogin" TEXT NOT NULL,
        "accountType" TEXT NOT NULL,
        "accountAvatarUrl" TEXT,
        "repositorySelection" TEXT NOT NULL,
        "inventoryGeneration" BIGINT NOT NULL DEFAULT 0,
        "status" "GitHubInstallationStatus" NOT NULL DEFAULT 'active',
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL
      );
      CREATE INDEX "GitHubInstallation_fixture_0_idx" ON "GitHubInstallation" ("workspaceId", "status");
      CREATE TABLE "RepositoryConnection" (
        "retiredAt" timestamp(3),
        "id" TEXT NOT NULL PRIMARY KEY,
        "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "provider" "ScmProvider" NOT NULL DEFAULT 'github',
        "sourceBaseUrl" TEXT NOT NULL DEFAULT 'https://github.com',
        "externalRepositoryId" TEXT NOT NULL,
        "scmRepositoryIdentityId" TEXT,
        "installationId" TEXT REFERENCES "GitHubInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "githubRepositoryId" BIGINT UNIQUE,
        "gitlabInstallationId" TEXT,
        "owner" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "fullName" TEXT NOT NULL,
        "defaultBranch" TEXT NOT NULL,
        "visibility" "RepositoryVisibility" NOT NULL,
        "selected" BOOLEAN NOT NULL DEFAULT true,
        "archived" BOOLEAN NOT NULL DEFAULT false,
        "stargazersCount" INTEGER NOT NULL DEFAULT 0,
        "setupStatus" "RepositorySetupStatus" NOT NULL DEFAULT 'not_configured',
        "inventoryGeneration" BIGINT NOT NULL DEFAULT 0,
        "lifecycleResolutionMode" TEXT NOT NULL DEFAULT 'legacy_open',
        "lifecycleResolutionActivatedAt" TIMESTAMP(3),
        "lifecycleResolutionActivationVersion" INTEGER NOT NULL DEFAULT 0,
        "lifecycleResolutionWriterDigest" TEXT,
        "lifecycleResolutionBootstrapJson" JSONB,
        "lastSyncedAt" TIMESTAMP(3),
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,
        UNIQUE ("provider", "externalRepositoryId", "sourceBaseUrl"),
        UNIQUE ("workspaceId", "provider", "fullName", "sourceBaseUrl"),
        UNIQUE ("id", "workspaceId"),
        UNIQUE ("id", "workspaceId", "scmRepositoryIdentityId")
      );
      CREATE INDEX "RepositoryConnection_fixture_0_idx" ON "RepositoryConnection" ("installationId");
      CREATE INDEX "RepositoryConnection_fixture_1_idx" ON "RepositoryConnection" ("gitlabInstallationId");
      CREATE INDEX "RepositoryConnection_fixture_2_idx" ON "RepositoryConnection" ("workspaceId", "setupStatus");
      CREATE INDEX "RepositoryConnection_fixture_3_idx" ON "RepositoryConnection" ("workspaceId", "provider", "sourceBaseUrl", "selected", "fullName");
      CREATE TABLE "WorkspaceEntitlement" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "workspaceId" TEXT NOT NULL UNIQUE REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "plan" TEXT NOT NULL DEFAULT 'free_beta',
        "status" TEXT NOT NULL DEFAULT 'active',
        "limits" JSONB NOT NULL,
        "flags" JSONB NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX "WorkspaceEntitlement_fixture_0_idx" ON "WorkspaceEntitlement" ("plan", "status");
    `);
    for (const migration of [
      "000012_github_user_repository_access",
      "000161_github_authorization_revision",
      "000170_github_connection_consent",
    ]) {
      await database.sql.query(
        await readFile(
          new URL(
            `../../../../platform/db/prisma/migrations/${migration}/migration.sql`,
            import.meta.url,
          ),
          "utf8",
        ),
      );
    }
  } catch (error) {
    await database.close();
    throw error;
  }
  const store = new PrismaGitHubConnectionStore(
    database.prisma,
    connectionTestEnvironment,
  );
  return {
    ...database,
    store,
    async reset(): Promise<void> {
      await database.sql
        .query(`TRUNCATE "CentralLifecycleInbox", "CentralLifecycleFloor", "RepositoryPermissionCache", "GitHubUserAuthorization",
        "GitHubConnectionIntent", "GitHubConsentSessionFence", "RepositoryConnection", "GitHubInstallation", "AuthSession",
        "CentralAccountBinding", "CentralClosedAccountFence", "WorkspaceEntitlement", "WorkspaceMember", "Workspace",
        "UserExternalIdentity", "User" CASCADE`);
    },
    async owner(options?: {
      sessionLifetimeMs: number;
    }): Promise<GitHubConnectionActor> {
      const deadline = options
        ? new Date(Date.now() + options.sessionLifetimeMs)
        : undefined;
      const admission = await centralAdmission(
        database.sql,
        deadline
          ? {
              admissionExpiresAt: deadline,
              sessionDeadline: deadline,
            }
          : {},
      );
      let userId: string | undefined;
      let sessionId: string | undefined;
      const committed = await database.store.withLogin(
        admission,
        "explicit-new",
        async (transaction) => {
          const user = await transaction.createNewUser();
          userId = user.userId;
          const session = await transaction.issueSession({
            userId: user.userId,
            tokenDigest: randomBytes(32).toString("hex"),
            requestedExpiresAt: admission.sessionDeadline,
          });
          sessionId = session.sessionId;
          return true;
        },
      );
      assert.ok(committed && userId && sessionId);
      const workspace = await database.prisma.workspace.findFirstOrThrow({
        where: { personalOwnerUserId: userId },
      });
      const githubId = BigInt(
        (await database.prisma.gitHubInstallation.count()) + 1,
      );
      const installation = await database.prisma.gitHubInstallation.create({
        data: {
          id: "install_" + userId,
          workspaceId: workspace.id,
          githubInstallationId: githubId,
          accountLogin: "TEST_owner",
          accountType: "User",
          repositorySelection: "selected",
        },
      });
      await database.prisma.repositoryConnection.create({
        data: {
          id: "repo_" + userId,
          workspaceId: workspace.id,
          installationId: installation.id,
          githubRepositoryId: githubId,
          externalRepositoryId: githubId.toString(),
          owner: "TEST_owner",
          name: "test-repository",
          fullName: "TEST_owner/test-repository",
          defaultBranch: "main",
          visibility: "private",
          selected: true,
        },
      });
      return { userId, sessionId, centralAuthorityValid: () => true };
    },
    async identitySnapshot(): Promise<string> {
      const result = await database.sql.query<{
        snapshot: string;
      }>(`SELECT jsonb_build_object(
        'users',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM "User" x),
        'bindings',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM "CentralAccountBinding" x),
        'sessions',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM "AuthSession" x),
        'identities',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM "UserExternalIdentity" x),
        'workspaces',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM "Workspace" x),
        'members',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM "WorkspaceMember" x),
        'installations',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM "GitHubInstallation" x),
        'repositories',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM "RepositoryConnection" x)
      )::text AS snapshot`);
      const snapshot = result.rows[0]?.snapshot;
      assert.ok(snapshot);
      return snapshot;
    },
  };
}
