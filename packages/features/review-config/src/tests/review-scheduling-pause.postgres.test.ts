import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  acquireReviewSchedulingGuard,
  readReviewSchedulingState,
  createPrismaClient,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import { createMigratedTestDatabase } from "../../../../platform/db/src/postgres-test-fixture";
import { PrismaReviewRequestedIntentStore } from "../../../review-executions/src/infrastructure/prisma/prisma-review-requested-intent-store";
import { ReviewRequestedTriggerKind } from "../../../review-executions/src/domain/review-requested-intent";
import {
  ReviewRequestedClaimStatus,
  ReviewRequestedDispatchLookupStatus,
  ReviewRequestedDispatchRunStatus,
  ReviewRequestedDispatchSubmissionStatus,
  ReviewRequestedTransitionStatus,
} from "../../../review-executions/src/application/ports/review-requested-intent-ports";
import { PrismaReviewSchedulingSettings } from "../infrastructure/prisma/prisma-review-scheduling-settings";

import { PrismaInvocationGrantRepository } from "../../../hosted-account-pool/src/infrastructure/prisma/prisma-invocation-grant-repository";
import type { LegacyInvocationGrant } from "../../../hosted-account-pool/src/domain/invocation-grant";
import {
  hostedAccountId,
  hostedBindingId,
  hostedPoolId,
  invocationGrantId,
  invocationId,
  repositoryId,
  workspaceId,
} from "../../../hosted-account-pool/src/domain/identifiers";

import { DispatchDueReviewRequestedIntents } from "../../../review-executions/src/application/use-cases/dispatch-due-review-requested-intents";

const adminUrl = process.env.RELIABILITY_TEST_POSTGRES_ADMIN_URL;
const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");

// Detects queue loss, attempt consumption, cross-tenant writes, non-atomic audit
// and stale admission when a concurrent pause wins.
describe.skipIf(!adminUrl)(
  "review scheduling pause on migrated PostgreSQL",
  () => {
    let database: Awaited<ReturnType<typeof createMigratedTestDatabase>>;
    let prisma: PrismaClient;
    let settings: PrismaReviewSchedulingSettings;
    let intents: PrismaReviewRequestedIntentStore;
    const createdRoles = new Set<string>();
    beforeAll(async () => {
      database = await createMigratedTestDatabase(adminUrl!);
      prisma = createPrismaClient({
        databaseUrl: database.databaseUrl,
        poolMax: 8,
        transactionTimeoutMs: 10_000,
      });
      settings = new PrismaReviewSchedulingSettings(prisma);
      intents = new PrismaReviewRequestedIntentStore(prisma);
    }, 120_000);
    afterAll(async () => {
      await prisma?.$disconnect();
      await database?.cleanup();
      if (createdRoles.size === 0) return;
      const admin = createPrismaClient({ databaseUrl: adminUrl!, poolMax: 1 });
      try {
        for (const role of createdRoles) {
          if (!/^pause_(test|creator)_[a-f0-9]{32}$/u.test(role))
            throw new Error("unowned_pause_test_role");
          await admin.$executeRawUnsafe(`DROP ROLE "${role}"`);
        }
        const remaining = await admin.$queryRaw<
          Array<{ rolname: string }>
        >`SELECT rolname FROM pg_roles WHERE rolname = ANY(${[...createdRoles]}::text[])`;
        expect(remaining).toEqual([]);
      } finally {
        await admin.$disconnect();
      }
    });

    async function fixture() {
      const id = randomUUID();
      const workspaceId = `pause-workspace-${id}`;
      const repositoryId = `pause-repository-${id}`;
      const scmRepositoryIdentityId = `pause-scm-${id}`;
      await prisma.workspace.create({
        data: { id: workspaceId, slug: workspaceId, name: "Pause test" },
      });
      await prisma.scmRepositoryIdentity.create({
        data: {
          scmRepositoryIdentityId,
          provider: "github",
          normalizedSourceBaseUrl: "https://github.com",
          externalRepositoryId: id,
          createdAt: new Date(),
        },
      });
      await prisma.repositoryConnection.create({
        data: {
          id: repositoryId,
          workspaceId,
          scmRepositoryIdentityId,
          externalRepositoryId: id,
          owner: "synthetic",
          name: id,
          fullName: `synthetic/${id}`,
          defaultBranch: "main",
          visibility: "private",
          selected: true,
        },
      });
      return { workspaceId, repositoryId, scmRepositoryIdentityId };
    }
    function state(scope: { workspaceId: string; repositoryId: string }) {
      return prisma.$transaction(async (tx) => {
        await acquireReviewSchedulingGuard(tx, scope.workspaceId, "read");
        return readReviewSchedulingState(
          tx,
          scope.workspaceId,
          scope.repositoryId,
        );
      });
    }
    function save(
      scope: { workspaceId: string; repositoryId?: string },
      paused: boolean,
    ) {
      return settings.save({
        ...scope,
        paused,
        actor: "pause-test",
        auditMetadata: { source: "regression" },
      });
    }
    async function queue(scope: Awaited<ReturnType<typeof fixture>>, pr = 1) {
      const requestId = `pause-request-${randomUUID()}`;
      const now = new Date(Date.now() - 1_000);
      await intents.registerIntent({
        candidate: {
          requestId,
          workspaceId: scope.workspaceId,
          repositoryConnectionId: scope.repositoryId,
          scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
          pullRequestNumber: pr,
          revision: {
            baseSha: "a".repeat(40),
            mergeBaseSha: "b".repeat(40),
            headSha: "c".repeat(40),
            reviewRevisionHash: digest(requestId),
          },
          triggerKind: ReviewRequestedTriggerKind.PullRequestSynchronized,
          deliveryIdentityHash: digest(`delivery-${requestId}`),
          canonicalRequestHash: digest(`request-${requestId}`),
          notBefore: now,
          createdAt: now,
          retainUntil: new Date(Date.now() + 86_400_000),
        },
      });
      return requestId;
    }
    function claim(requestId: string) {
      const now = new Date();
      return intents.claimIntent({
        requestId,
        claimId: randomUUID(),
        ownerIdHash: digest(randomUUID()),
        now,
        claimUntil: new Date(now.getTime() + 30_000),
      });
    }
    it("workspace resume preserves repository pause and repository selection", async () => {
      const scope = await fixture();
      await save(scope, true);
      await save({ workspaceId: scope.workspaceId }, true);
      await save({ workspaceId: scope.workspaceId }, false);
      expect(await state(scope)).toEqual({
        workspacePaused: false,
        repositoryPaused: true,
      });
      expect(
        await prisma.repositoryConnection.findUniqueOrThrow({
          where: { id: scope.repositoryId },
        }),
      ).toMatchObject({ selected: true });
      const requestId = await queue(scope);
      expect((await claim(requestId)).status).toBe(
        ReviewRequestedClaimStatus.Busy,
      );
      await save(scope, false);
      expect((await claim(requestId)).status).toBe(
        ReviewRequestedClaimStatus.Claimed,
      );
      expect(
        await prisma.auditEvent.findMany({
          where: { workspaceId: scope.workspaceId },
          orderBy: { createdAt: "asc" },
        }),
      ).toMatchObject([
        {
          action: "repository.review_pause_saved",
          targetId: scope.repositoryId,
          metadata: { reviewsPaused: true },
        },
        {
          action: "workspace.review_pause_saved",
          targetId: scope.workspaceId,
          metadata: { reviewsPaused: true },
        },
        {
          action: "workspace.review_pause_saved",
          targetId: scope.workspaceId,
          metadata: { reviewsPaused: false },
        },
        {
          action: "repository.review_pause_saved",
          targetId: scope.repositoryId,
          metadata: { reviewsPaused: false },
        },
      ]);
    });
    it("rejects foreign repositories without changing or auditing them", async () => {
      const owner = await fixture();
      const foreign = await fixture();
      await expect(
        save(
          {
            workspaceId: owner.workspaceId,
            repositoryId: foreign.repositoryId,
          },
          true,
        ),
      ).rejects.toThrow("repository_not_found");
      expect(await state(foreign)).toEqual({
        workspacePaused: false,
        repositoryPaused: false,
      });
      expect(
        await prisma.auditEvent.count({
          where: {
            workspaceId: { in: [owner.workspaceId, foreign.workspaceId] },
          },
        }),
      ).toBe(0);
    });
    it("rolls the setting back if the durable audit insert fails", async () => {
      const scope = await fixture();
      await prisma.$executeRawUnsafe(
        `CREATE FUNCTION pause_test_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.actor = 'pause-test-reject' THEN RAISE EXCEPTION 'pause_test_audit_rejected'; END IF; RETURN NEW; END $$`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE TRIGGER pause_test_audit BEFORE INSERT ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION pause_test_reject_audit()`,
      );
      try {
        await expect(
          settings.save({
            ...scope,
            paused: true,
            actor: "pause-test-reject",
            auditMetadata: {},
          }),
        ).rejects.toMatchObject({
          meta: {
            driverAdapterError: {
              cause: {
                originalCode: "P0001",
                originalMessage: "pause_test_audit_rejected",
              },
            },
          },
        });
        expect(await state(scope)).toEqual({
          workspacePaused: false,
          repositoryPaused: false,
        });
        expect(
          await prisma.auditEvent.count({
            where: { workspaceId: scope.workspaceId },
          }),
        ).toBe(0);
      } finally {
        await prisma.$executeRawUnsafe(
          `DROP TRIGGER pause_test_audit ON "AuditEvent"`,
        );
        await prisma.$executeRawUnsafe(
          `DROP FUNCTION pause_test_reject_audit()`,
        );
      }
    });
    it("restricted role can lock and write pause rows while repository selection remains protected", async () => {
      const scope = await fixture();
      const role = `pause_test_${randomUUID().replaceAll("-", "")}`;
      await prisma.$executeRawUnsafe(
        `CREATE ROLE ${role} LOGIN PASSWORD 'fixture-only'`,
      );
      createdRoles.add(role);
      await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${role}`);
      await prisma.$executeRawUnsafe(
        `GRANT SELECT ON "Workspace", "RepositoryConnection" TO ${role}`,
      );
      await prisma.$executeRawUnsafe(
        `GRANT SELECT, INSERT, UPDATE, DELETE ON "ReviewSchedulingPause" TO ${role}`,
      );
      await prisma.$executeRawUnsafe(
        `GRANT SELECT, INSERT ON "AuditEvent" TO ${role}`,
      );
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        await acquireReviewSchedulingGuard(tx, scope.workspaceId, "read");
        expect(
          await readReviewSchedulingState(
            tx,
            scope.workspaceId,
            scope.repositoryId,
          ),
        ).toEqual({ workspacePaused: false, repositoryPaused: false });
      });
      const restrictedUrl = new URL(database.databaseUrl);
      restrictedUrl.username = role;
      restrictedUrl.password = "fixture-only";
      const restricted = createPrismaClient({
        databaseUrl: restrictedUrl.toString(),
        poolMax: 1,
      });
      try {
        await new PrismaReviewSchedulingSettings(restricted).save({
          ...scope,
          paused: true,
          actor: "pause-restricted-test",
          auditMetadata: {},
        });
      } finally {
        await restricted.$disconnect();
      }
      expect(await state(scope)).toEqual({
        workspacePaused: false,
        repositoryPaused: true,
      });
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
          await tx.$executeRaw`UPDATE "RepositoryConnection" SET "selected" = false WHERE "id" = ${scope.repositoryId}`;
        }),
      ).rejects.toMatchObject({
        code: "P2010",
        meta: expect.objectContaining({
          driverAdapterError: expect.objectContaining({
            cause: expect.objectContaining({ originalCode: "42501" }),
          }),
        }),
      });
      expect(
        await prisma.repositoryConnection.findUniqueOrThrow({
          where: { id: scope.repositoryId },
        }),
      ).toMatchObject({ selected: true });
    });
    it("seeds workspace policy through its trusted trigger without granting the creator pause writes or function execution", async () => {
      const role = `pause_creator_${randomUUID().replaceAll("-", "")}`;
      await prisma.$executeRawUnsafe(
        `CREATE ROLE ${role} LOGIN PASSWORD 'fixture-only'`,
      );
      createdRoles.add(role);
      await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${role}`);
      await prisma.$executeRawUnsafe(
        `GRANT SELECT, INSERT ON "Workspace" TO ${role}`,
      );
      const [privileges] = await prisma.$queryRaw<
        Array<{ execute: boolean; insert: boolean }>
      >`SELECT has_function_privilege(${role}, 'public.initialize_review_scheduling_pause()', 'EXECUTE') AS execute, has_table_privilege(${role}, 'public."ReviewSchedulingPause"', 'INSERT') AS insert`;
      expect(privileges).toEqual({ execute: false, insert: false });
      const url = new URL(database.databaseUrl);
      url.username = role;
      url.password = "fixture-only";
      const creator = createPrismaClient({
        databaseUrl: url.toString(),
        poolMax: 1,
      });
      const workspaceId = `pause-creator-${randomUUID()}`;
      try {
        await creator.workspace.create({
          data: {
            id: workspaceId,
            slug: workspaceId,
            name: "Restricted creator",
          },
        });
      } finally {
        await creator.$disconnect();
      }
      expect(
        await prisma.reviewSchedulingPause.findUniqueOrThrow({
          where: {
            workspaceId_scopeKey: { workspaceId, scopeKey: "workspace" },
          },
        }),
      ).toMatchObject({
        repositoryConnectionId: null,
        paused: false,
        revision: 0n,
      });
    });
    it("filters paused queues before LIMIT and resumes without changing queued attempts", async () => {
      const paused = await fixture();
      const active = await fixture();
      const blockedId = await queue(paused);
      const activeId = await queue(active);
      await save({ workspaceId: paused.workspaceId }, true);
      const before = await prisma.reviewRequestedIntent.findUniqueOrThrow({
        where: { requestId: blockedId },
      });
      expect(
        (await intents.listDue({ now: new Date(), limit: 1 })).map(
          (entry) => entry.requestId,
        ),
      ).toEqual([activeId]);
      expect((await claim(blockedId)).status).toBe(
        ReviewRequestedClaimStatus.Busy,
      );
      expect(
        await prisma.reviewRequestedIntent.findUniqueOrThrow({
          where: { requestId: blockedId },
        }),
      ).toEqual(before);
      await save({ workspaceId: paused.workspaceId }, false);
      expect((await claim(blockedId)).status).toBe(
        ReviewRequestedClaimStatus.Claimed,
      );
    });
    it("pause between claim and submission preserves the claim and dispatch attempt", async () => {
      const scope = await fixture();
      const requestId = await queue(scope);
      const claimed = await claim(requestId);
      expect(claimed.status).toBe(ReviewRequestedClaimStatus.Claimed);
      const token = claimed.intent!.claim!;
      const now = new Date();
      const submission = {
        requestId,
        claimId: token.claimId,
        ownerIdHash: token.ownerIdHash,
        fencingToken: token.fencingToken,
        now,
        nextResolutionAt: new Date(now.getTime() + 1_000),
        resolutionDeadlineAt: new Date(now.getTime() + 60_000),
      };
      const before = await prisma.reviewRequestedIntent.findUniqueOrThrow({
        where: { requestId },
      });
      await save(scope, true);
      expect((await intents.beginSubmission(submission)).status).toBe(
        ReviewRequestedTransitionStatus.Conflict,
      );
      expect(
        await prisma.reviewRequestedIntent.findUniqueOrThrow({
          where: { requestId },
        }),
      ).toEqual(before);
      await save(scope, false);
      expect((await intents.beginSubmission(submission)).status).toBe(
        ReviewRequestedTransitionStatus.Applied,
      );
    });
    it("fails closed when a workspace sentinel is missing without consuming its queued request", async () => {
      const scope = await fixture();
      const requestId = await queue(scope);
      const before = await prisma.reviewRequestedIntent.findUniqueOrThrow({
        where: { requestId },
      });
      await prisma.reviewSchedulingPause.deleteMany({
        where: { workspaceId: scope.workspaceId, scopeKey: "workspace" },
      });
      expect((await claim(requestId)).status).toBe(
        ReviewRequestedClaimStatus.SchedulingUnavailable,
      );
      expect(
        await prisma.reviewRequestedIntent.findUniqueOrThrow({
          where: { requestId },
        }),
      ).toEqual(before);
    });
    async function unrelatedRequests(requestIds: readonly string[]) {
      return (
        await prisma.reviewRequestedIntent.findMany({
          where: { requestId: { notIn: [...requestIds] } },
          select: { requestId: true },
        })
      ).map((row) => row.requestId);
    }
    it("filters missing-sentinel workspace A before LIMIT so healthy workspace B is selected", async () => {
      const broken = await fixture();
      const healthy = await fixture();
      const brokenId = await queue(broken);
      const healthyId = await queue(healthy);
      await prisma.reviewSchedulingPause.deleteMany({
        where: { workspaceId: broken.workspaceId, scopeKey: "workspace" },
      });
      const due = await intents.listDue({
        now: new Date(),
        limit: 1,
        excludeAlwaysRequestIds: await unrelatedRequests([brokenId, healthyId]),
      });
      expect(due.map((intent) => intent.requestId)).toEqual([healthyId]);
    });
    it("isolates corruption between listing and first claim while dispatching the healthy workspace", async () => {
      const broken = await fixture();
      const healthy = await fixture();
      const brokenId = await queue(broken);
      const healthyId = await queue(healthy);
      const due = await intents.listDue({
        now: new Date(),
        limit: 2,
        excludeAlwaysRequestIds: await unrelatedRequests([brokenId, healthyId]),
      });
      expect(due.map((intent) => intent.requestId)).toEqual([
        brokenId,
        healthyId,
      ]);
      const before = await prisma.reviewRequestedIntent.findUniqueOrThrow({
        where: { requestId: brokenId },
      });
      await prisma.reviewSchedulingPause.deleteMany({
        where: { workspaceId: broken.workspaceId, scopeKey: "workspace" },
      });
      const listing = vi.spyOn(intents, "listDue").mockResolvedValueOnce(due);
      const submitted: string[] = [];
      const dispatcher = new DispatchDueReviewRequestedIntents(
        intents,
        intents,
        {
          prepare: async ({ intent }) => ({
            submit: async () => {
              submitted.push(intent.requestId);
              return {
                status: ReviewRequestedDispatchSubmissionStatus.Accepted,
                sourceRunId: "7001",
                sourceRunAttempt: "1",
              };
            },
          }),
          findByRequestIdentity: async () => ({
            status: ReviewRequestedDispatchLookupStatus.Absent,
          }),
          inspectKnownRun: async () => ({
            status: ReviewRequestedDispatchRunStatus.Pending,
          }),
          inspectRunnerWait: async () => ({
            waitingForRunner: false,
            neverStarted: false,
            revisionCurrent: true,
          }),
          cancelKnownRun: async () => {},
        },
        { now: () => new Date() },
        { nextClaimId: randomUUID, nextRequestId: randomUUID },
        { digestUtf8: async (value) => digest(value) },
      );
      try {
        expect(
          await dispatcher.execute({
            ownerIdHash: digest("post-review-owner"),
            limit: 2,
          }),
        ).toMatchObject({
          scanned: 2,
          claimed: 1,
          dispatched: 1,
          failed: 1,
          schedulingUnavailable: 1,
        });
        expect(submitted).toEqual([healthyId]);
        expect(
          await prisma.reviewRequestedIntent.findUniqueOrThrow({
            where: { requestId: brokenId },
          }),
        ).toEqual(before);
      } finally {
        listing.mockRestore();
      }
    });
    it("first-seen repository admission does not need a parent workspace write lock", async () => {
      const scope = await fixture();
      expect(
        await prisma.reviewSchedulingPause.count({
          where: {
            workspaceId: scope.workspaceId,
            repositoryConnectionId: scope.repositoryId,
          },
        }),
      ).toBe(0);
      await prisma.$transaction(async (owner) => {
        await owner.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${scope.workspaceId} FOR UPDATE`;
        await prisma.$transaction(async (other) => {
          await other.$executeRawUnsafe("SET LOCAL lock_timeout = '250ms'");
          await acquireReviewSchedulingGuard(other, scope.workspaceId, "read");
          expect(
            await readReviewSchedulingState(
              other,
              scope.workspaceId,
              scope.repositoryId,
            ),
          ).toEqual({ workspacePaused: false, repositoryPaused: false });
        });
      });
      expect(
        await prisma.reviewSchedulingPause.count({
          where: {
            workspaceId: scope.workspaceId,
            repositoryConnectionId: scope.repositoryId,
          },
        }),
      ).toBe(0);
    });
    it.each(["workspace", "repository"] as const)(
      "Hosted Pool fresh grant insert rejects %s pause before writing authority",
      async (pausedScope) => {
        const scope = await fixture();
        const now = new Date();
        const expiresAt = new Date(now.getTime() + 60_000);
        const id = invocationGrantId(randomUUID());
        const invocation = invocationId(randomUUID());
        const binding = hostedBindingId(randomUUID());
        const account = hostedAccountId(randomUUID());
        const grant: LegacyInvocationGrant = {
          id,
          invocationId: invocation,
          repositoryId: repositoryId(scope.repositoryId),
          workspaceId: workspaceId(scope.workspaceId),
          poolId: hostedPoolId(randomUUID()),
          repositoryBindingId: binding,
          primaryAccountId: account,
          activeAccountId: account,
          backupAccountId: null,
          backupActivated: false,
          failoverCount: 0,
          successfulProviderResponseRecorded: false,
          capabilityTokenHash: digest(randomUUID()),
          runtimeAuthzEpoch: 1n,
          commentTokenRefreshCapability: {
            tokenHash: digest(randomUUID()),
            grantId: id,
            invocationId: invocation,
            repositoryBindingId: binding,
            expiresAt,
            maxUses: 1,
            useCount: 0,
            revokedAt: null,
          },
          authority: {
            repositoryBindingId: binding,
            reviewRequestId: randomUUID(),
            providerInvocationKey: randomUUID(),
            runId: "1",
            runAttempt: 1,
            model: "synthetic",
            policyFingerprint: digest("policy"),
            runtimeConfigVersion: 1,
            bindingRevision: 1,
            authzEpoch: 1n,
          },
          budget: {
            expiresAt,
            maxRequests: 2,
            maxConcurrentRequests: 1,
            maxRequestBytes: 1_024,
            maxResponseBytes: 1_024,
            maxOutputTokens: 32,
          },
          admittedRequestIds: [],
          inFlightRequestIds: [],
          createdAt: now,
        };
        await save(
          pausedScope === "workspace"
            ? { workspaceId: scope.workspaceId }
            : scope,
          true,
        );
        await expect(
          new PrismaInvocationGrantRepository(prisma).insert(grant),
        ).rejects.toThrow("reviews_paused");
        expect(
          await prisma.hostedCodexInvocationGrant.findUnique({ where: { id } }),
        ).toBeNull();
      },
    );
    it.each(["workspace", "repository"] as const)(
      "a %s pause writer ahead of a waiting admission prevents its stale admission",
      async (pausedScope) => {
        const scope = await fixture();
        const requestId = await queue(scope);
        const before = await prisma.reviewRequestedIntent.findUniqueOrThrow({
          where: { requestId },
        });
        let release!: () => void;
        let ready!: () => void;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        const acquired = new Promise<void>((resolve) => {
          ready = resolve;
        });
        const reader = prisma.$transaction(async (tx) => {
          await acquireReviewSchedulingGuard(tx, scope.workspaceId, "read");
          ready();
          await held;
        });
        let writer: ReturnType<typeof save> | undefined;
        let admission: ReturnType<typeof claim> | undefined;
        try {
          await acquired;
          writer = save(
            pausedScope === "workspace"
              ? { workspaceId: scope.workspaceId }
              : scope,
            true,
          );
          async function waitForAdvisoryWait(functionName: string) {
            const deadline = Date.now() + 2_000;
            while (Date.now() < deadline) {
              const rows = await prisma.$queryRaw<
                Array<{ waiting: boolean }>
              >`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'advisory' AND query LIKE ${`%${functionName}(%`}) AS waiting`;
              if (rows[0]?.waiting) return;
              await delay(5);
            }
            throw new Error(`pause_test_lock_wait_missing:${functionName}`);
          }
          await waitForAdvisoryWait("pg_advisory_xact_lock");
          admission = claim(requestId);
          await waitForAdvisoryWait("pg_advisory_xact_lock_shared");
          release();
          await reader;
          await writer;
          expect([
            ReviewRequestedClaimStatus.Busy,
            ReviewRequestedClaimStatus.StaleClaim,
          ]).toContain((await admission).status);
          expect((await claim(requestId)).status).toBe(
            ReviewRequestedClaimStatus.Busy,
          );
          expect(
            await prisma.reviewRequestedIntent.findUniqueOrThrow({
              where: { requestId },
            }),
          ).toEqual(before);
        } finally {
          release();
          await Promise.allSettled(
            [reader, writer, admission].filter(
              (operation) => operation !== undefined,
            ),
          );
        }
      },
    );
  },
);
