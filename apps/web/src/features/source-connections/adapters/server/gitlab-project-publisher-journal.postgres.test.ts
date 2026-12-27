import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createConnectionTestDatabase } from "../../../../../../../packages/features/auth/src/tests/github-connection-postgres-fixture";
import { PrismaGitLabPublisherJournal } from "./gitlab-project-publisher-journal";
import { PrismaGitLabInstallationInventory } from "./gitlab-installation-inventory";
import { PrismaGitLabProtectedPublisherCredentialWriter } from "./gitlab-protected-publisher-credential";
import { prepareProtectedGitLabPublisher } from "@reviewrouter/features-gitlab-integration";
import { decryptGitLabPublisherCredential } from "@reviewrouter/features-auth";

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
      await database.sql
        .query(`CREATE TYPE "GitLabInstallationStatus" AS ENUM ('pending', 'active', 'removed', 'permission_error', 'sync_error');
        CREATE TABLE "GitLabInstallation" (
          "id" text PRIMARY KEY, "workspaceId" text NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
          "namespaceId" text, "sourceBaseUrl" text NOT NULL DEFAULT 'https://gitlab.com', "namespacePath" text NOT NULL,
          "sourceKind" text NOT NULL, "status" "GitLabInstallationStatus" NOT NULL DEFAULT 'active',
          "installedByUserId" text REFERENCES "User"("id") ON DELETE SET NULL,
          "selectedProjects" integer NOT NULL DEFAULT 0, "installSummary" jsonb, "lastInstalledAt" timestamp(3),
          "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" timestamp(3) NOT NULL,
          UNIQUE ("workspaceId", "sourceBaseUrl", "namespacePath")
        );`);
      for (const name of [
        "000176_gitlab_account_connection",
        "000177_gitlab_setup_consent",
        "000178_gitlab_publisher_rotation",
        "000180_gitlab_publisher_custody",
        "000183_gitlab_webhook_create_fence",
        "000192_gitlab_webhook_readiness",
        "000193_gitlab_managed_review_branch",
        "000197_gitlab_managed_branch_update",
        "000184_gitlab_webhook_scope",
        "000185_gitlab_automation_custody",
        "000189_gitlab_publication_custody",
        "000191_gitlab_publisher_rotation_worker",
        "000199_gitlab_instance_scope",
        "000200_gitlab_instance_registry",
        "000203_gitlab_managed_branch_runner_tag",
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
      const migration = await readFile(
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
      await database.sql.query(routine);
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
      journal = new PrismaGitLabPublisherJournal(
        database.prisma,
        "https://gitlab.com",
      );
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

    it("does not duplicate a bot when concurrent installs lose the account creation response and restart", async () => {
      const accounts: string[] = [];
      const provider = {
        assertProjectReviewVariablesAbsent: vi.fn(async () => {}),
        createAccount: vi.fn(
          async ({ username }: { username: string }): Promise<never> => {
            accounts.push(username);
            throw new Error("account_create_response_lost");
          },
        ),
        addDeveloper: vi.fn(),
        createToken: vi.fn(),
      };
      const credentials = { save: vi.fn() };
      const install = () =>
        prepareProtectedGitLabPublisher(
          { ...input, now: new Date() },
          {
            provider,
            credentials,
            assertCurrent: async () => {},
            journal: new PrismaGitLabPublisherJournal(
              database.prisma,
              "https://gitlab.com",
            ),
          },
        );
      const attempts = await Promise.allSettled([install(), install()]);
      expect(attempts).toEqual(
        expect.arrayContaining([
          {
            status: "rejected",
            reason: expect.objectContaining({
              message: "gitlab_project_setup_repair_required",
            }),
          },
          {
            status: "rejected",
            reason: expect.objectContaining({
              message: "gitlab_project_setup_existing_or_repair_required",
            }),
          },
        ]),
      );
      await expect(install()).rejects.toThrow(
        "gitlab_project_setup_existing_or_repair_required",
      );
      const receipts = await database.prisma.gitLabProjectProvisioning.findMany(
        {
          where: {
            projectId: input.projectId,
            sourceBaseUrl: "https://gitlab.com",
          },
          select: { username: true, phase: true, tokenId: true },
        },
      );
      expect(accounts).toHaveLength(1);
      expect(receipts).toEqual([
        { username: accounts[0], phase: "repair_required", tokenId: null },
      ]);
      expect(provider.addDeveloper).not.toHaveBeenCalled();
      expect(provider.createToken).not.toHaveBeenCalled();
      expect(credentials.save).not.toHaveBeenCalled();
    });

    async function suspendedFixture() {
      const id = randomUUID();
      await database.prisma.gitLabProjectProvisioning.create({
        data: {
          id,
          username: `reviewrouter_${id.replaceAll("-", "")}`,
          ...input,
          phase: "suspended",
          accountId: "57",
          tokenId: "81",
        },
      });
      const installation = await database.prisma.gitLabInstallation.create({
        data: {
          workspaceId: input.workspaceId,
          namespacePath: "team/project",
          sourceKind: "project",
          installedByUserId: input.userId,
        },
      });
      await database.prisma.repositoryConnection.create({
        data: {
          workspaceId: input.workspaceId,
          provider: "gitlab",
          sourceBaseUrl: "https://gitlab.com",
          externalRepositoryId: input.projectId,
          gitlabInstallationId: installation.id,
          owner: "team",
          name: "project",
          fullName: "team/project",
          defaultBranch: "main",
          visibility: "private",
          selected: true,
        },
      });
      return { ...input, fullName: "team/project" };
    }

    it("fences managed branch receipts against duplicates, changed commits and revoked grants", async () => {
      const identity = await suspendedFixture();
      await database.prisma.gitLabProjectProvisioning.updateMany({
        where: { projectId: identity.projectId },
        data: { phase: "completed" },
      });
      const publisher = await journal.findReusable(identity);
      if (!publisher) throw new Error("receipt_missing");
      const scope = { ...identity, ...publisher };
      const create = {
        ...scope,
        baseSha: "b".repeat(40),
        runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`,
        baseHasRootCi: true,
      };
      const claims = await Promise.allSettled([
        journal.claimManagedBranch(create),
        journal.claimManagedBranch(create),
      ]);
      const success = claims.find((item) => item.status === "fulfilled");
      expect(claims.filter((item) => item.status === "fulfilled")).toHaveLength(
        1,
      );
      expect(claims.filter((item) => item.status === "rejected")).toHaveLength(
        1,
      );
      if (!success || success.status !== "fulfilled")
        throw new Error("claim_missing");
      const claimed = success.value;
      expect(await journal.readManagedBranch(scope)).toEqual(claimed);
      await expect(journal.claimManagedBranch(create)).rejects.toThrow(
        "gitlab_managed_branch_receipt_changed",
      );
      await expect(
        database.sql.query(
          `UPDATE "GitLabProjectProvisioning" SET "managedBranchState" = NULL WHERE id = $1`,
          [publisher.attemptId],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      const commitSha = "c".repeat(40);
      await journal.advanceManagedBranch({
        ...scope,
        branch: claimed.name,
        commitSha,
        from: "create_pending",
      });
      await expect(
        journal.advanceManagedBranch({
          ...scope,
          branch: claimed.name,
          commitSha: "d".repeat(40),
          from: "protect_pending",
        }),
      ).rejects.toThrow("gitlab_managed_branch_receipt_changed");
      await journal.advanceManagedBranch({
        ...scope,
        branch: claimed.name,
        commitSha,
        from: "protect_pending",
      });
      expect(await journal.readManagedBranch(scope)).toMatchObject({
        state: "ready",
        commitSha,
      });
      await database.prisma.gitLabUserAuthorization.update({
        where: { id: identity.authorizationId },
        data: {
          status: "revoked",
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
        },
      });
      await expect(journal.readManagedBranch(scope)).rejects.toThrow(
        "gitlab_connection_changed",
      );
    });

    it("atomically swaps only the journaled protected bot credential", async () => {
      const identity = await suspendedFixture();
      await database.prisma.gitLabProjectProvisioning.update({
        where: {
          sourceBaseUrl_projectId: {
            sourceBaseUrl: "https://gitlab.com",
            projectId: identity.projectId,
          },
        },
        data: { phase: "completed" },
      });
      const receipt = await journal.findReusable(identity);
      if (!receipt) throw new Error("receipt_missing");
      const oldExpiry = new Date(Date.now() + 86400000);
      await database.prisma.gitLabProjectPublisherCredential.create({
        data: {
          provisioningId: receipt.attemptId,
          accountId: "57",
          tokenId: "81",
          ciphertext: "synthetic-old-ciphertext",
          expiresAt: oldExpiry,
        },
      });
      const rotation = { ...identity, ...receipt };
      const rotationAttemptId = await journal.beginRotation(rotation);
      const pending = {
        ...rotation,
        rotationAttemptId,
        replacementTokenId: "82",
      };
      await journal.recordRotationToken(pending);
      const env = {
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY:
          "synthetic-encryption-secret-at-least-32-bytes",
      };
      const writer = new PrismaGitLabProtectedPublisherCredentialWriter(
        database.prisma,
        "https://gitlab.com",
        env,
      );
      const replacement = {
        ...input,
        provisioningId: receipt.attemptId,
        accountId: "57",
        oldTokenId: "81",
        tokenId: "82",
        rotationAttemptId,
        token: "new-synthetic-bot-token",
        expiresAt: new Date(Date.now() + 20 * 86400000),
      };
      await expect(
        writer.replace({ ...replacement, oldTokenId: "80" }),
      ).rejects.toThrow("gitlab_publisher_credential_stale");
      expect(
        (
          await database.prisma.gitLabProjectPublisherCredential.findUniqueOrThrow(
            { where: { provisioningId: receipt.attemptId } },
          )
        ).tokenId,
      ).toBe("81");
      await writer.replace(replacement);
      const stored =
        await database.prisma.gitLabProjectPublisherCredential.findUniqueOrThrow(
          { where: { provisioningId: receipt.attemptId } },
        );
      expect(stored.tokenId).toBe("82");
      expect(stored.ciphertext).not.toContain(replacement.token);
      expect(
        decryptGitLabPublisherCredential(replacement, stored.ciphertext, env),
      ).toBe(replacement.token);
      await journal.recordRotationFile(pending);
      await journal.completeRotation(pending);
      expect(
        (
          await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
            where: {
              sourceBaseUrl_projectId: {
                sourceBaseUrl: "https://gitlab.com",
                projectId: input.projectId,
              },
            },
          })
        ).tokenId,
      ).toBe("82");
    });

    it("recognizes a renamed project only for its existing project-owned receipt", async () => {
      const identity = await suspendedFixture();
      const renamed = { ...identity, fullName: "team/renamed" };
      await expect(journal.findReusable(renamed)).resolves.toMatchObject({
        recordedFullName: "team/project",
        accountId: "57",
      });
      await expect(
        journal.findReusable({ ...renamed, userId: "other" }),
      ).rejects.toThrow("gitlab_project_setup_existing_or_repair_required");
      await database.prisma.gitLabInstallation.updateMany({
        where: { workspaceId: identity.workspaceId },
        data: { sourceKind: "group" },
      });
      await expect(journal.findReusable(renamed)).rejects.toThrow(
        "gitlab_project_setup_repair_required",
      );
    });

    it("suspends only the matching project on confirmed permission loss and allows validated recovery", async () => {
      const identity = await suspendedFixture();
      await database.prisma.gitLabProjectProvisioning.update({
        where: {
          sourceBaseUrl_projectId: {
            sourceBaseUrl: "https://gitlab.com",
            projectId: identity.projectId,
          },
        },
        data: { phase: "completed" },
      });
      await journal.suspendForPermissionLoss({
        ...identity,
        workspaceId: "other",
        receipt: null,
      });
      expect(
        (
          await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
            where: {
              sourceBaseUrl_projectId: {
                sourceBaseUrl: "https://gitlab.com",
                projectId: identity.projectId,
              },
            },
          })
        ).phase,
      ).toBe("completed");
      const permissionReceipt =
        await journal.capturePermissionReceipt(identity);
      await expect(
        journal.suspendForPermissionLoss({
          ...identity,
          authorizationRevision: identity.authorizationRevision + 1,
          receipt: permissionReceipt,
        }),
      ).rejects.toThrow("gitlab_connection_changed");
      await journal.suspendForPermissionLoss({
        ...identity,
        receipt: permissionReceipt,
      });
      expect(
        (
          await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
            where: {
              sourceBaseUrl_projectId: {
                sourceBaseUrl: "https://gitlab.com",
                projectId: identity.projectId,
              },
            },
          })
        ).phase,
      ).toBe("suspended");
      const receipt = await journal.findReusable(identity);
      if (!receipt) throw new Error("receipt_missing");
      await journal.resume({ ...identity, receipt });
      expect(
        (
          await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
            where: {
              sourceBaseUrl_projectId: {
                sourceBaseUrl: "https://gitlab.com",
                projectId: identity.projectId,
              },
            },
          })
        ).phase,
      ).toBe("completed");
    });

    it("requires repair instead of replaying an in-flight rotation after permission loss", async () => {
      const identity = await suspendedFixture();
      const rotationAttemptId = randomUUID();
      await database.prisma.gitLabProjectProvisioning.update({
        where: {
          sourceBaseUrl_projectId: {
            sourceBaseUrl: "https://gitlab.com",
            projectId: identity.projectId,
          },
        },
        data: { phase: "rotation_create_pending", rotationAttemptId },
      });
      const receipt = await journal.capturePermissionReceipt(identity);
      await journal.suspendForPermissionLoss({ ...identity, receipt });
      expect(
        await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
          where: {
            sourceBaseUrl_projectId: {
              sourceBaseUrl: "https://gitlab.com",
              projectId: identity.projectId,
            },
          },
        }),
      ).toMatchObject({ phase: "repair_required", rotationAttemptId });
    });

    it("does not suspend a receipt changed after the permission check began", async () => {
      const identity = await suspendedFixture();
      await database.prisma.gitLabProjectProvisioning.update({
        where: {
          sourceBaseUrl_projectId: {
            sourceBaseUrl: "https://gitlab.com",
            projectId: identity.projectId,
          },
        },
        data: { phase: "completed" },
      });
      const receipt = await journal.capturePermissionReceipt(identity);
      await database.prisma.gitLabProjectProvisioning.update({
        where: {
          sourceBaseUrl_projectId: {
            sourceBaseUrl: "https://gitlab.com",
            projectId: identity.projectId,
          },
        },
        data: { phase: "completed" },
      });
      await expect(
        journal.suspendForPermissionLoss({ ...identity, receipt }),
      ).rejects.toThrow("gitlab_project_setup_changed");
      expect(
        (
          await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
            where: {
              sourceBaseUrl_projectId: {
                sourceBaseUrl: "https://gitlab.com",
                projectId: identity.projectId,
              },
            },
          })
        ).phase,
      ).toBe("completed");
    });

    it("commits renamed inventory and resumed receipt together under the current grant", async () => {
      const old = await suspendedFixture();
      const renamed = { ...old, fullName: "team/renamed" };
      const receipt = await journal.findReusable(renamed);
      if (!receipt) throw new Error("receipt_missing");
      const inventory = new PrismaGitLabInstallationInventory(database.prisma);
      const project = {
        projectId: old.projectId,
        fullName: renamed.fullName,
        name: "renamed",
        defaultBranch: "main",
        webUrl: null,
        visibility: "private" as const,
        archived: false,
      };
      const args = {
        workspaceId: old.workspaceId,
        installedByUserId: old.userId,
        sourceBaseUrl: "https://gitlab.com",
        namespacePath: renamed.fullName,
        sourceKind: "project" as const,
        requestStartedAt: new Date(),
        selectedProjects: [project],
        renameInstallation: {
          id: receipt.installationId,
          oldNamespacePath: old.fullName,
        },
        provision: {
          protocolVersion: 1 as const,
          requested: 1,
          succeeded: 1,
          failed: 0,
          sharedVariablesConfigured: 0,
          results: [
            {
              projectId: old.projectId,
              status: "fulfilled" as const,
              result: {
                mode: "already_configured" as const,
                variablesConfigured: 3,
              },
            },
          ],
        },
        finalize: (
          tx: Parameters<PrismaGitLabPublisherJournal["resume"]>[1],
          installationId: string,
        ) => {
          if (installationId !== receipt.installationId || !tx)
            throw new Error("wrong_installation");
          return journal.resume({ ...renamed, receipt }, tx);
        },
      };
      await database.prisma.gitLabUserAuthorization.update({
        where: { id: old.authorizationId },
        data: { revision: { increment: 1 } },
      });
      await expect(inventory.record(args)).rejects.toThrow(
        "gitlab_connection_changed",
      );
      expect(
        await database.prisma.gitLabInstallation.findUniqueOrThrow({
          where: { id: receipt.installationId },
        }),
      ).toMatchObject({ namespacePath: old.fullName });
      expect(
        await database.prisma.repositoryConnection.findFirstOrThrow({
          where: { externalRepositoryId: old.projectId },
        }),
      ).toMatchObject({ fullName: old.fullName });
      await database.prisma.gitLabUserAuthorization.update({
        where: { id: old.authorizationId },
        data: { revision: old.authorizationRevision },
      });
      await inventory.record(args);
      expect(
        await database.prisma.gitLabInstallation.findUniqueOrThrow({
          where: { id: receipt.installationId },
        }),
      ).toMatchObject({ namespacePath: renamed.fullName });
      expect(
        await database.prisma.repositoryConnection.findFirstOrThrow({
          where: { externalRepositoryId: old.projectId },
        }),
      ).toMatchObject({ fullName: renamed.fullName, selected: true });
      expect(
        await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
          where: {
            sourceBaseUrl_projectId: {
              sourceBaseUrl: "https://gitlab.com",
              projectId: old.projectId,
            },
          },
        }),
      ).toMatchObject({ phase: "completed", accountId: "57", tokenId: "81" });
    });

    it("resumes one verified suspended setup and serializes competing resumes", async () => {
      const identity = await suspendedFixture();
      const receipt = await journal.findReusable(identity);
      expect(receipt).toMatchObject({ accountId: "57", tokenId: "81" });
      if (!receipt) throw new Error("receipt_missing");
      const results = await Promise.allSettled([
        journal.resume({ ...identity, receipt }),
        journal.resume({ ...identity, receipt }),
      ]);
      expect(
        results.filter((item) => item.status === "fulfilled"),
      ).toHaveLength(1);
      expect(results.filter((item) => item.status === "rejected")).toHaveLength(
        1,
      );
      expect(
        await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
          where: { id: receipt.attemptId },
        }),
      ).toMatchObject({
        phase: "completed",
        authorizationRevision: identity.authorizationRevision,
      });
    });

    it("fences concurrent replacements and commits only the exact completed replacement", async () => {
      const identity = await suspendedFixture();
      const receipt = await journal.findReusable(identity);
      if (!receipt) throw new Error("receipt_missing");
      await journal.resume({ ...identity, receipt });
      const rotation = { ...identity, ...receipt };
      const claims = await Promise.allSettled([
        journal.beginRotation(rotation),
        journal.beginRotation(rotation),
      ]);
      expect(
        claims.filter((claim) => claim.status === "fulfilled"),
      ).toHaveLength(1);
      expect(
        claims.filter((claim) => claim.status === "rejected"),
      ).toHaveLength(1);
      const claim = claims.find((value) => value.status === "fulfilled");
      if (!claim || claim.status !== "fulfilled")
        throw new Error("rotation_missing");
      const next = {
        ...rotation,
        rotationAttemptId: claim.value,
        replacementTokenId: "82",
      };
      await expect(journal.completeRotation(next)).rejects.toThrow(
        "gitlab_project_setup_changed",
      );
      await journal.recordRotationToken(next);
      await expect(
        journal.recordRotationFile({ ...next, replacementTokenId: "83" }),
      ).rejects.toThrow("gitlab_project_setup_changed");
      await journal.recordRotationFile(next);
      await journal.completeRotation(next);
      const row =
        await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
          where: { id: receipt.attemptId },
        });
      expect(row).toMatchObject({
        phase: "completed",
        tokenId: "82",
        rotationAttemptId: null,
        replacementTokenId: null,
      });
      await expect(journal.completeRotation(next)).rejects.toThrow(
        "gitlab_project_setup_changed",
      );
    });

    it("cannot advance a replacement after the grant is revoked", async () => {
      const identity = await suspendedFixture();
      const receipt = await journal.findReusable(identity);
      if (!receipt) throw new Error("receipt_missing");
      await journal.resume({ ...identity, receipt });
      const rotation = { ...identity, ...receipt };
      const rotationAttemptId = await journal.beginRotation(rotation);
      await database.prisma.gitLabUserAuthorization.update({
        where: { id: identity.authorizationId },
        data: {
          status: "revoked",
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          revision: { increment: 1 },
        },
      });
      await expect(
        journal.recordRotationToken({
          ...rotation,
          rotationAttemptId,
          replacementTokenId: "82",
        }),
      ).rejects.toThrow("gitlab_connection_changed");
      const row =
        await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
          where: { id: receipt.attemptId },
        });
      expect(row).toMatchObject({
        phase: "rotation_create_pending",
        tokenId: "81",
        replacementTokenId: null,
      });
    });

    it("does not resume after authorization is revoked or if inventory is deselected", async () => {
      const identity = await suspendedFixture();
      const receipt = await journal.findReusable(identity);
      if (!receipt) throw new Error("receipt_missing");
      await database.prisma.gitLabUserAuthorization.update({
        where: { id: identity.authorizationId },
        data: {
          status: "revoked",
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          revision: { increment: 1 },
        },
      });
      await expect(journal.resume({ ...identity, receipt })).rejects.toThrow(
        "gitlab_connection_changed",
      );
      expect(
        await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
          where: { id: receipt.attemptId },
        }),
      ).toMatchObject({ phase: "suspended" });
      await database.prisma.repositoryConnection.updateMany({
        where: { provider: "gitlab", externalRepositoryId: identity.projectId },
        data: { selected: false },
      });
      await expect(journal.findReusable(identity)).rejects.toThrow(
        "gitlab_project_setup_repair_required",
      );
    });

    it("rechecks selected inventory at the final receipt transition", async () => {
      const identity = await suspendedFixture();
      const receipt = await journal.findReusable(identity);
      if (!receipt) throw new Error("receipt_missing");
      await database.prisma.repositoryConnection.updateMany({
        where: { provider: "gitlab", externalRepositoryId: identity.projectId },
        data: { selected: false },
      });
      await expect(journal.resume({ ...identity, receipt })).rejects.toThrow(
        "gitlab_project_setup_repair_required",
      );
      expect(
        await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
          where: { id: receipt.attemptId },
        }),
      ).toMatchObject({ phase: "suspended" });
    });

    it("rolls back inventory changes when the final grant revision changed", async () => {
      const identity = await suspendedFixture();
      const receipt = await journal.findReusable(identity);
      if (!receipt) throw new Error("receipt_missing");
      await database.prisma.gitLabProjectProvisioning.updateMany({
        where: { id: receipt.attemptId },
        data: { phase: "installing" },
      });
      await database.prisma.gitLabUserAuthorization.update({
        where: { id: identity.authorizationId },
        data: { revision: { increment: 1 } },
      });
      await expect(
        database.prisma.$transaction(async (tx) => {
          await tx.repositoryConnection.updateMany({
            where: {
              provider: "gitlab",
              externalRepositoryId: identity.projectId,
            },
            data: { setupStatus: "configured" },
          });
          await journal.completeInstallation(
            { ...identity, attemptId: receipt.attemptId },
            tx,
          );
        }),
      ).rejects.toThrow("gitlab_connection_changed");
      expect(
        await database.prisma.repositoryConnection.findFirstOrThrow({
          where: {
            provider: "gitlab",
            externalRepositoryId: identity.projectId,
          },
        }),
      ).toMatchObject({ setupStatus: "not_configured" });
    });

    it("revalidates an already completed setup without creating another receipt", async () => {
      const identity = await suspendedFixture();
      await database.prisma.gitLabProjectProvisioning.updateMany({
        where: { projectId: identity.projectId },
        data: { phase: "completed" },
      });
      const receipt = await journal.findReusable(identity);
      expect(receipt?.phase).toBe("completed");
      if (!receipt) throw new Error("receipt_missing");
      await journal.resume({ ...identity, receipt });
      expect(await database.prisma.gitLabProjectProvisioning.count()).toBe(1);
    });

    it("does not reactivate after a concurrent disconnect has locked the grant", async () => {
      const identity = await suspendedFixture();
      const receipt = await journal.findReusable(identity);
      if (!receipt) throw new Error("receipt_missing");
      let signalLocked!: () => void;
      const locked = new Promise<void>((resolve) => {
        signalLocked = resolve;
      });
      let release!: () => void;
      const continueDisconnect = new Promise<void>((resolve) => {
        release = resolve;
      });
      const disconnect = database.prisma.$transaction(async (tx) => {
        await tx.gitLabUserAuthorization.update({
          where: { id: identity.authorizationId },
          data: {
            status: "revoked",
            encryptedAccessToken: null,
            encryptedRefreshToken: null,
            revision: { increment: 1 },
          },
        });
        signalLocked();
        await continueDisconnect;
      });
      await locked;
      const resume = journal.resume({ ...identity, receipt }).then(
        () => "resumed",
        (error: Error) => error.message,
      );
      release();
      await disconnect;
      expect(await resume).toBe("gitlab_connection_changed");
      expect(
        await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
          where: { id: receipt.attemptId },
        }),
      ).toMatchObject({ phase: "suspended" });
    });

    it("does not restore a different owner or an uncertain provisioning attempt", async () => {
      const identity = await suspendedFixture();
      await expect(
        journal.findReusable({ ...identity, workspaceId: "other" }),
      ).rejects.toThrow("gitlab_project_setup_existing_or_repair_required");
      await database.prisma.gitLabProjectProvisioning.updateMany({
        where: { projectId: identity.projectId },
        data: { phase: "repair_required" },
      });
      expect(await journal.findReusable(identity)).toBeNull();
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
