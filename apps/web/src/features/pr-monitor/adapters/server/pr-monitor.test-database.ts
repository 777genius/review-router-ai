import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { createPrismaClient } from "@reviewrouter/platform-db";

/** Maintained migration closure, including deletion-trigger prerequisites; no production database. */
export async function createPrMonitorDatabase() {
  const database = new PGlite();
  const server = new PGLiteSocketServer({
    db: database,
    host: "127.0.0.1",
    port: 0,
    maxConnections: 4,
  });
  try {
    for (const name of [
      "000001_init",
      "000019_codex_oauth_rotating",
      "000022_gitlab_source_connections",
      "000025_incremental_review_snapshots",
      "000029_revision_aware_review_v2_expand",
      "000117_provider_accounts",
      "000118_workspace_binding_fences",
      "000120_review_run_runtime_snapshot",
      "000121_review_run_gateway_execution_binding",
      "000124_personal_account_operations",
      "000127_owner_workspace_deletion",
      "000165_webhook_effect_fence",
      "000167_webhook_recovery_intent",
      "000168_webhook_receipt_order_indexes",
      "000172_pr_monitor_revision_index",
    ]) {
      await database.exec(
        await readFile(
          resolve(
            process.cwd(),
            "packages/platform/db/prisma/migrations",
            name,
            "migration.sql",
          ),
          "utf8",
        ),
      );
    }
    await database.exec(`
      CREATE ROLE monitor_fixture LOGIN PASSWORD 'disposable-fixture-only';
      GRANT USAGE ON SCHEMA public TO monitor_fixture;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO monitor_fixture;
      INSERT INTO "User" (id, "githubUserId", "githubLogin", "updatedAt") VALUES
        ('actor_a', 11, 'actor-a', NOW()), ('actor_b', 12, 'actor-b', NOW());
      INSERT INTO "Workspace" (id, slug, name, "personalOwnerUserId", "deletionState", "updatedAt") VALUES
        ('team_a', 'team-a', 'Team A', NULL, 'active', NOW()),
        ('team_b', 'team-b', 'Team B', NULL, 'active', NOW()),
        ('personal_a', 'personal-a', 'Personal A', 'actor_a', 'active', NOW()),
        ('personal_b', 'personal-b', 'Personal B', 'actor_b', 'active', NOW()),
        ('deleted_team', 'deleted-team', 'Deleted', NULL, 'active', NOW());
      INSERT INTO "WorkspaceMember" (id, "workspaceId", "userId", role, "updatedAt") VALUES
        ('member_a', 'team_a', 'actor_a', 'member', NOW()),
        ('member_b', 'team_b', 'actor_b', 'owner', NOW()),
        ('member_personal', 'personal_b', 'actor_a', 'owner', NOW()),
        ('member_deleted', 'deleted_team', 'actor_a', 'owner', NOW());
      UPDATE "Workspace" SET "deletionState"='deleted' WHERE id='deleted_team';
      INSERT INTO "GitHubInstallation" (id, "workspaceId", "githubInstallationId", "accountLogin", "accountType", "repositorySelection", "updatedAt") VALUES
        ('installation_a', 'team_a', 7, 'example', 'Organization', 'selected', NOW()),
        ('installation_b', 'team_b', 8, 'other', 'Organization', 'selected', NOW());
      INSERT INTO "RepositoryConnection" (id, "workspaceId", "externalRepositoryId", "installationId", "githubRepositoryId", owner, name, "fullName", "defaultBranch", visibility, "updatedAt") VALUES
        ('repository_a', 'team_a', '19', 'installation_a', 19, 'example', 'project', 'example/project', 'main', 'private', NOW()),
        ('repository_b', 'team_b', '20', 'installation_b', 20, 'other', 'private', 'other/private', 'main', 'private', NOW()),
        ('foreign_installation', 'team_a', '21', 'installation_b', 21, 'other', 'foreign', 'other/foreign', 'main', 'private', NOW());
    `);
    await server.start();
    const prisma = createPrismaClient({
      databaseUrl: `postgres://monitor_fixture:disposable-fixture-only@${server.getServerConn()}/postgres`,
      poolMax: 2,
    });
    return {
      database,
      prisma,
      async close() {
        const failure = await closeResources([
          () => prisma.$disconnect(),
          () => server.stop(),
          () => database.close(),
        ]);
        if (failure !== undefined) throw failure.error;
      },
    };
  } catch (error) {
    await closeResources([() => server.stop(), () => database.close()]);
    throw error;
  }
}

/** Attempt every owned resource in order, preserving the first close failure. */
async function closeResources(
  disposers: readonly (() => Promise<unknown>)[],
): Promise<{ error: unknown } | undefined> {
  let failure: { error: unknown } | undefined;
  for (const dispose of disposers) {
    try {
      await dispose();
    } catch (error) {
      failure ??= { error };
    }
  }
  return failure;
}
