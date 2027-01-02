import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  createPrismaClient,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  GitLabBulkProvisionResult,
  GitLabGroupProject,
} from "@reviewrouter/features-gitlab-integration";
import { PrismaGitLabInstallationInventory } from "./gitlab-installation-inventory";

const adminUrl = process.env.GITLAB_INVENTORY_TEST_POSTGRES_ADMIN_URL;
if (process.env.GITLAB_INVENTORY_REQUIRE_POSTGRES === "1" && !adminUrl) {
  throw new Error("gitlab_inventory_postgres_fixture_required");
}

describe.skipIf(!adminUrl)(
  "GitLab installation inventory on real PostgreSQL",
  () => {
    const databaseName = `TEST_gitlab_inventory_${randomUUID().replaceAll("-", "")}`;
    let admin: PrismaClient;
    let prisma: PrismaClient;
    let inventory: PrismaGitLabInstallationInventory;
    let created = false;

    beforeAll(async () => {
      const url = new URL(adminUrl!);
      if (
        !["postgres:", "postgresql:"].includes(url.protocol) ||
        !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
      ) {
        throw new Error("disposable_loopback_database_required");
      }
      admin = createPrismaClient({ databaseUrl: adminUrl!, poolMax: 2 });
      await admin.$executeRawUnsafe(`CREATE DATABASE "${databaseName}"`);
      created = true;
      url.pathname = `/${databaseName}`;
      prisma = createPrismaClient({
        databaseUrl: url.toString(),
        poolMax: 12,
        transactionMaxWaitMs: 10_000,
        transactionTimeoutMs: 15_000,
      });
      for (const statement of schema) {
        await prisma.$executeRawUnsafe(statement);
      }
      await prisma.$executeRawUnsafe(inventoryRoutine());
      inventory = new PrismaGitLabInstallationInventory(prisma);
    });

    beforeEach(async () => {
      await prisma.$executeRawUnsafe(
        'TRUNCATE "RepositoryConnection", "GitLabInstallation" CASCADE',
      );
      await prisma.$executeRawUnsafe(
        `INSERT INTO "Workspace" ("id") VALUES ('workspace_1'), ('workspace_2')
       ON CONFLICT ("id") DO NOTHING`,
      );
      await prisma.$executeRawUnsafe(
        `INSERT INTO "User" ("id") VALUES ('user_1')
       ON CONFLICT ("id") DO NOTHING`,
      );
    });

    afterAll(async () => {
      await prisma?.$disconnect();
      if (created)
        await admin.$executeRawUnsafe(`DROP DATABASE "${databaseName}"`);
      await admin?.$disconnect();
    });

    function project(id: string): GitLabGroupProject {
      return {
        projectId: id,
        fullName: `team/repository-${id}`,
        name: `repository-${id}`,
        defaultBranch: "main",
        webUrl: null,
        visibility: "private",
        archived: false,
      };
    }

    function provision(ids: readonly string[]): GitLabBulkProvisionResult {
      return {
        protocolVersion: 1,
        requested: ids.length,
        succeeded: ids.length,
        failed: 0,
        sharedVariablesConfigured: 0,
        results: ids.map((projectId) => ({
          projectId,
          status: "fulfilled" as const,
          result: {
            mode: "ci_config_path" as const,
            ciConfigPath: ".gitlab/reviewrouter.yml",
            variablesConfigured: 3,
          },
        })),
      };
    }

    function snapshot(
      workspaceId = "workspace_1",
      ids: readonly string[] = ["101"],
      requestStartedAt = new Date("2026-10-31T10:00:00.000Z"),
      namespacePath = "team",
    ) {
      return {
        workspaceId,
        installedByUserId: "user_1",
        sourceBaseUrl: "https://gitlab.com",
        namespacePath,
        sourceKind: "group" as const,
        requestStartedAt,
        selectedProjects: ids.map(project),
        provision: provision(ids),
      };
    }

    it("rolls back installation and previous changes when a later repository insert fails", async () => {
      await expect(
        inventory.record(snapshot("workspace_1", ["101", "999"])),
      ).rejects.toThrow("injected_repository_write_failure");
      expect(await prisma.gitLabInstallation.count()).toBe(0);
      expect(await prisma.repositoryConnection.count()).toBe(0);
      await expect(inventory.record(snapshot())).resolves.toMatchObject({
        installationId: expect.any(String),
      });
      expect(await prisma.repositoryConnection.count()).toBe(1);
    });

    it("rolls back inventory if managed receipt finalization refuses the snapshot", async () => {
      await expect(
        inventory.record({
          ...snapshot(),
          finalize: async (tx, installationId) => {
            expect(
              await tx.repositoryConnection.findFirst({
                where: { gitlabInstallationId: installationId },
              }),
            ).toMatchObject({ externalRepositoryId: "101", selected: true });
            throw new Error("managed_receipt_refused");
          },
        }),
      ).rejects.toThrow("managed_receipt_refused");
      expect(await prisma.gitLabInstallation.count()).toBe(0);
      expect(await prisma.repositoryConnection.count()).toBe(0);
    });

    it("renames only the same selected project and rolls back if receipt admission fails", async () => {
      const original = project("101");
      const first = await inventory.record({
        ...snapshot(
          "workspace_1",
          ["101"],
          new Date("2026-10-31T10:00:00Z"),
          original.fullName,
        ),
        sourceKind: "project",
      });
      const renamed = {
        ...original,
        fullName: "new-group/renamed",
        name: "renamed",
        defaultBranch: "trunk",
      };
      const next = {
        ...snapshot(
          "workspace_1",
          ["101"],
          new Date("2026-10-31T10:00:01Z"),
          renamed.fullName,
        ),
        sourceKind: "project" as const,
        selectedProjects: [renamed],
        renameInstallation: {
          id: first.installationId,
          oldNamespacePath: original.fullName,
        },
      };
      await expect(
        inventory.assertProjectsNotOwned({
          workspaceId: "workspace_1",
          sourceBaseUrl: "https://gitlab.com",
          namespacePath: renamed.fullName,
          projects: [renamed],
          expectedInstallationId: first.installationId,
        }),
      ).resolves.toBeUndefined();
      await expect(
        inventory.assertProjectsNotOwned({
          workspaceId: "workspace_1",
          sourceBaseUrl: "https://gitlab.com",
          namespacePath: renamed.fullName,
          projects: [renamed],
          expectedInstallationId: "different",
        }),
      ).rejects.toThrow("gitlab_repository_installation_conflict");
      await expect(
        inventory.record({
          ...next,
          finalize: async () => {
            throw new Error("grant_changed");
          },
        }),
      ).rejects.toThrow("grant_changed");
      expect(
        await prisma.gitLabInstallation.findUniqueOrThrow({
          where: { id: first.installationId },
        }),
      ).toMatchObject({ namespacePath: original.fullName });
      expect(
        await prisma.repositoryConnection.findFirstOrThrow(),
      ).toMatchObject({ fullName: original.fullName, selected: true });
      await inventory.record({
        ...next,
        finalize: async (_tx, id) => {
          expect(id).toBe(first.installationId);
        },
      });
      expect(await prisma.gitLabInstallation.count()).toBe(1);
      expect(
        await prisma.gitLabInstallation.findUniqueOrThrow({
          where: { id: first.installationId },
        }),
      ).toMatchObject({ namespacePath: renamed.fullName });
      expect(
        await prisma.repositoryConnection.findFirstOrThrow(),
      ).toMatchObject({
        externalRepositoryId: "101",
        fullName: renamed.fullName,
        defaultBranch: "trunk",
        selected: true,
      });
      const stale = {
        ...renamed,
        fullName: "other/competing",
        name: "competing",
      };
      await expect(
        inventory.record({
          ...next,
          namespacePath: stale.fullName,
          selectedProjects: [stale],
          finalize: async () => {},
        }),
      ).rejects.toThrow("gitlab_project_setup_changed");
      expect(
        await prisma.gitLabInstallation.findUniqueOrThrow({
          where: { id: first.installationId },
        }),
      ).toMatchObject({ namespacePath: renamed.fullName });
    });

    it("preserves sibling projects when a Basic fallback installation contains multiple projects", async () => {
      const namespacePath = "group";
      const existing = await inventory.record({
        ...snapshot("workspace_1", ["101", "102"], undefined, namespacePath),
        sourceKind: "project",
      });
      const target = project("101");
      await expect(
        inventory.assertProjectsNotOwned({
          workspaceId: "workspace_1",
          sourceBaseUrl: "https://gitlab.com",
          namespacePath: target.fullName,
          projects: [target],
          expectedInstallationId: existing.installationId,
        }),
      ).rejects.toThrow("gitlab_repository_installation_conflict");
      const finalize = async () => {
        throw new Error("managed_receipt_must_not_be_touched");
      };

      await expect(
        inventory.record({
          ...snapshot("workspace_1", ["101"], undefined, target.fullName),
          sourceKind: "project",
          renameInstallation: {
            id: existing.installationId,
            oldNamespacePath: namespacePath,
          },
          finalize,
        }),
      ).rejects.toThrow("gitlab_project_setup_changed");

      expect(
        await prisma.gitLabInstallation.findMany({
          select: { namespacePath: true },
        }),
      ).toEqual([{ namespacePath }]);
      expect(
        await prisma.repositoryConnection.findMany({
          orderBy: { externalRepositoryId: "asc" },
          select: { externalRepositoryId: true, selected: true },
        }),
      ).toEqual([
        { externalRepositoryId: "101", selected: true },
        { externalRepositoryId: "102", selected: true },
      ]);
    });

    it("rolls back deselections and new repository inserts when an existing inventory update fails", async () => {
      const first = await inventory.record(snapshot("workspace_1", ["101"]));
      const before = await prisma.gitLabInstallation.findUniqueOrThrow({
        where: { id: first.installationId },
      });
      await expect(
        inventory.record(
          snapshot(
            "workspace_1",
            ["103", "999"],
            new Date("2026-10-31T10:00:01.000Z"),
          ),
        ),
      ).rejects.toThrow("injected_repository_write_failure");
      const after = await prisma.gitLabInstallation.findUniqueOrThrow({
        where: { id: first.installationId },
      });
      expect(after.installSummary).toEqual(before.installSummary);
      expect(after.selectedProjects).toBe(1);
      expect(after.lastInstalledAt).toEqual(before.lastInstalledAt);
      expect(await prisma.repositoryConnection.findMany()).toMatchObject([
        { externalRepositoryId: "101", selected: true },
      ]);
    });

    it("refuses a different workspace owner without any partial inventory commit", async () => {
      await inventory.record(snapshot("workspace_2", ["101"]));
      await expect(
        inventory.assertProjectsNotOwned({
          workspaceId: "workspace_1",
          sourceBaseUrl: "https://gitlab.com",
          namespacePath: "team",
          projects: [project("101")],
        }),
      ).rejects.toThrow("gitlab_repository_already_owned");
      await expect(
        inventory.record(snapshot("workspace_1", ["101"])),
      ).rejects.toThrow("gitlab_repository_already_owned");
      expect(await prisma.gitLabInstallation.count()).toBe(1);
      expect(
        await prisma.repositoryConnection.findFirstOrThrow(),
      ).toMatchObject({
        workspaceId: "workspace_2",
        selected: true,
      });
    });

    it("does not reserve another workspace's project for skipped read-only provisioning", async () => {
      const attempt = snapshot("workspace_1", ["101"]);
      await inventory.record({
        ...attempt,
        provision: {
          ...attempt.provision,
          results: [
            {
              projectId: "101",
              status: "fulfilled",
              result: {
                mode: "skipped",
                reason: "project_settings_permission_missing",
                lintErrors: [],
              },
            },
          ],
        },
      });
      expect(await prisma.repositoryConnection.count()).toBe(0);
      expect(
        (
          await prisma.gitLabInstallation.findFirstOrThrow({
            where: { workspaceId: "workspace_1" },
          })
        ).status,
      ).toBe("permission_error");

      await expect(
        inventory.record(snapshot("workspace_2", ["101"])),
      ).resolves.toMatchObject({ installationId: expect.any(String) });
      expect(
        await prisma.repositoryConnection.findFirstOrThrow(),
      ).toMatchObject({
        workspaceId: "workspace_2",
        selected: true,
      });
    });

    it("preflights full-name conflicts before provisioning a replacement project ID", async () => {
      await inventory.record(snapshot("workspace_1", ["101"]));
      const selection = {
        sourceBaseUrl: "https://gitlab.com",
        namespacePath: "team",
        projects: [{ ...project("101"), projectId: "999" }],
      };
      await expect(
        inventory.assertProjectsNotOwned({
          ...selection,
          workspaceId: "workspace_1",
        }),
      ).rejects.toThrow("gitlab_repository_full_name_conflict");
      await expect(
        inventory.assertProjectsNotOwned({
          ...selection,
          workspaceId: "workspace_2",
        }),
      ).resolves.toBeUndefined();
    });

    it("rejects a concurrent cross-workspace claim with an ownership conflict", async () => {
      const outcomes = await Promise.allSettled([
        inventory.record(snapshot("workspace_1", ["201"])),
        inventory.record(snapshot("workspace_2", ["201"])),
      ]);
      expect(
        outcomes.filter((outcome) => outcome.status === "fulfilled"),
      ).toHaveLength(1);
      const denied = outcomes.find((outcome) => outcome.status === "rejected");
      expect(denied).toMatchObject({
        status: "rejected",
        reason: expect.objectContaining({
          message: "gitlab_repository_already_owned",
        }),
      });
      expect(await prisma.gitLabInstallation.count()).toBe(1);
      expect(await prisma.repositoryConnection.count()).toBe(1);
    });

    it("applies a full replacement snapshot atomically and retains same-workspace ownership", async () => {
      const first = await inventory.record(
        snapshot("workspace_1", ["101", "103"]),
      );
      await inventory.record(
        snapshot("workspace_1", ["103"], new Date("2026-10-31T10:00:01.000Z")),
      );
      expect(await prisma.gitLabInstallation.count()).toBe(1);
      expect(await prisma.repositoryConnection.count()).toBe(2);
      const repositories = await prisma.repositoryConnection.findMany({
        orderBy: { externalRepositoryId: "asc" },
      });
      expect(
        repositories.map((repository) => [
          repository.externalRepositoryId,
          repository.selected,
        ]),
      ).toEqual([
        ["101", false],
        ["103", true],
      ]);
      expect(
        repositories.every(
          (repository) => repository.workspaceId === "workspace_1",
        ),
      ).toBe(true);
      expect(
        repositories.every(
          (repository) =>
            repository.gitlabInstallationId === first.installationId,
        ),
      ).toBe(true);
    });

    it("refuses to move a project between installations of one workspace", async () => {
      const first = await inventory.record(snapshot("workspace_1", ["101"]));
      const selection = {
        workspaceId: "workspace_1",
        sourceBaseUrl: "https://gitlab.com",
        projects: [project("101")],
      };
      await expect(
        inventory.assertProjectsNotOwned({
          ...selection,
          namespacePath: "team",
        }),
      ).resolves.toBeUndefined();
      await expect(
        inventory.assertProjectsNotOwned({
          ...selection,
          namespacePath: "team/sub",
        }),
      ).rejects.toThrow("gitlab_repository_installation_conflict");
      await expect(
        inventory.record(
          snapshot(
            "workspace_1",
            ["101"],
            new Date("2026-10-31T10:00:01.000Z"),
            "team/sub",
          ),
        ),
      ).rejects.toThrow("gitlab_repository_installation_conflict");
      expect(await prisma.gitLabInstallation.count()).toBe(1);
      expect(
        await prisma.repositoryConnection.findFirstOrThrow(),
      ).toMatchObject({
        gitlabInstallationId: first.installationId,
        selected: true,
      });
    });

    it("does not overwrite a newer committed install with late older network work", async () => {
      await inventory.record(
        snapshot("workspace_1", ["102"], new Date("2026-10-31T10:00:02.000Z")),
      );
      await expect(
        inventory.record(
          snapshot(
            "workspace_1",
            ["101"],
            new Date("2026-10-31T10:00:01.000Z"),
          ),
        ),
      ).rejects.toThrow("gitlab_install_superseded");
      expect(await prisma.repositoryConnection.findMany()).toMatchObject([
        { externalRepositoryId: "102", selected: true },
      ]);
    });

    it("serializes concurrent same-install writers without duplicate inventory rows", async () => {
      const timestamp = await inventory.requestStartedAt();
      await Promise.all(
        Array.from({ length: 6 }, () =>
          inventory.record(snapshot("workspace_1", ["101"], timestamp)),
        ),
      );
      expect(await prisma.gitLabInstallation.count()).toBe(1);
      expect(await prisma.repositoryConnection.count()).toBe(1);
    });
  },
);

// The exact routine definition from its migration. Its owner handoff, ACL and
// the real migrated schema are covered by
// deploy/hetzner/db-grants/web-gitlab-inventory.test.sh.
function inventoryRoutine(): string {
  const migration = readFileSync(
    new URL(
      "../../../../../../../packages/platform/db/prisma/migrations/000175_gitlab_inventory_apply/migration.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const routine =
    /^CREATE FUNCTION public\.rr_gitlab_inventory_apply\([\s\S]+?^\$gitlab_inventory_apply_body\$;$/mu.exec(
      migration,
    )?.[0];
  if (!routine) throw new Error("gitlab_inventory_routine_fixture_missing");
  return routine;
}

// Minimal scalar/foreign-key and uniqueness fixture for the actual Prisma
// adapter and PostgreSQL transaction/advisory-lock semantics. This is not a
// migration rehearsal or evidence of provider-side effects.
const schema = [
  `CREATE TYPE "ScmProvider" AS ENUM ('github', 'gitlab')`,
  `CREATE TYPE "GitLabInstallationStatus" AS ENUM ('pending', 'active', 'removed', 'permission_error', 'sync_error')`,
  `CREATE TYPE "RepositoryVisibility" AS ENUM ('public', 'private', 'internal')`,
  `CREATE TYPE "RepositorySetupStatus" AS ENUM ('not_configured', 'setup_pr_open', 'configured', 'needs_attention')`,
  `CREATE TABLE "Workspace" ("id" text PRIMARY KEY)`,
  `CREATE TABLE "User" ("id" text PRIMARY KEY)`,
  `CREATE TABLE "GitLabInstallation" (
    "id" text PRIMARY KEY, "workspaceId" text NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
    "namespaceId" text, "sourceBaseUrl" text NOT NULL DEFAULT 'https://gitlab.com',
    "namespacePath" text NOT NULL, "sourceKind" text NOT NULL,
    "status" "GitLabInstallationStatus" NOT NULL DEFAULT 'active',
    "installedByUserId" text REFERENCES "User"("id") ON DELETE SET NULL,
    "selectedProjects" integer NOT NULL DEFAULT 0, "installSummary" jsonb,
    "lastInstalledAt" timestamp(3), "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" timestamp(3) NOT NULL,
    UNIQUE ("workspaceId","sourceBaseUrl","namespacePath")
  )`,
  `CREATE TABLE "RepositoryConnection" (
        "retiredAt" timestamp(3),
    "id" text PRIMARY KEY, "workspaceId" text NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
    "provider" "ScmProvider" NOT NULL DEFAULT 'github',
    "sourceBaseUrl" text NOT NULL DEFAULT 'https://github.com',
    "externalRepositoryId" text NOT NULL, "scmRepositoryIdentityId" text,
    "installationId" text, "githubRepositoryId" bigint UNIQUE,
    "gitlabInstallationId" text REFERENCES "GitLabInstallation"("id") ON DELETE CASCADE,
    "owner" text NOT NULL, "name" text NOT NULL, "fullName" text NOT NULL,
    "defaultBranch" text NOT NULL, "visibility" "RepositoryVisibility" NOT NULL,
    "selected" boolean NOT NULL DEFAULT true, "archived" boolean NOT NULL DEFAULT false,
    "stargazersCount" integer NOT NULL DEFAULT 0,
    "setupStatus" "RepositorySetupStatus" NOT NULL DEFAULT 'not_configured',
    "inventoryGeneration" bigint NOT NULL DEFAULT 0,
    "lifecycleResolutionMode" text NOT NULL DEFAULT 'legacy_open',
    "lifecycleResolutionActivatedAt" timestamp(3),
    "lifecycleResolutionActivationVersion" integer NOT NULL DEFAULT 0,
    "lifecycleResolutionWriterDigest" text, "lifecycleResolutionBootstrapJson" jsonb,
    "lastSyncedAt" timestamp(3), "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" timestamp(3) NOT NULL,
    UNIQUE ("provider","externalRepositoryId","sourceBaseUrl"),
    UNIQUE ("workspaceId","provider","fullName","sourceBaseUrl"),
    UNIQUE ("id","workspaceId"), UNIQUE ("id","workspaceId","scmRepositoryIdentityId")
  )`,
  `CREATE FUNCTION reject_project_999() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW."externalRepositoryId" = '999' AND NEW."workspaceId" = 'workspace_1' THEN
        RAISE EXCEPTION 'injected_repository_write_failure';
      END IF;
      RETURN NEW;
    END
  $$`,
  `CREATE TRIGGER reject_project_999 BEFORE INSERT ON "RepositoryConnection"
    FOR EACH ROW EXECUTE FUNCTION reject_project_999()`,
];
