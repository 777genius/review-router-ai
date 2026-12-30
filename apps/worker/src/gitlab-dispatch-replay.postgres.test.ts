import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { describe, expect, it, afterAll, beforeAll } from "vitest";
import {
  createPrismaClient,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import { ReviewRequestedIntentService } from "@reviewrouter/features-review-executions";
import { PrismaReviewRequestedIntentStore } from "@reviewrouter/features-review-executions/composition";
import { createMigratedTestDatabase } from "../../../packages/platform/db/src/postgres-test-fixture";
import { GitLabReviewRequestIngress } from "./gitlab-review-request-ingress";

const admin = process.env.RELIABILITY_TEST_POSTGRES_ADMIN_URL;
const scope = {
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
};
const sourceBaseUrl = "https://gitlab.com";
const projectId = "42";
const revision = {
  headSha: "a".repeat(40),
  targetSha: "b".repeat(40),
  mergeBaseSha: "c".repeat(40),
  targetBranch: "main",
};
const digestUtf8 = async (text: string) =>
  createHash("sha256").update(text).digest("hex");

describe.skipIf(!admin)(
  "GitLab duplicate delivery and dispatcher death on migrated PostgreSQL",
  () => {
    let database: Awaited<ReturnType<typeof createMigratedTestDatabase>>;
    let db: PrismaClient;
    let ingress: GitLabReviewRequestIngress;
    beforeAll(async () => {
      database = await createMigratedTestDatabase(admin!);
      db = createPrismaClient({
        databaseUrl: database.databaseUrl,
        poolMax: 4,
      });
      await seed(db);
      const intents = new PrismaReviewRequestedIntentStore(db);
      ingress = new GitLabReviewRequestIngress({
        authority: {
          open: async () => ({
            ...scope,
            projectId,
            sourceBaseUrl,
            fullName: "group/project",
            assertCurrent: async () => {},
            canRequest: async () => true,
            readMergeRequest: async () => ({
              state: "opened",
              title: "Synthetic review",
              targetBranch: "main",
              headSha: revision.headSha,
              draft: false,
              authorIsBot: false,
            }),
            readRevision: async () => revision,
          }),
        },
        intents: new ReviewRequestedIntentService(intents, intents),
        digestUtf8,
        now: () => new Date(),
        reviewDrafts: async () => false,
        readyQuietPeriodMs: 1,
        draftQuietPeriodMs: 1,
        retentionMs: 86_400_000,
      });
    }, 120_000);
    afterAll(async () => {
      await db?.$disconnect();
      await database?.cleanup();
    });

    function runWorker(phase: string) {
      const file = fileURLToPath(
        new URL(
          "../test-support/gitlab-dispatch-replay-child.ts",
          import.meta.url,
        ),
      );
      const result = spawnSync(
        process.execPath,
        ["--import", "tsx", file, phase],
        {
          timeout: 20_000,
          encoding: "utf8",
          env: {
            PATH: process.env.PATH,
            DISPATCH_REPLAY_TEST_DATABASE_URL: database.databaseUrl,
          },
        },
      );
      if (result.error) throw result.error;
      expect([result.signal, result.status], result.stderr).toEqual(
        phase === "restart" ? [null, 0] : ["SIGKILL", null],
      );
    }
    it.each(["before-receipt", "after-receipt"])(
      "never resubmits or bills an accepted pipeline after SIGKILL %s",
      async (phase) => {
        // A disposable migrated template can contain unrelated fixtures. Check
        // that this replay creates no paid-work records, regardless of those
        // pre-existing rows, instead of assuming a globally empty database.
        const beforePaidWork = {
          allocations: await db.reviewRunGatewayAllocationExecution.count(),
          leases: await db.reviewInvocationLeaseV2.count(),
          hostedGrants: await db.hostedCodexInvocationGrant.count(),
          usageGrants: await db.providerUsageGrant.count(),
          usageFacts: await db.usageSourceFact.count(),
          usageCalls: await db.usageCall.count(),
        };
        const deliveryIdentityHash = await digestUtf8(phase);
        const requestId = "review-request-" + deliveryIdentityHash;
        const event = {
          aggregateId: "gitlab-project:42",
          deliveryIdentityHash,
          expectedScope: scope,
          occurredAt: new Date(Date.now() - 1000),
          hint: {
            command: "request",
            projectId,
            mergeRequestIid: phase === "before-receipt" ? 1 : 2,
            trigger: "synchronize",
            expectedHeadSha: revision.headSha,
            draftAtIngress: false,
          },
        } as const;
        const intent = () =>
          db.reviewRequestedIntent.findUniqueOrThrow({ where: { requestId } });
        await ingress.execute(event);
        await ingress.execute(event);
        expect(await intent()).toMatchObject({
          state: "pending_dispatch",
          dispatchAttempt: 1,
        });
        runWorker(phase);
        expect(await intent()).toMatchObject({
          state: "reconciling_dispatch",
          sourceRunId: null,
        });
        const [accepted] = await db.$queryRaw<
          { id: number }[]
        >`SELECT id FROM synthetic_pipeline WHERE request_id=${requestId}`;
        expect(accepted).toBeDefined();
        const received = phase === "after-receipt";
        expect(
          await db.gitLabProtectedReviewConfig.findUniqueOrThrow({
            where: { requestId },
          }),
        ).toMatchObject({
          submittedPipelineId: received ? String(accepted!.id) : null,
        });
        await ingress.execute(event);
        runWorker("restart");
        await ingress.execute(event);
        expect(await intent()).toMatchObject(
          received
            ? {
                state: "awaiting_authorization",
                sourceRunId: String(accepted!.id),
                sourceRunAttempt: String(accepted!.id + 1000),
                dispatchAttempt: 1,
              }
            : {
                state: "terminal",
                terminalReason: "dispatch_outcome_unknown",
                sourceRunId: null,
                dispatchAttempt: 1,
              },
        );
        expect(
          await db.reviewRequestedIntent.count({
            where: { pullRequestNumber: event.hint.mergeRequestIid },
          }),
        ).toBe(1);
        expect(
          await db.$queryRaw`SELECT id FROM synthetic_pipeline WHERE request_id=${requestId}`,
        ).toEqual([accepted]);
        expect(await db.reviewRunGatewayAllocationExecution.count()).toBe(
          beforePaidWork.allocations,
        );
        expect(await db.reviewInvocationLeaseV2.count()).toBe(
          beforePaidWork.leases,
        );
        expect(await db.hostedCodexInvocationGrant.count()).toBe(
          beforePaidWork.hostedGrants,
        );
        expect(await db.providerUsageGrant.count()).toBe(
          beforePaidWork.usageGrants,
        );
        expect(await db.usageSourceFact.count()).toBe(
          beforePaidWork.usageFacts,
        );
        expect(await db.usageCall.count()).toBe(beforePaidWork.usageCalls);
      },
      50_000,
    );
  },
);

async function seed(db: PrismaClient) {
  const { workspaceId, repositoryConnectionId, scmRepositoryIdentityId } =
    scope;
  const now = new Date();
  const userId = "owner";
  await db.$executeRaw`CREATE TABLE synthetic_pipeline (id serial PRIMARY KEY, request_id text NOT NULL)`;
  await db.user.create({ data: { id: userId } });
  await db.workspace.create({
    data: { id: workspaceId, name: "Replay", slug: "replay" },
  });
  await db.gitLabInstallation.create({
    data: {
      id: "installation",
      workspaceId,
      sourceBaseUrl,
      namespacePath: "group",
      sourceKind: "project",
    },
  });
  await db.repositoryConnection.create({
    data: {
      id: repositoryConnectionId,
      workspaceId,
      provider: "gitlab",
      sourceBaseUrl,
      externalRepositoryId: projectId,
      gitlabInstallationId: "installation",
      owner: "group",
      name: "project",
      fullName: "group/project",
      defaultBranch: "main",
      visibility: "private",
      selected: true,
    },
  });
  await db.$transaction(async (tx) => {
    await tx.scmRepositoryIdentity.create({
      data: {
        scmRepositoryIdentityId,
        provider: "gitlab",
        normalizedSourceBaseUrl: sourceBaseUrl,
        externalRepositoryId: projectId,
        currentWorkspaceId: workspaceId,
        currentRepositoryConnectionId: repositoryConnectionId,
        boundAt: now,
        createdAt: now,
      },
    });
    await tx.repositoryConnection.update({
      where: { id: repositoryConnectionId },
      data: { scmRepositoryIdentityId },
    });
  });
  await db.gitLabUserAuthorization.create({
    data: {
      id: "grant",
      userId,
      sourceBaseUrl,
      clientId: "fixture",
      externalUserId: "23",
      login: "fixture",
      scope: "api",
      status: "active",
      revision: 1,
      encryptedAccessToken: "fixture",
      encryptedRefreshToken: "fixture",
      accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
      createdAt: now,
      updatedAt: now,
    },
  });
  const id = randomUUID();
  await db.gitLabProjectProvisioning.create({
    data: {
      id,
      userId,
      workspaceId,
      authorizationId: "grant",
      authorizationRevision: 1,
      projectId,
      sourceBaseUrl,
      username: "reviewrouter_" + id.replaceAll("-", ""),
      phase: "completed",
      accountId: "57",
      tokenId: "88",
    },
  });
}
