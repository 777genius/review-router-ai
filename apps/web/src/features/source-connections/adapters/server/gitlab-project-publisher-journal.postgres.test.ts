import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createConnectionTestDatabase } from "../../../../../../../packages/features/auth/src/tests/github-connection-postgres-fixture";
import { PrismaGitLabPublisherJournal } from "./gitlab-project-publisher-journal";

const adminUrl = process.env.AUTH_TEST_POSTGRES_ADMIN_URL;
if (process.env.GITHUB_AUTH_REQUIRE_POSTGRES === "1" && !adminUrl)
  throw new Error("disposable_postgres_required");

describe.skipIf(!adminUrl)(
  "GitLab publisher journal on disposable PostgreSQL",
  () => {
    let database: Awaited<ReturnType<typeof createConnectionTestDatabase>>;
    let journal: PrismaGitLabPublisherJournal;
    let input: {
      projectId: string;
      workspaceId: string;
      userId: string;
      authorizationId: string;
      authorizationRevision: number;
    };
    beforeAll(async () => {
      database = await createConnectionTestDatabase(adminUrl!);
      for (const name of [
        "000176_gitlab_account_connection",
        "000177_gitlab_setup_consent",
      ]) {
        await database.sql.query(
          await readFile(
            new URL(
              `../../../../../../../packages/platform/db/prisma/migrations/${name}/migration.sql`,
              import.meta.url,
            ),
            "utf8",
          ),
        );
      }
    });
    beforeEach(async () => {
      await database.reset();
      const actor = await database.owner();
      const workspace = await database.prisma.workspace.findFirstOrThrow({
        where: { personalOwnerUserId: actor.userId },
        select: { id: true },
      });
      const auth = await database.prisma.gitLabUserAuthorization.create({
        data: {
          userId: actor.userId,
          sourceBaseUrl: "https://gitlab.com",
          clientId: "test_client",
          externalUserId: "42",
          login: "test",
          scope: "api",
          status: "active",
          encryptedAccessToken: "ciphertext",
          encryptedRefreshToken: "ciphertext",
          accessTokenExpiresAt: new Date(Date.now() + 60000),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      journal = new PrismaGitLabPublisherJournal(database.prisma);
      input = {
        projectId: "123",
        workspaceId: workspace.id,
        userId: actor.userId,
        authorizationId: auth.id,
        authorizationRevision: auth.revision,
      };
    });
    afterAll(async () => {
      await database?.close();
    });

    it("admits only one concurrent attempt for a project and fences stale transitions", async () => {
      const results = await Promise.allSettled([
        journal.begin(input),
        journal.begin(input),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
      const success = results.find((r) => r.status === "fulfilled");
      if (!success || success.status !== "fulfilled")
        throw new Error("attempt_missing");
      const { attemptId, username } = success.value;
      expect(username).toBe(`reviewrouter_${attemptId.replaceAll("-", "")}`);
      await journal.transition({
        attemptId,
        from: "claimed",
        to: "account_pending",
      });
      await expect(
        journal.transition({
          attemptId,
          from: "claimed",
          to: "account_pending",
        }),
      ).rejects.toThrow("gitlab_project_setup_changed");
      await journal.transition({
        attemptId,
        from: "account_pending",
        to: "account_created",
        accountId: "57",
      });
      await journal.requireRepair(attemptId);
      const row =
        await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
          where: { id: attemptId },
        });
      expect(row).toMatchObject({
        projectId: "123",
        accountId: "57",
        tokenId: null,
        phase: "repair_required",
      });
      expect(JSON.stringify(row)).not.toContain("ciphertext");
      await expect(journal.begin(input)).rejects.toThrow(
        "gitlab_project_setup_existing_or_repair_required",
      );
    });

    it("rejects a stale or discovery-only authorization before creating an attempt", async () => {
      await database.prisma.gitLabUserAuthorization.update({
        where: { id: input.authorizationId },
        data: { scope: "read_api" },
      });
      await expect(journal.begin(input)).rejects.toThrow(
        "gitlab_connection_changed",
      );
      await database.prisma.gitLabUserAuthorization.update({
        where: { id: input.authorizationId },
        data: { scope: "api", revision: { increment: 1 } },
      });
      await expect(journal.begin(input)).rejects.toThrow(
        "gitlab_connection_changed",
      );
      expect(await database.prisma.gitLabProjectProvisioning.count()).toBe(0);
    });
  },
);
