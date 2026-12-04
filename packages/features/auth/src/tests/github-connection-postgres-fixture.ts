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
    // Only the unrelated installation/repository surfaces are reduced; auth
    // and consent run their unchanged owning migrations on real PostgreSQL.
    await database.sql.query(`
      CREATE TABLE "GitHubInstallation" (id TEXT PRIMARY KEY, "workspaceId" TEXT NOT NULL, "githubInstallationId" BIGINT UNIQUE NOT NULL);
      CREATE TABLE "RepositoryConnection" (id TEXT PRIMARY KEY, "installationId" TEXT NOT NULL, selected BOOLEAN NOT NULL)`);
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
        "CentralAccountBinding", "CentralClosedAccountFence", "WorkspaceMember", "Workspace",
        "UserExternalIdentity", "User" CASCADE`);
    },
    async owner(): Promise<GitHubConnectionActor> {
      const admission = await centralAdmission(database.sql);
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
      await database.sql.query(
        'INSERT INTO "GitHubInstallation" VALUES ($1,$2,(SELECT count(*)+1 FROM "GitHubInstallation"))',
        ["install_" + userId, workspace.id],
      );
      await database.sql.query(
        'INSERT INTO "RepositoryConnection" VALUES ($1,$2,true)',
        ["repo_" + userId, "install_" + userId],
      );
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
