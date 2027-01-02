import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Prisma } from "@prisma/client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createPrismaClient,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import { PrismaReviewExecutionStore } from "../infrastructure/prisma/prisma-review-execution-store";
import {
  AcquireOrJoinInvocationFlight,
  AcquireOrJoinInvocationFlightStatus,
} from "../application/use-cases/acquire-or-join-invocation-flight";
import { isTransactionConflictError } from "../infrastructure/prisma/prisma-review-execution-utils";
import { PrismaReviewRequestedIntentStore } from "../infrastructure/prisma/prisma-review-requested-intent-store";
import {
  ReviewRequestAdmissionState,
  ReviewRequestedIntentState,
  ReviewRequestedIntentTerminalReason,
  ReviewRequestedTriggerKind,
  type ReviewRequestedIntent,
} from "../domain/review-requested-intent";
import {
  type ReviewExecutionScope,
  type ReviewExecutionSnapshot,
} from "../domain/review-execution";
import {
  ReviewExecutionAdmissionStatus,
  ReviewExecutionAdmissionVerdict,
  ReviewExecutionFinalizeStatus,
  ReviewExecutionPrepareStatus,
  ReviewExecutionLifecycleTransitionStatus,
  ReviewInvocationLeaseAcquireStatus,
  ReviewObservationAttachmentStatus,
  type FinalizeReviewExecutionCommand,
} from "../application/ports/review-execution-ports";
import {
  ReviewRequestedClaimStatus,
  ReviewRequestedDispatchSubmissionStatus,
  ReviewRequestedDispatchRunStatus,
  ReviewRequestedRegisterStatus,
  ReviewRequestedTransitionStatus,
} from "../application/ports/review-requested-intent-ports";
import { RecoverReviewRequestedDispatches } from "../application/use-cases/recover-review-requested-dispatches";
import { DispatchDueReviewRequestedIntents } from "../application/use-cases/dispatch-due-review-requested-intents";
import { ReviewRequestedDispatchLookupStatus } from "../application/ports/review-requested-intent-ports";
import {
  leaseCommand,
  prepareAndAdmit,
  prepareCommand,
  runReviewExecutionStoreContract,
  type ReviewExecutionStoreContractHarness,
  workSlot,
} from "../testing/review-execution-store-contract";

const databaseUrl = process.env.REVIEW_ROUTER_PROVIDER_SCOPE_TEST_DATABASE_URL;

/** A request whose run was dispatched and now waits for authorization. */
async function dispatchQueuedRequest(
  store: PrismaReviewRequestedIntentStore,
  scope: ReviewExecutionScope,
  requestId: string,
  windowMs: number,
): Promise<ReviewRequestedIntent> {
  const now = new Date();
  await store.registerIntent({
    candidate: {
      ...scope,
      requestId,
      revision: {
        baseSha: "a".repeat(40),
        mergeBaseSha: "b".repeat(40),
        headSha: "c".repeat(40),
        reviewRevisionHash: hash(1),
      },
      triggerKind: ReviewRequestedTriggerKind.PullRequestSynchronized,
      deliveryIdentityHash: hashFromText(randomUUID()),
      canonicalRequestHash: hashFromText(randomUUID()),
      notBefore: now,
      createdAt: now,
      retainUntil: new Date(now.getTime() + 86400000),
    },
  });
  const claimed = await store.claimIntent({
    requestId,
    claimId: randomUUID(),
    ownerIdHash: hashFromText(randomUUID()),
    now,
    claimUntil: new Date(now.getTime() + 30000),
  });
  const claim = claimed.intent!.claim!;
  const submission = {
    requestId,
    claimId: claim.claimId,
    ownerIdHash: claim.ownerIdHash,
    fencingToken: claim.fencingToken,
    now,
    nextResolutionAt: new Date(now.getTime() + 10),
    resolutionDeadlineAt: new Date(now.getTime() + windowMs),
  };
  await store.beginSubmission(submission);
  const recorded = await store.recordDispatch({
    ...submission,
    sourceRunId: "702",
    sourceRunAttempt: "1",
  });
  if (!recorded.intent) throw new Error("queued_request_fixture_missing");
  return recorded.intent;
}

async function databaseClock(): Promise<Date> {
  const [row] = await prisma.$queryRaw<Array<{ now: Date }>>`
    SELECT clock_timestamp() AS now`;
  return row!.now;
}
let prisma: PrismaClient;
const currentWorkspaceIds = new Set<string>();
const limitsProfileId = "limits-contract";
const sloProfileId = "slo-contract";
// This suite intentionally runs against the historical through-000079 schema.
// Current Prisma must not select attachment columns added after that boundary.
const historicalAuthorizationOmit = {
  runtimeSnapshotCanonicalJson: true,
  gatewayExecutionCanonicalJson: true,
  skillsSnapshotCanonicalJson: true,
} as const;

if (databaseUrl) {
  beforeAll(async () => {
    prisma = createPrismaClient({ databaseUrl, poolMax: 8 });
    // Test-only bridge: current generated Prisma reads/writes these nullable
    // lineage columns even with history capture disabled. Keep the historical
    // authority/attachment assertions at 000079; this does not qualify a new
    // production binary against an unmigrated schema or activate history.
    await prisma.$executeRaw`ALTER TABLE "ReviewRequestedIntent" ADD COLUMN IF NOT EXISTS "historyRootRequestId" TEXT`;
    await prisma.$executeRaw`ALTER TABLE "ReviewExecutionV2" ADD COLUMN IF NOT EXISTS "historyRootRequestId" TEXT, ADD COLUMN IF NOT EXISTS "historyDispatchAttempt" INTEGER`;
    // This explicit through-000079 fixture keeps its authority/activation
    // catalog unchanged. The current intent adapter additionally needs the
    // isolated passive scheduling projection, just as it needs lineage above.
    // This test-only overlay does not qualify an unmigrated production binary.
    const [scheduling] = await prisma.$queryRaw<Array<{ present: boolean }>>`
      SELECT to_regclass('public."ReviewSchedulingPause"') IS NOT NULL AS present
    `;
    if (!scheduling?.present) {
      await prisma.$executeRawUnsafe(
        `CREATE UNIQUE INDEX IF NOT EXISTS "RepositoryConnection_id_workspaceId_key" ON "RepositoryConnection"("id", "workspaceId")`,
      );
      const { Client } = await import("pg");
      const sql = new Client({ connectionString: databaseUrl });
      await sql.connect();
      try {
        await sql.query(
          await readFile(
            new URL(
              "../../../../platform/db/prisma/migrations/000173_review_scheduling_pause/migration.sql",
              import.meta.url,
            ),
            "utf8",
          ),
        );
      } finally {
        await sql.end();
      }
    }
    await seedSharedProfiles();
  });

  afterEach(async () => {
    for (const workspaceId of currentWorkspaceIds) {
      await cleanupScope(workspaceId);
    }
    currentWorkspaceIds.clear();
  });

  afterAll(async () => {
    await prisma.reviewProtocolLimitsV2.deleteMany({
      where: { protocolLimitsProfileId: limitsProfileId },
    });
    await prisma.reviewOperationalSloProfileV2.deleteMany({
      where: { operationalSloProfileId: sloProfileId },
    });
    await prisma.$disconnect();
  });

  runReviewExecutionStoreContract("Prisma", createHarness);

  describe("Prisma review execution PostgreSQL invariants", () => {
    it("recovers a proven failed attempt only while revoked authority and stream identity still match", async () => {
      const harness = await createHarness();
      const executions = harness.executions as PrismaReviewExecutionStore;
      const authority = await prisma.reviewRunAuthorization.findUniqueOrThrow({
        omit: historicalAuthorizationOmit,
        where: { authorizationId: harness.authorizationId },
      });
      const running = (
        await prepareAndAdmit(harness, authority.sourceRunId.slice(4))
      ).snapshot;
      const now = new Date();
      const requestId = `terminal-recovery-${randomUUID()}`;
      await prisma.reviewRequestedIntent.create({
        data: {
          ...harness.scope,
          requestId,
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hash(1),
          triggerKind: ReviewRequestedTriggerKind.PullRequestSynchronized,
          deliveryIdentityHash: hashFromText(requestId),
          canonicalRequestHash: hashFromText(`${requestId}-canonical`),
          notBefore: now,
          createdAt: now,
          updatedAt: now,
          retainUntil: new Date(now.getTime() + 86_400_000),
          authorizationId: harness.authorizationId,
          executionId: running.execution.executionId,
          sourceRunId: authority.sourceRunId,
          sourceRunAttempt: authority.sourceRunAttempt,
        },
      });
      const command = {
        scope: harness.scope,
        executionId: running.execution.executionId,
        expectedStreamVersion: running.stream.version,
        authorizationId: harness.authorizationId,
        sourceRunId: authority.sourceRunId,
        sourceRunAttempt: authority.sourceRunAttempt,
        now,
      };
      const listing = {
        before: new Date(now.getTime() + 1000),
        after: "",
        limit: 6,
      };
      expect(await executions.listRevokedRunning(listing)).toHaveLength(0);
      expect(
        await executions.failObservedTerminalRunningExecution(command),
      ).toMatchObject({
        status: ReviewExecutionLifecycleTransitionStatus.NotEligible,
      });
      await prisma.reviewRunAuthorization.update({
        where: { authorizationId: harness.authorizationId },
        data: { state: "revoked", revokedAt: now },
        omit: historicalAuthorizationOmit,
      });
      expect(await executions.listRevokedRunning(listing)).toHaveLength(1);
      await prisma.reviewRequestedIntent.update({
        where: { requestId },
        data: { sourceRunAttempt: "2" },
      });
      expect(
        await executions.failObservedTerminalRunningExecution(command),
      ).toMatchObject({
        status: ReviewExecutionLifecycleTransitionStatus.NotEligible,
      });
      await prisma.reviewRequestedIntent.update({
        where: { requestId },
        data: { sourceRunAttempt: authority.sourceRunAttempt },
      });
      expect(
        await executions.failObservedTerminalRunningExecution({
          ...command,
          sourceRunAttempt: "2",
        }),
      ).toMatchObject({
        status: ReviewExecutionLifecycleTransitionStatus.NotEligible,
      });
      expect(
        await executions.failObservedTerminalRunningExecution({
          ...command,
          expectedStreamVersion: running.stream.version - 1n,
        }),
      ).toMatchObject({
        status: ReviewExecutionLifecycleTransitionStatus.ConcurrencyConflict,
      });
      expect(
        await executions.failObservedTerminalRunningExecution(command),
      ).toMatchObject({
        status: ReviewExecutionLifecycleTransitionStatus.Applied,
        snapshot: {
          execution: { state: "failed" },
          stream: { activeExecutionId: null },
        },
      });
    });
    it("rejects stale input before charging a budget-one slot and restores an already granted capability", async () => {
      const harness = await createHarness();
      const identity = `memory-input-${randomUUID()}`;
      const slot = { ...workSlot(`slot-${identity}`, 4), attemptBudget: 1 };
      const prepared = await harness.executions.prepareExecution({
        ...prepareCommand(harness, identity, [workSlot(slot.workSlotId, 4)]),
        workSlots: [slot],
      });
      expect(prepared.status).toBe(ReviewExecutionPrepareStatus.Prepared);
      const admission = await harness.executions.confirmAdmission({
        scope: harness.scope,
        expectedStreamVersion: prepared.snapshot!.stream.version,
        executionId: prepared.snapshot!.execution.executionId,
        authorizationId: harness.authorizationId,
        mutationEpoch: 1n,
        requestedRevision: prepared.snapshot!.execution.revision,
        observedRevision: prepared.snapshot!.execution.revision,
        verdict: ReviewExecutionAdmissionVerdict.Current,
        checkedAt: new Date(),
      });
      expect(admission.status).toBe(ReviewExecutionAdmissionStatus.Admitted);
      let inputCurrent = false;
      let admissionCalls = 0;
      const executions = new PrismaReviewExecutionStore(prisma, {
        inputAdmission: {
          async lock() {},
          async admit() {
            admissionCalls++;
            return inputCurrent;
          },
        },
      });
      const request = leaseCommand(harness, admission.snapshot!, identity);
      expect((await executions.acquireLease(request)).status).toBe(
        ReviewInvocationLeaseAcquireStatus.InputStale,
      );
      const unchanged = await executions.findExecution(
        admission.snapshot!.execution.executionId,
      );
      expect(unchanged?.execution.workSlots[0]?.nextAttemptOrdinal).toBe(1);
      expect(
        await prisma.reviewInvocationLeaseV2.count({
          where: { executionId: request.executionId },
        }),
      ).toBe(0);
      inputCurrent = true;
      const granted = await executions.acquireLease(request);
      expect(granted.status).toBe(ReviewInvocationLeaseAcquireStatus.Acquired);
      expect(granted.lease?.attemptOrdinal).toBe(1);
      inputCurrent = false;
      const callsBeforeReplay = admissionCalls;
      const restored = await executions.acquireLease(request);
      expect(restored.status).toBe(ReviewInvocationLeaseAcquireStatus.Restored);
      expect(restored.lease?.fencingToken).toBe(granted.lease?.fencingToken);
      expect(admissionCalls).toBe(callsBeforeReplay);
    });

    it("reclaims a stale provider lane incumbent instead of blocking the lane", async () => {
      const suffix = randomUUID();
      const owner = await createHarness();
      const ownerRun = await prepareAndAdmit(owner, `lane-owner-${suffix}`);
      const ownerLease = await owner.executions.acquireLease(
        leaseCommand(owner, ownerRun.snapshot, `lane-owner-${suffix}`),
      );
      expect(ownerLease.status).toBe(
        ReviewInvocationLeaseAcquireStatus.Acquired,
      );

      // The production incident: a crashed run leaves state=active past
      // expiresAt while the auto-revoke sweeper has not run yet. The check
      // constraint keeps expiresAt > acquiredAt, so age the whole row.
      await prisma.reviewInvocationLeaseV2.update({
        where: { leaseId: `lease-lane-owner-${suffix}` },
        data: {
          acquiredAt: new Date(Date.now() - 90_000),
          renewedAt: new Date(Date.now() - 90_000),
          expiresAt: new Date(Date.now() - 60_000),
        },
      });

      const newcomer = await createHarness();
      const newcomerRun = await prepareAndAdmit(
        newcomer,
        `lane-newcomer-${suffix}`,
      );
      const acquired = await newcomer.executions.acquireLease(
        leaseCommand(newcomer, newcomerRun.snapshot, `lane-newcomer-${suffix}`),
      );
      expect(acquired.status).toBe(ReviewInvocationLeaseAcquireStatus.Acquired);
      await expect(
        prisma.reviewInvocationLeaseV2.findUnique({
          where: { leaseId: `lease-lane-owner-${suffix}` },
          select: { state: true },
        }),
      ).resolves.toEqual({ state: "expired" });
    });

    it("keeps a live provider lane incumbent blocking", async () => {
      const suffix = randomUUID();
      const owner = await createHarness();
      const ownerRun = await prepareAndAdmit(
        owner,
        `lane-live-owner-${suffix}`,
      );
      expect(
        (
          await owner.executions.acquireLease(
            leaseCommand(owner, ownerRun.snapshot, `lane-live-owner-${suffix}`),
          )
        ).status,
      ).toBe(ReviewInvocationLeaseAcquireStatus.Acquired);

      const newcomer = await createHarness();
      const newcomerRun = await prepareAndAdmit(
        newcomer,
        `lane-live-newcomer-${suffix}`,
      );
      const busy = await newcomer.executions.acquireLease(
        leaseCommand(
          newcomer,
          newcomerRun.snapshot,
          `lane-live-newcomer-${suffix}`,
        ),
      );
      expect(busy.status).toBe(ReviewInvocationLeaseAcquireStatus.Busy);
    });

    it("serializes concurrent prepare attempts without allocating duplicate executions", async () => {
      const harness = await createHarness();
      const command = prepareCommand(harness, "concurrent-prepare", [
        workSlot("slot-concurrent-prepare", 6),
      ]);

      const results = await settleConcurrent([
        harness.executions.prepareExecution(command),
        harness.executions.prepareExecution(command),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([
        "prepared",
        "restored",
      ]);
      await expect(
        prisma.reviewExecutionV2.count({
          where: {
            workspaceId: harness.scope.workspaceId,
            startIdentityHash: command.startIdentityHash,
          },
        }),
      ).resolves.toBe(1);
      await expect(
        prisma.reviewExecutionStreamV2.findFirstOrThrow({
          where: { workspaceId: harness.scope.workspaceId },
          select: { lastAllocatedGeneration: true },
        }),
      ).resolves.toEqual({ lastAllocatedGeneration: 1n });
    });

    it("finalizes the same content-addressed artifact for two executions and restores retries", async () => {
      const harness = await createHarness();
      const suffix = randomUUID();
      const first = await prepareAndAdmit(
        harness,
        `shared-artifact-first-${suffix}`,
      );
      const artifactId = `artifact-shared-${suffix}`;
      const artifactHash = hash(11);
      const projectionEnvelopeJson = '{"findings":[]}';
      const commandFor = (snapshot: typeof first.snapshot) =>
        ({
          scope: harness.scope,
          executionId: snapshot.execution.executionId,
          expectedStreamVersion: snapshot.stream.version,
          expectedExecutionVersion: snapshot.execution.version,
          artifactId,
          artifactHash,
          projectionEnvelopeVersion: 1,
          projectionEnvelopeJson,
          projectionHash: hash(12),
          byteCount: new TextEncoder().encode(projectionEnvelopeJson)
            .byteLength,
          findingCount: 0,
          lifecycleStateHash: hash(13),
          commandLedgerWatermark: 7n,
          projectionPolicyVersion: "projection-v1",
          publicationSafetyDecisionHash: hash(14),
          publicationNotAfter: new Date(Date.now() + 300_000),
          permitEpoch: 1n,
          allowPartial: true,
          limits: {
            profileId: limitsProfileId,
            maxWorkSlots: 16,
            maxAttemptBudget: 4,
            maxProjectionBytes: 1_000_000,
            maxFindingCount: 1_000,
            maxLeaseDurationMs: 120_000,
            maxResultReportDurationMs: 180_000,
          },
          now: new Date(),
          retainUntil: new Date(Date.now() + 86_400_000),
        }) as const;

      const firstCommand = commandFor(first.snapshot);
      const firstFinalized =
        await harness.executions.finalizeExecution(firstCommand);
      expect(firstFinalized.status).toBe(
        ReviewExecutionFinalizeStatus.Finalized,
      );
      await expect(
        harness.executions.finalizeExecution(firstCommand),
      ).resolves.toMatchObject({
        status: ReviewExecutionFinalizeStatus.Restored,
        artifact: { artifactId, executionId: firstCommand.executionId },
      });

      const secondPrepared = await harness.executions.prepareExecution(
        prepareCommand(
          harness,
          `shared-artifact-second-${suffix}`,
          [workSlot(`slot-shared-artifact-second-${suffix}`, 5)],
          firstFinalized.snapshot!.stream.version,
        ),
      );
      expect(secondPrepared.status).toBe(ReviewExecutionPrepareStatus.Prepared);
      const secondRevision = secondPrepared.snapshot!.execution.revision;
      const secondAdmitted = await harness.executions.confirmAdmission({
        scope: harness.scope,
        expectedStreamVersion: secondPrepared.snapshot!.stream.version,
        executionId: secondPrepared.snapshot!.execution.executionId,
        authorizationId: harness.authorizationId,
        mutationEpoch: 1n,
        requestedRevision: secondRevision,
        observedRevision: secondRevision,
        verdict: ReviewExecutionAdmissionVerdict.Current,
        checkedAt: new Date(),
      });
      expect(secondAdmitted.status).toBe(
        ReviewExecutionAdmissionStatus.Admitted,
      );

      const secondCommand = commandFor(secondAdmitted.snapshot!);
      await expect(
        harness.executions.finalizeExecution(secondCommand),
      ).resolves.toMatchObject({
        status: ReviewExecutionFinalizeStatus.Finalized,
        artifact: { artifactId, executionId: secondCommand.executionId },
      });
      await expect(
        prisma.finalizedReviewProjectionArtifactV2.count({
          where: { artifactId },
        }),
      ).resolves.toBe(2);
    });

    it("retries finalization after PostgreSQL rolls back written execution state and emits one artifact and outbox event", async () => {
      const harness = await createHarness();
      const running = await prepareAndAdmit(harness, "finalize-sql-abort");
      const now = await databaseClock();
      const command = finalizationCommand(harness, running.snapshot, {
        now,
        publicationNotAfter: new Date(now.getTime() + 60_000),
      });
      let captures = 0;
      const executions = new PrismaReviewExecutionStore(prisma, {
        async progressCapture(transaction, execution) {
          captures += 1;
          // This seam runs after persistExecutionUpdate. Both attempts must
          // write the same next version, proving the first write rolled back.
          expect(
            await transaction.reviewExecutionV2.findUniqueOrThrow({
              where: { executionId: command.executionId },
              select: { version: true, state: true },
            }),
          ).toEqual({
            version: command.expectedExecutionVersion + 1n,
            state: execution.state,
          });
          if (captures === 1) {
            await transaction.$executeRaw`
              DO $$ BEGIN
                RAISE EXCEPTION 'fixture finalization rollback'
                  USING ERRCODE = '40001';
              END $$
            `;
          }
        },
      });

      const finalized = await executions.finalizeExecution(command);
      expect(finalized.status).toBe(ReviewExecutionFinalizeStatus.Finalized);
      expect(captures).toBe(2);
      expect(finalized.snapshot?.execution.version).toBe(
        command.expectedExecutionVersion + 1n,
      );
      expect(finalized.snapshot?.stream.version).toBe(
        command.expectedStreamVersion + 1n,
      );
      expect(finalized.artifact?.artifactId).toBe(command.artifactId);
      expect(finalized.artifact?.publicationPermit.publicationNotAfter).toEqual(
        command.publicationNotAfter,
      );
      await expect(
        executions.finalizeExecution({
          ...command,
          now: new Date(now.getTime() + 120_000),
          publicationNotAfter: new Date(now.getTime() + 180_000),
        }),
      ).resolves.toMatchObject({
        status: ReviewExecutionFinalizeStatus.Restored,
        artifact: finalized.artifact,
      });
      expect(captures).toBe(2);
      expect(
        await prisma.finalizedReviewProjectionArtifactV2.count({
          where: { executionId: command.executionId },
        }),
      ).toBe(1);
      expect(
        await prisma.outboxEvent.count({
          where: {
            type: "review.execution.finalized",
            aggregateId: command.executionId,
          },
        }),
      ).toBe(1);
    });

    it("rechecks the original publication bound after a finalization SQL rollback", async () => {
      const harness = await createHarness();
      const running = await prepareAndAdmit(harness, "finalize-abort-expiry");
      const now = await databaseClock();
      const command = finalizationCommand(harness, running.snapshot, {
        now,
        publicationNotAfter: new Date(now.getTime() + 2_000),
      });
      let captures = 0;
      let attempts = 0;
      const observedDatabaseTimes: Date[] = [];
      // Control only the time read by finalization. Locks, writes and the SQL
      // rollback remain real; slow connection acquisition cannot skip attempt 1.
      const clockedPrisma = {
        $transaction: <T>(
          callback: (transaction: Prisma.TransactionClient) => Promise<T>,
          options?: { isolationLevel?: Prisma.TransactionIsolationLevel },
        ) =>
          prisma.$transaction((transaction) => {
            const observedAt =
              attempts++ === 0 ? now : command.publicationNotAfter;
            const queryRaw = transaction.$queryRaw.bind(transaction);
            return callback(
              new Proxy(transaction, {
                get(target, key, receiver) {
                  if (key !== "$queryRaw")
                    return Reflect.get(target, key, receiver);
                  return (
                    query: Prisma.Sql | TemplateStringsArray,
                    ...values: unknown[]
                  ) => {
                    if (
                      "sql" in query &&
                      query.sql ===
                        'SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS "epochMs"'
                    ) {
                      observedDatabaseTimes.push(observedAt);
                      return Promise.resolve([
                        { epochMs: BigInt(observedAt.getTime()) },
                      ]);
                    }
                    return queryRaw(query, ...values);
                  };
                },
              }),
            );
          }, options),
      } as unknown as PrismaClient;
      const executions = new PrismaReviewExecutionStore(clockedPrisma, {
        async progressCapture(transaction) {
          captures += 1;
          await transaction.$executeRaw`
            DO $$ BEGIN
              RAISE EXCEPTION 'fixture finalization rollback at expiry'
                USING ERRCODE = '40001';
            END $$
          `;
        },
      });

      await expect(executions.finalizeExecution(command)).resolves.toEqual({
        status: ReviewExecutionFinalizeStatus.PublicationWindowExpired,
      });
      expect(captures).toBe(1);
      expect(attempts).toBe(2);
      expect(observedDatabaseTimes).toEqual([now, command.publicationNotAfter]);
      expect(await executions.findExecution(command.executionId)).toEqual(
        running.snapshot,
      );
      expect(
        await prisma.finalizedReviewProjectionArtifactV2.count({
          where: { executionId: command.executionId },
        }),
      ).toBe(0);
      expect(
        await prisma.outboxEvent.count({
          where: {
            type: "review.execution.finalized",
            aggregateId: command.executionId,
          },
        }),
      ).toBe(0);
    });

    it("preserves the absolute publication deadline when finalization uses a lagging caller clock", async () => {
      const harness = await createHarness();
      const running = await prepareAndAdmit(harness, "finalize-fixed-window");
      const actualNow = await databaseClock();
      const publicationNotAfter = new Date(actualNow.getTime() + 20_000);
      const command = finalizationCommand(harness, running.snapshot, {
        now: new Date(actualNow.getTime() - 5_000),
        publicationNotAfter,
      });

      const result = await harness.executions.finalizeExecution(command);
      expect(result.status).toBe(ReviewExecutionFinalizeStatus.Finalized);
      expect(result.artifact?.createdAt.getTime()).toBeGreaterThanOrEqual(
        actualNow.getTime(),
      );
      expect(result.artifact?.publicationPermit.publicationNotAfter).toEqual(
        publicationNotAfter,
      );
      expect(
        (await harness.executions.findExecution(command.executionId))?.artifact
          ?.publicationPermit.publicationNotAfter,
      ).toEqual(publicationNotAfter);
    });

    it("does not persist finalization once the absolute publication window has closed at database time", async () => {
      const harness = await createHarness();
      const running = await prepareAndAdmit(harness, "finalize-closed-window");
      const actualNow = await databaseClock();
      const command = finalizationCommand(harness, running.snapshot, {
        now: new Date(actualNow.getTime() - 5_000),
        publicationNotAfter: new Date(actualNow.getTime() - 1),
      });
      const outboxBefore = await prisma.outboxEvent.count({
        where: { workspaceId: harness.scope.workspaceId },
      });

      await expect(
        harness.executions.finalizeExecution(command),
      ).resolves.toEqual({
        status: ReviewExecutionFinalizeStatus.PublicationWindowExpired,
      });
      expect(
        await harness.executions.findExecution(command.executionId),
      ).toEqual(running.snapshot);
      expect(
        await prisma.finalizedReviewProjectionArtifactV2.count({
          where: { executionId: command.executionId },
        }),
      ).toBe(0);
      expect(
        await prisma.outboxEvent.count({
          where: { workspaceId: harness.scope.workspaceId },
        }),
      ).toBe(outboxBefore);
    });

    it("restores the immutable finalized artifact after authorization expiry", async () => {
      const harness = await createHarness();
      const running = await prepareAndAdmit(harness, "finalize-issued-grace");
      const now = await databaseClock();
      const command = finalizationCommand(harness, running.snapshot, {
        now,
        publicationNotAfter: new Date(now.getTime() + 60_000),
      });
      const finalized = await harness.executions.finalizeExecution(command);
      expect(finalized.status).toBe(ReviewExecutionFinalizeStatus.Finalized);
      const artifact = finalized.artifact!;
      const persisted = await harness.executions.findExecution(
        command.executionId,
      );
      const retryAt = await databaseClock();
      await prisma.reviewRunAuthorization.update({
        where: { authorizationId: harness.authorizationId },
        data: { expiresAt: new Date(retryAt.getTime() - 1) },
        select: { authorizationId: true },
      });

      const restored = await harness.executions.finalizeExecution({
        ...command,
        now: retryAt,
      });
      expect(restored.status).toBe(ReviewExecutionFinalizeStatus.Restored);
      expect(restored.artifact).toMatchObject(artifact);
      expect(
        await harness.executions.findExecution(command.executionId),
      ).toEqual(persisted);
    });

    it("serializes concurrent requested intents into one pending successor", async () => {
      const harness = await createHarness();
      const intentStore =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const now = new Date();
      const candidate = (identity: string, index: number) => ({
        ...harness.scope,
        requestId: `request-concurrent-${identity}-${randomUUID()}`,
        revision: {
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hash(1),
        },
        triggerKind: ReviewRequestedTriggerKind.PullRequestSynchronized,
        deliveryIdentityHash: hash(index),
        canonicalRequestHash: hash(index + 1),
        notBefore: now,
        createdAt: now,
        retainUntil: new Date(now.getTime() + 86_400_000),
      });
      const first = candidate("first", 7);
      const second = candidate("second", 10);

      const results = await settleConcurrent([
        intentStore.registerIntent({ candidate: first }),
        intentStore.registerIntent({ candidate: second }),
      ]);
      expect(results.every((result) => result.status === "registered")).toBe(
        true,
      );
      const records = await prisma.reviewRequestedIntent.findMany({
        where: { workspaceId: harness.scope.workspaceId },
        orderBy: { requestId: "asc" },
      });
      expect(records).toHaveLength(2);
      expect(
        records.filter((record) => record.state === "pending_dispatch"),
      ).toHaveLength(1);
      const superseded = records.find(
        (record) => record.state === "superseded",
      );
      expect(superseded?.supersededByRequestId).toBe(
        records.find((record) => record.state === "pending_dispatch")
          ?.requestId,
      );
    });

    it("does not let one workspace's busy PR scopes hide another workspace", async () => {
      const busyHarness = await createHarness();
      const freeHarness = await createHarness();
      const store =
        busyHarness.requestedIntents as PrismaReviewRequestedIntentStore;
      const now = new Date();
      const candidate = (
        scope: ReviewExecutionScope,
        identity: string,
        offset: number,
      ) => ({
        ...scope,
        requestId: `hol-${identity}-${randomUUID()}`,
        revision: {
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hash(1),
        },
        triggerKind: ReviewRequestedTriggerKind.ManualCommand,
        deliveryIdentityHash: hashFromText(randomUUID()),
        canonicalRequestHash: hashFromText(randomUUID()),
        notBefore: new Date(now.getTime() + offset),
        createdAt: new Date(now.getTime() + offset),
        retainUntil: new Date(now.getTime() + 86_400_000),
      });
      const waitingIds: string[] = [];
      for (let index = 0; index < 10; index++) {
        const scope = { ...busyHarness.scope, pullRequestNumber: 100 + index };
        const active = candidate(scope, `active-${index}`, -2000);
        await store.registerIntent({ candidate: active });
        const claimed = await store.claimIntent({
          requestId: active.requestId,
          claimId: `hol-active-${index}`,
          ownerIdHash: hashFromText(`owner-${index}`),
          now,
          claimUntil: new Date(now.getTime() + 60_000),
        });
        expect(claimed.status).toBe(ReviewRequestedClaimStatus.Claimed);
        const waiting = candidate(scope, `waiting-${index}`, -1000);
        expect(
          (await store.registerIntent({ candidate: waiting })).status,
        ).toBe(ReviewRequestedRegisterStatus.Registered);
        waitingIds.push(waiting.requestId);
      }
      const free = candidate(freeHarness.scope, "free-workspace", -100);
      await store.registerIntent({ candidate: free });
      const due = await store.listDue({ now: new Date(), limit: 10 });
      expect(due.map((intent) => intent.requestId)).toEqual([free.requestId]);
      expect(due[0]?.workspaceId).toBe(freeHarness.scope.workspaceId);
      const submitted: string[] = [];
      const unused = async (): Promise<never> => {
        throw new Error("unexpected_recovery_call");
      };
      const dispatcher = new DispatchDueReviewRequestedIntents(
        store,
        store,
        {
          async prepare({ intent }) {
            return {
              async submit() {
                submitted.push(intent.requestId);
                return {
                  status: ReviewRequestedDispatchSubmissionStatus.Accepted,
                  sourceRunId: "hol-free-run",
                  sourceRunAttempt: "1",
                };
              },
            };
          },
          findByRequestIdentity: unused,
          inspectRunnerWait: unused,
          inspectKnownRun: unused,
          cancelKnownRun: unused,
        },
        { now: () => new Date() },
        { nextClaimId: () => randomUUID(), nextRequestId: () => randomUUID() },
        { digestUtf8: async (value) => hashFromText(value) },
      );
      expect(
        await dispatcher.execute({
          ownerIdHash: hashFromText("hol-worker"),
          limit: 10,
        }),
      ).toMatchObject({
        scanned: 1,
        claimed: 1,
        dispatched: 1,
        busy: 0,
        failed: 0,
      });
      expect(submitted).toEqual([free.requestId]);
      expect((await store.findByRequestId(free.requestId))?.state).toBe(
        ReviewRequestedIntentState.AwaitingAuthorization,
      );
      expect(
        await prisma.reviewRequestedIntent.count({
          where: { requestId: { in: waitingIds }, state: "pending_dispatch" },
        }),
      ).toBe(10);
    });

    it("rechecks the scope when a blocker appears after listing", async () => {
      const harness = await createHarness();
      const store =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const now = new Date();
      const candidate = (identity: string) => ({
        ...harness.scope,
        requestId: `hol-race-${identity}-${randomUUID()}`,
        revision: {
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hash(1),
        },
        triggerKind: ReviewRequestedTriggerKind.ManualCommand,
        deliveryIdentityHash: hashFromText(randomUUID()),
        canonicalRequestHash: hashFromText(randomUUID()),
        notBefore: now,
        createdAt: now,
        retainUntil: new Date(now.getTime() + 86_400_000),
      });
      const first = candidate("first");
      await store.registerIntent({ candidate: first });
      const claimCommand = (requestId: string, name: string) => ({
        requestId,
        claimId: name,
        ownerIdHash: hashFromText(name),
        now: new Date(),
        claimUntil: new Date(Date.now() + 60_000),
      });
      expect(
        (
          await store.claimIntent(
            claimCommand(first.requestId, "first-original"),
          )
        ).status,
      ).toBe(ReviewRequestedClaimStatus.Claimed);
      const pending = candidate("pending");
      await store.registerIntent({ candidate: pending });
      // Simulate the original lease expiry in this disposable fixture. The next
      // worker obtains a stale listing before a competing worker reclaims it.
      await prisma.reviewRequestedIntent.update({
        where: { requestId: first.requestId },
        data: {
          claimedAt: new Date(Date.now() - 2000),
          claimUntil: new Date(Date.now() - 1000),
        },
      });
      expect(
        (await store.listDue({ now: new Date(), limit: 10 })).map(
          (intent) => intent.requestId,
        ),
      ).toContain(pending.requestId);
      expect(
        (
          await store.claimIntent(
            claimCommand(first.requestId, "first-reclaimed"),
          )
        ).status,
      ).toBe(ReviewRequestedClaimStatus.Claimed);
      expect(
        (
          await store.claimIntent(
            claimCommand(pending.requestId, "stale-worker"),
          )
        ).status,
      ).toBe(ReviewRequestedClaimStatus.Busy);
      expect((await store.findByRequestId(pending.requestId))?.state).toBe(
        ReviewRequestedIntentState.PendingDispatch,
      );
      expect(
        (await store.listDue({ now: new Date(), limit: 10 })).map(
          (intent) => intent.requestId,
        ),
      ).not.toContain(pending.requestId);
    });

    it.each([
      "supersede-unresolved",
      "supersede-known",
      "close-known",
    ] as const)(
      "persists submitted dispatch cleanup with its transition and retains unresolved evidence (%s)",
      async (mode) => {
        const harness = await createHarness();
        const store =
          harness.requestedIntents as PrismaReviewRequestedIntentStore;
        const now = new Date();
        const candidate = {
          ...harness.scope,
          requestId: `cleanup-${randomUUID()}`,
          revision: {
            baseSha: "a".repeat(40),
            mergeBaseSha: "b".repeat(40),
            headSha: "c".repeat(40),
            reviewRevisionHash: hash(1),
          },
          triggerKind: ReviewRequestedTriggerKind.PullRequestSynchronized,
          deliveryIdentityHash: hashFromText(randomUUID()),
          canonicalRequestHash: hashFromText(randomUUID()),
          notBefore: now,
          createdAt: now,
          retainUntil: new Date(now.getTime() + 86400000),
        };
        await store.registerIntent({ candidate });
        const claimed = await store.claimIntent({
          requestId: candidate.requestId,
          claimId: randomUUID(),
          ownerIdHash: hashFromText(randomUUID()),
          now,
          claimUntil: new Date(now.getTime() + 30000),
        });
        const claim = claimed.intent!.claim!;
        const deadline = new Date(now.getTime() + 120000);
        const submission = {
          requestId: candidate.requestId,
          claimId: claim.claimId,
          ownerIdHash: claim.ownerIdHash,
          fencingToken: claim.fencingToken,
          now,
          nextResolutionAt: new Date(now.getTime() + 1000),
          resolutionDeadlineAt: deadline,
        };
        await store.beginSubmission(submission);
        if (mode !== "supersede-unresolved")
          await store.recordDispatch({
            ...submission,
            sourceRunId: "701",
            sourceRunAttempt: "1",
          });
        const persistedDeadline = (await store.findByRequestId(
          candidate.requestId,
        ))!.resolutionDeadlineAt;
        if (mode === "close-known") {
          await store.cancelPreAdmission({ ...harness.scope, now });
          await store.cancelPreAdmission({ ...harness.scope, now });
        } else {
          const next = {
            ...candidate,
            requestId: `cleanup-new-${randomUUID()}`,
            deliveryIdentityHash: hashFromText(randomUUID()),
            canonicalRequestHash: hashFromText(randomUUID()),
            revision: {
              ...candidate.revision,
              headSha: "d".repeat(40),
              reviewRevisionHash: hash(2),
            },
          };
          await store.registerIntent({ candidate: next });
          await store.registerIntent({ candidate: next });
        }
        await expect(
          store.findByRequestId(candidate.requestId),
        ).resolves.toMatchObject({
          state: ReviewRequestedIntentState.Superseded,
          nextResolutionAt: null,
          resolutionDeadlineAt: persistedDeadline,
        });
        const events = await prisma.outboxEvent.findMany({
          where: {
            aggregateId: candidate.requestId,
            type: "review.requested_dispatch_cleanup",
          },
        });
        expect(events).toHaveLength(1);
        expect(events[0]!.payload).toMatchObject({
          requestId: candidate.requestId,
          sourceRunId: mode === "supersede-unresolved" ? null : "701",
        });
        if (mode === "supersede-unresolved") {
          const unknown = (await store.findByRequestId(candidate.requestId))!;
          const originalPayload = structuredClone(events[0]!.payload);
          const bindings = await Promise.all(
            ["701", "702"].map((sourceRunId) =>
              store.bindCleanupRunTarget({
                requestId: unknown.requestId,
                expectedVersion: unknown.version,
                sourceRunId,
                sourceRunAttempt: "1",
              }),
            ),
          );
          const applied = bindings.filter(
            (binding) =>
              binding.status === ReviewRequestedTransitionStatus.Applied,
          );
          expect(applied).toHaveLength(1);
          const bound = applied[0]!.intent!;
          expect(
            bindings.filter(
              (binding) =>
                binding.status === ReviewRequestedTransitionStatus.Conflict ||
                binding.status === ReviewRequestedTransitionStatus.StaleClaim,
            ),
          ).toHaveLength(1);
          expect(
            await store.bindCleanupRunTarget({
              requestId: unknown.requestId,
              expectedVersion: unknown.version,
              sourceRunId: bound.sourceRunId!,
              sourceRunAttempt: "1",
            }),
          ).toMatchObject({
            status: ReviewRequestedTransitionStatus.Restored,
            intent: { version: bound.version, sourceRunId: bound.sourceRunId },
          });
          expect(
            await store.bindCleanupRunTarget({
              requestId: unknown.requestId,
              expectedVersion: bound.version,
              sourceRunId: bound.sourceRunId === "701" ? "702" : "701",
              sourceRunAttempt: "1",
            }),
          ).toMatchObject({ status: ReviewRequestedTransitionStatus.Conflict });
          expect(
            (
              await prisma.outboxEvent.findUniqueOrThrow({
                where: { id: events[0]!.id },
              })
            ).payload,
          ).toEqual(originalPayload);
          expect(
            await prisma.outboxEvent.count({
              where: {
                aggregateId: unknown.requestId,
                type: "review.requested_dispatch_cleanup",
              },
            }),
          ).toBe(1);
        }
        await prisma.reviewRequestedIntent.update({
          where: { requestId: candidate.requestId },
          data: { retainUntil: new Date(now.getTime() - 1000) },
        });
        await prisma.outboxEvent.update({
          where: { id: events[0]!.id },
          data: { status: "dead_letter" },
        });
        await store.pruneRetainedIntents({ limit: 1000 });
        await expect(
          store.findByRequestId(candidate.requestId),
        ).resolves.not.toBeNull();
        await prisma.outboxEvent.update({
          where: { id: events[0]!.id },
          data: { status: "processed" },
        });
        await store.pruneRetainedIntents({ limit: 1000 });
        await expect(
          store.findByRequestId(candidate.requestId),
        ).resolves.toBeNull();
      },
    );

    it("durably retries authorization-timeout cleanup when immediate cancellation fails", async () => {
      const harness = await createHarness();
      const store =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const now = new Date();
      const requestId = `timeout-cleanup-${randomUUID()}`;
      await store.registerIntent({
        candidate: {
          ...harness.scope,
          requestId,
          revision: {
            baseSha: "a".repeat(40),
            mergeBaseSha: "b".repeat(40),
            headSha: "c".repeat(40),
            reviewRevisionHash: hash(1),
          },
          triggerKind: ReviewRequestedTriggerKind.PullRequestSynchronized,
          deliveryIdentityHash: hashFromText(randomUUID()),
          canonicalRequestHash: hashFromText(randomUUID()),
          notBefore: now,
          createdAt: now,
          retainUntil: new Date(now.getTime() + 86400000),
        },
      });
      const claimed = await store.claimIntent({
        requestId,
        claimId: randomUUID(),
        ownerIdHash: hashFromText(randomUUID()),
        now,
        claimUntil: new Date(now.getTime() + 30000),
      });
      const claim = claimed.intent!.claim!;
      const submission = {
        requestId,
        claimId: claim.claimId,
        ownerIdHash: claim.ownerIdHash,
        fencingToken: claim.fencingToken,
        now,
        nextResolutionAt: new Date(now.getTime() + 10),
        resolutionDeadlineAt: new Date(now.getTime() + 30),
      };
      await store.beginSubmission(submission);
      await store.recordDispatch({
        ...submission,
        sourceRunId: "701",
        sourceRunAttempt: "1",
      });
      // Real database deadlines: caller-supplied future time must not create the regression.
      await new Promise((resolve) => setTimeout(resolve, 60));
      let cancels = 0;
      const recovery = new RecoverReviewRequestedDispatches(
        store,
        store,
        {
          async prepare() {
            throw new Error("unexpected_dispatch");
          },
          async findByRequestIdentity() {
            throw new Error("unexpected_lookup");
          },
          async inspectKnownRun() {
            return { status: ReviewRequestedDispatchRunStatus.Pending };
          },
          async inspectRunnerWait() {
            // GitHub already gave the run a runner: no queued wait (plan 88).
            return {
              waitingForRunner: false,
              neverStarted: false,
              revisionCurrent: true,
            };
          },
          async cancelKnownRun() {
            cancels++;
            throw new Error("injected_pre_http_transport_failure");
          },
        },
        { now: () => new Date() },
        {
          ids: {
            nextRequestId: () => {
              throw new Error("unexpected_successor");
            },
          },
          digest: { digestUtf8: async (value) => hashFromText(value) },
        },
      );
      expect(await recovery.execute({ limit: 10 })).toMatchObject({
        recovered: 1,
        failed: 0,
      });
      expect(cancels).toBe(1);
      await expect(store.findByRequestId(requestId)).resolves.toMatchObject({
        state: ReviewRequestedIntentState.Terminal,
        terminalReason:
          ReviewRequestedIntentTerminalReason.AuthorizationDeadlineExceeded,
        sourceRunId: "701",
        authorizationId: null,
        executionId: null,
      });
      const events = await prisma.outboxEvent.findMany({
        where: {
          aggregateId: requestId,
          type: "review.requested_dispatch_cleanup",
        },
      });
      expect(events).toHaveLength(1);
      expect(events[0]!.status).toBe("pending");
      expect(events[0]!.payload).toMatchObject({
        requestId,
        sourceRunId: "701",
        sourceRunAttempt: "1",
      });
      expect(await recovery.execute({ limit: 10 })).toMatchObject({
        scanned: 0,
      });
      expect(
        await prisma.outboxEvent.count({
          where: {
            aggregateId: requestId,
            type: "review.requested_dispatch_cleanup",
          },
        }),
      ).toBe(1);
    });

    it("extends a queued run under the database clock and queues each start notice once", async () => {
      const harness = await createHarness();
      const store =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const windowMs = 3000;
      const requestId = `queued-wait-${randomUUID()}`;
      await dispatchQueuedRequest(store, harness.scope, requestId, windowMs);
      const notices = () =>
        prisma.outboxEvent.findMany({
          where: {
            aggregateId: requestId,
            type: "review.requested_start_notice",
          },
          orderBy: { createdAt: "asc" },
        });
      for (let extension = 0; extension < 2; extension += 1) {
        const current = await store.findByRequestId(requestId);
        const extended = await store.extendQueuedRunWait({
          requestId,
          expectedVersion: current!.version,
          now: new Date(),
          windowMs,
          nextResolutionAt: new Date(Date.now() + 10),
        });
        expect(extended).toMatchObject({
          status: ReviewRequestedTransitionStatus.Applied,
          intent: {
            state: ReviewRequestedIntentState.AwaitingAuthorization,
            resolutionDeadlineAt: new Date(
              current!.resolutionDeadlineAt!.getTime() + windowMs,
            ),
          },
        });
      }
      expect((await notices()).map((event) => event.payload)).toEqual([
        { requestId, notice: "waiting_for_runner" },
      ]);

      // Another replica that read the request before the last extension gets
      // no window.
      const extendedTwice = await store.findByRequestId(requestId);
      await expect(
        store.extendQueuedRunWait({
          requestId,
          expectedVersion: extendedTwice!.version - 1n,
          now: new Date(),
          windowMs,
          nextResolutionAt: new Date(Date.now() + 10),
        }),
      ).resolves.toMatchObject({
        status: ReviewRequestedTransitionStatus.Conflict,
      });
      // An event of the same revision joins the waiting run and is not a newer
      // review request.
      expect(await store.hasNewerRequestInScope(extendedTwice!)).toBe(false);
      const joinedAt = new Date();
      await expect(
        store.registerIntent({
          candidate: {
            ...harness.scope,
            requestId: `${requestId}-joined`,
            revision: extendedTwice!.revision,
            triggerKind: ReviewRequestedTriggerKind.LifecycleChanged,
            deliveryIdentityHash: hashFromText(randomUUID()),
            canonicalRequestHash: hashFromText(randomUUID()),
            notBefore: joinedAt,
            createdAt: joinedAt,
            retainUntil: new Date(joinedAt.getTime() + 86400000),
          },
        }),
      ).resolves.toMatchObject({
        intent: {
          state: ReviewRequestedIntentState.Superseded,
          supersededByRequestId: requestId,
        },
      });
      expect(await store.hasNewerRequestInScope(extendedTwice!)).toBe(false);

      // A passed deadline is never reopened, even when the worker clock lags
      // behind the database: the request stops as before and owes the pull
      // request one "not started" status.
      const deadline = extendedTwice!.resolutionDeadlineAt!;
      while ((await databaseClock()) <= deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const laggingWorkerClock = new Date(deadline.getTime() - 60_000);
      await expect(
        store.extendQueuedRunWait({
          requestId,
          expectedVersion: extendedTwice!.version,
          now: laggingWorkerClock,
          windowMs,
          nextResolutionAt: new Date(laggingWorkerClock.getTime() + 10),
        }),
      ).resolves.toMatchObject({
        status: ReviewRequestedTransitionStatus.Conflict,
      });
      await expect(
        store.recoverDispatch({
          requestId,
          expectedVersion: extendedTwice!.version,
          sourceRunId: "702",
          sourceRunAttempt: "1",
          now: new Date(),
          terminalReason:
            ReviewRequestedIntentTerminalReason.AuthorizationDeadlineExceeded,
          successorCandidate: null,
        }),
      ).resolves.toMatchObject({
        status: ReviewRequestedTransitionStatus.Applied,
      });
      expect((await notices()).map((event) => event.payload)).toEqual([
        { requestId, notice: "waiting_for_runner" },
        { requestId, notice: "not_started" },
      ]);
    });

    it("does not extend a queued run while a manual request of the pull request waits", async () => {
      const harness = await createHarness();
      const store =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const requestId = `queued-wait-manual-${randomUUID()}`;
      const queued = await dispatchQueuedRequest(
        store,
        harness.scope,
        requestId,
        60_000,
      );
      const manualAt = new Date();
      await store.registerIntent({
        candidate: {
          ...harness.scope,
          requestId: `${requestId}-manual`,
          revision: queued.revision,
          triggerKind: ReviewRequestedTriggerKind.ManualCommand,
          deliveryIdentityHash: hashFromText(randomUUID()),
          canonicalRequestHash: hashFromText(randomUUID()),
          notBefore: manualAt,
          createdAt: manualAt,
          retainUntil: new Date(manualAt.getTime() + 86400000),
        },
      });
      expect(await store.hasNewerRequestInScope(queued)).toBe(true);
      await expect(
        store.extendQueuedRunWait({
          requestId,
          expectedVersion: queued.version,
          now: new Date(),
          windowMs: 60_000,
          nextResolutionAt: new Date(Date.now() + 10),
        }),
      ).resolves.toMatchObject({
        status: ReviewRequestedTransitionStatus.Conflict,
      });
      expect((await store.findByRequestId(requestId))?.version).toBe(
        queued.version,
      );
    });

    it("retries registration when admission wins the supersede compare-and-set", async () => {
      const harness = await createHarness();
      const intentStore =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const now = new Date();
      const oldRequestId = `request-admission-race-old-${randomUUID()}`;
      const oldCandidate = {
        ...harness.scope,
        requestId: oldRequestId,
        revision: {
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hashFromText(randomUUID()),
        },
        triggerKind: ReviewRequestedTriggerKind.PullRequestSynchronized,
        deliveryIdentityHash: hashFromText(randomUUID()),
        canonicalRequestHash: hashFromText(randomUUID()),
        notBefore: now,
        createdAt: now,
        retainUntil: new Date(now.getTime() + 86_400_000),
      } as const;
      await intentStore.registerIntent({ candidate: oldCandidate });
      const claimed = await intentStore.claimIntent({
        requestId: oldRequestId,
        claimId: `claim-${oldRequestId}`,
        ownerIdHash: `owner-${oldRequestId}`,
        now,
        claimUntil: new Date(now.getTime() + 30_000),
      });
      expect(claimed.status).toBe(ReviewRequestedClaimStatus.Claimed);
      if (!("intent" in claimed) || !claimed.intent?.claim)
        throw new Error("fixture_claim_missing");
      const claim = claimed.intent.claim;
      await expect(
        intentStore.beginSubmission({
          requestId: oldRequestId,
          claimId: claim.claimId,
          ownerIdHash: claim.ownerIdHash,
          fencingToken: claim.fencingToken,
          now,
          nextResolutionAt: new Date(now.getTime() + 1_000),
          resolutionDeadlineAt: new Date(now.getTime() + 120_000),
        }),
      ).resolves.toMatchObject({
        status: ReviewRequestedTransitionStatus.Applied,
      });
      const dispatched = await intentStore.recordDispatch({
        requestId: oldRequestId,
        claimId: claim.claimId,
        ownerIdHash: claim.ownerIdHash,
        fencingToken: claim.fencingToken,
        sourceRunId: `run-${oldRequestId}`,
        sourceRunAttempt: "1",
        now,
        nextResolutionAt: new Date(now.getTime() + 1_000),
        resolutionDeadlineAt: new Date(now.getTime() + 120_000),
      });
      expect(dispatched.status).toBe(ReviewRequestedTransitionStatus.Applied);

      let registrationReachedCompareAndSet!: () => void;
      const registrationAtCompareAndSet = new Promise<void>((resolve) => {
        registrationReachedCompareAndSet = resolve;
      });
      let allowRegistrationToContinue!: () => void;
      const registrationMayContinue = new Promise<void>((resolve) => {
        allowRegistrationToContinue = resolve;
      });
      let hookInvocations = 0;
      const racingStore = new PrismaReviewRequestedIntentStore(prisma, {
        beforeSupersedeCompareAndSet: async () => {
          hookInvocations += 1;
          if (hookInvocations === 1) {
            registrationReachedCompareAndSet();
            await registrationMayContinue;
          }
        },
      });
      const newRequestId = `request-admission-race-new-${randomUUID()}`;
      const newCandidate = {
        ...oldCandidate,
        requestId: newRequestId,
        revision: {
          ...oldCandidate.revision,
          headSha: "d".repeat(40),
          reviewRevisionHash: hashFromText(randomUUID()),
        },
        deliveryIdentityHash: hashFromText(randomUUID()),
        canonicalRequestHash: hashFromText(randomUUID()),
      } as const;
      const registration = racingStore.registerIntent({
        candidate: newCandidate,
      });
      const registrationProgress = await waitForRegistrationCompareAndSet(
        registrationAtCompareAndSet,
        registration,
      );
      expect(registrationProgress).toEqual({ status: "compare_and_set" });
      if (!("intent" in dispatched) || !dispatched.intent)
        throw new Error("fixture_dispatch_missing");
      const admission = await intentStore.recordAdmissionDecision({
        requestId: oldRequestId,
        expectedVersion: dispatched.intent.version,
        changedLines: 100,
        maxChangedLines: 250_000,
        policySnapshotId: "hosted-review-size-v1:admission-race",
        decisionHash: hashFromText(`admission-${oldRequestId}`),
        verdict: ReviewRequestAdmissionState.Admitted,
        now,
      });
      expect(admission.status).toBe(ReviewRequestedTransitionStatus.Applied);
      allowRegistrationToContinue();

      await expect(registration).resolves.toMatchObject({
        status: ReviewRequestedRegisterStatus.Registered,
        intent: {
          requestId: newRequestId,
          state: ReviewRequestedIntentState.PendingDispatch,
        },
      });
      await expect(
        intentStore.findByRequestId(oldRequestId),
      ).resolves.toMatchObject({
        state: ReviewRequestedIntentState.AwaitingAuthorization,
        admission: { state: ReviewRequestAdmissionState.Admitted },
        supersededByRequestId: null,
      });
      await expect(
        prisma.outboxEvent.count({
          where: {
            aggregateId: oldRequestId,
            type: "review.requested_dispatch_cleanup",
          },
        }),
      ).resolves.toBe(0);
      expect(hookInvocations).toBe(1);
    });

    it("bounds registration retries under repeated supersede conflicts", async () => {
      const harness = await createHarness();
      const intentStore =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const now = new Date();
      const oldRequestId = `request-retry-bound-old-${randomUUID()}`;
      const oldCandidate = {
        ...harness.scope,
        requestId: oldRequestId,
        revision: {
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hashFromText(randomUUID()),
        },
        triggerKind: ReviewRequestedTriggerKind.PullRequestSynchronized,
        deliveryIdentityHash: hashFromText(randomUUID()),
        canonicalRequestHash: hashFromText(randomUUID()),
        notBefore: now,
        createdAt: now,
        retainUntil: new Date(now.getTime() + 86_400_000),
      } as const;
      await intentStore.registerIntent({ candidate: oldCandidate });

      let hookInvocations = 0;
      const racingStore = new PrismaReviewRequestedIntentStore(prisma, {
        beforeSupersedeCompareAndSet: async () => {
          hookInvocations += 1;
          await prisma.reviewRequestedIntent.update({
            where: { requestId: oldRequestId },
            data: { version: { increment: 1n } },
          });
        },
      });
      const newRequestId = `request-retry-bound-new-${randomUUID()}`;
      await expect(
        racingStore.registerIntent({
          candidate: {
            ...oldCandidate,
            requestId: newRequestId,
            revision: {
              ...oldCandidate.revision,
              headSha: "d".repeat(40),
              reviewRevisionHash: hashFromText(randomUUID()),
            },
            createdAt: new Date(now.getTime() + 1),
            notBefore: new Date(now.getTime() + 1),
            deliveryIdentityHash: hashFromText(randomUUID()),
            canonicalRequestHash: hashFromText(randomUUID()),
          },
        }),
      ).rejects.toThrow();
      expect(hookInvocations).toBe(3);
      await expect(
        intentStore.findByRequestId(newRequestId),
      ).resolves.toBeNull();
      await expect(
        intentStore.findByRequestId(oldRequestId),
      ).resolves.toMatchObject({
        state: ReviewRequestedIntentState.PendingDispatch,
        supersededByRequestId: null,
      });
    });

    it("fails closed instead of truncating an oversized aggregate", async () => {
      const harness = await createHarness();
      const store = harness.executions as PrismaReviewExecutionStore;
      const now = new Date();
      const executionId = `execution-oversized-${randomUUID()}`;
      await prisma.reviewExecutionV2.create({
        data: {
          executionId,
          ...harness.scope,
          generation: 1n,
          version: 1n,
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hash(1),
          compatibilityKey: "compatibility-v1",
          planHash: hash(2),
          startIdentityHash: hash(3),
          canonicalStartHash: hash(4),
          state: "failed",
          authorizationId: harness.authorizationId,
          producerReleaseId: harness.producerReleaseId,
          mutationEpoch: 1n,
          admissionSafetyDecisionHash: hash(5),
          protocolLimitsProfileId: limitsProfileId,
          sourceRunId: "run-oversized",
          sourceRunAttempt: "1",
          createdAt: now,
          updatedAt: now,
          admissionDeadlineAt: new Date(now.getTime() + 60_000),
          executionDeadlineAt: new Date(now.getTime() + 600_000),
          retainUntil: new Date(now.getTime() + 86_400_000),
        },
      });
      await prisma.reviewExecutionWorkSlotV2.createMany({
        data: Array.from({ length: 257 }, (_, planOrdinal) => ({
          executionId,
          workSlotId: `slot-oversized-${planOrdinal}`,
          planOrdinal,
          taskKind: "finding_discovery" as const,
          providerKind: "codex" as const,
          providerVoteIdentityHash: hash(6),
          shardKey: `shard-oversized-${planOrdinal}`,
          required: true,
          attemptBudget: 1,
          retryPolicyVersion: "retry-v1",
          state: "cancelled" as const,
          nextAttemptOrdinal: 1,
        })),
      });

      await expect(store.findExecution(executionId)).rejects.toThrow(
        "review_execution_unbounded_work_slots",
      );
    });

    it("retains an execution graph until its investigation is pruned and then prunes idempotently", async () => {
      const harness = await createHarness();
      const store = harness.executions as PrismaReviewExecutionStore;
      const now = new Date();
      const executionId = `execution-prune-${randomUUID()}`;
      const protectedExecutionId = `execution-prune-protected-${randomUUID()}`;
      const protectedWorkSlotId = `slot-prune-protected-${randomUUID()}`;
      const leaseId = `lease-prune-${randomUUID()}`;
      const investigationId = `investigation-prune-${randomUUID()}`;
      await prisma.reviewExecutionStreamV2.create({
        data: {
          ...harness.scope,
          version: 2n,
          lastAllocatedGeneration: 2n,
          updatedAt: now,
        },
      });
      await prisma.reviewExecutionV2.create({
        data: {
          executionId,
          ...harness.scope,
          generation: 1n,
          version: 2n,
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hash(1),
          compatibilityKey: "compatibility-v1",
          planHash: hash(2),
          startIdentityHash: hash(3),
          canonicalStartHash: hash(4),
          state: "superseded",
          authorizationId: harness.authorizationId,
          producerReleaseId: harness.producerReleaseId,
          mutationEpoch: 1n,
          admissionSafetyDecisionHash: hash(5),
          protocolLimitsProfileId: limitsProfileId,
          sourceRunId: "run-prune",
          sourceRunAttempt: "1",
          createdAt: new Date(now.getTime() - 120_000),
          updatedAt: new Date(now.getTime() - 90_000),
          admissionDeadlineAt: new Date(now.getTime() - 110_000),
          admissionCheckedAt: new Date(now.getTime() - 100_000),
          executionDeadlineAt: new Date(now.getTime() - 80_000),
          retainUntil: new Date(now.getTime() - 60_000),
        },
      });
      await prisma.reviewExecutionV2.create({
        data: {
          executionId: protectedExecutionId,
          ...harness.scope,
          generation: 2n,
          version: 2n,
          baseSha: "d".repeat(40),
          mergeBaseSha: "e".repeat(40),
          headSha: "f".repeat(40),
          reviewRevisionHash: hashFromText(
            `protected-revision-${protectedExecutionId}`,
          ),
          compatibilityKey: "compatibility-v1",
          planHash: hashFromText(`protected-plan-${protectedExecutionId}`),
          startIdentityHash: hashFromText(
            `protected-start-${protectedExecutionId}`,
          ),
          canonicalStartHash: hashFromText(
            `protected-canonical-${protectedExecutionId}`,
          ),
          state: "superseded",
          authorizationId: harness.authorizationId,
          producerReleaseId: harness.producerReleaseId,
          mutationEpoch: 1n,
          admissionSafetyDecisionHash: hashFromText(
            `protected-safety-${protectedExecutionId}`,
          ),
          protocolLimitsProfileId: limitsProfileId,
          sourceRunId: "run-prune-protected",
          sourceRunAttempt: "1",
          createdAt: new Date(now.getTime() - 120_000),
          updatedAt: new Date(now.getTime() - 90_000),
          admissionDeadlineAt: new Date(now.getTime() - 110_000),
          admissionCheckedAt: new Date(now.getTime() - 100_000),
          executionDeadlineAt: new Date(now.getTime() - 80_000),
          retainUntil: new Date(now.getTime() - 60_000),
        },
      });
      await prisma.reviewExecutionWorkSlotV2.create({
        data: {
          executionId,
          workSlotId: "slot-prune",
          planOrdinal: 0,
          taskKind: "finding_discovery",
          providerKind: "codex",
          providerVoteIdentityHash: hash(6),
          shardKey: "shard-prune",
          required: true,
          attemptBudget: 1,
          retryPolicyVersion: "retry-v1",
          state: "cancelled",
          nextAttemptOrdinal: 2,
        },
      });
      await prisma.reviewExecutionWorkSlotV2.create({
        data: {
          executionId: protectedExecutionId,
          workSlotId: protectedWorkSlotId,
          planOrdinal: 0,
          taskKind: "finding_discovery",
          providerKind: "codex",
          providerVoteIdentityHash: hashFromText(
            `protected-vote-${protectedExecutionId}`,
          ),
          shardKey: "shard-prune-protected",
          required: true,
          attemptBudget: 1,
          retryPolicyVersion: "retry-v1",
          state: "cancelled",
          nextAttemptOrdinal: 1,
        },
      });
      await prisma.reviewInvestigation.create({
        data: {
          investigationId: `investigation-prune-protected-${randomUUID()}`,
          naturalIdentityHash: hashFromText(
            `protected-investigation-${protectedExecutionId}`,
          ),
          ...harness.scope,
          trustDomain: "disposable_test",
          baseSha: "d".repeat(40),
          mergeBaseSha: "e".repeat(40),
          headSha: "f".repeat(40),
          reviewRevisionHash: hashFromText(
            `protected-revision-${protectedExecutionId}`,
          ),
          executionId: protectedExecutionId,
          workSlotId: protectedWorkSlotId,
          stableReviewUnitKey: `protected-unit-${protectedExecutionId}`,
          providerVoteLaneId: hashFromText(
            `protected-lane-${protectedExecutionId}`,
          ),
          providerStrategyId: "codex-disposable-test",
          runtimeProfile: "gateway_attested_agent_v1",
          coverageContractVersion: "coverage-prune.v1",
          expansionRulesVersion: "expansion-prune.v1",
          criticPolicyVersion: "critic-prune.v1",
          gatewayPolicyVersion: "gateway-prune.v1",
          probePolicyVersion: "probe-prune.v1",
          producerReleaseId: harness.producerReleaseId,
          runtimeProfileVersion: "runtime-prune.v1",
          searchPolicyVersion: "search-prune.v1",
          policy: {},
          state: "provisional",
          findings: [],
          turnProvenance: [],
          dossierDigest: hashFromText(
            `protected-dossier-${protectedExecutionId}`,
          ),
          createdAt: now,
          updatedAt: now,
          retainUntil: new Date(now.getTime() + 60_000),
        },
      });
      await prisma.reviewInvocationLeaseV2.create({
        data: {
          leaseId,
          ...harness.scope,
          executionId,
          executionGeneration: 1n,
          providerInvocationKey: hash(7),
          preparedManifestCanonicalJson: '{"manifestVersion":1}',
          preparedManifestKey: hash(11),
          providerVoteIdentityHash: hash(6),
          workSlotId: "slot-prune",
          purpose: "provider_execution",
          authorizationId: harness.authorizationId,
          producerReleaseId: harness.producerReleaseId,
          reviewRevisionHash: hash(1),
          mutationEpoch: 1n,
          leaseSafetyDecisionHash: hash(8),
          attemptId: `attempt-prune-${randomUUID()}`,
          attemptOrdinal: 1,
          acquireRequestIdHash: hash(9),
          acquireRequestHash: hash(10),
          ownerIdHash: "owner-prune",
          leaseCapabilityId: `capability-prune-${randomUUID()}`,
          capabilitySigningKeyId: "key-prune",
          state: "released",
          acquiredAt: new Date(now.getTime() - 120_000),
          renewedAt: new Date(now.getTime() - 120_000),
          expiresAt: new Date(now.getTime() - 110_000),
          resultReportUntil: new Date(now.getTime() - 100_000),
          retainUntil: new Date(now.getTime() - 90_000),
        },
      });
      await prisma.reviewInvestigation.create({
        data: {
          investigationId,
          naturalIdentityHash: hashFromText(investigationId),
          ...harness.scope,
          trustDomain: "disposable_test",
          authorizationScopeHash: hash(12),
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hash(1),
          executionId,
          workSlotId: "slot-prune",
          stableReviewUnitKey: "unit-prune",
          providerVoteLaneId: hash(6),
          providerStrategyId: "codex-disposable-test",
          runtimeProfile: "gateway_attested_agent_v1",
          coverageContractVersion: "coverage-prune.v1",
          expansionRulesVersion: "expansion-prune.v1",
          criticPolicyVersion: "critic-prune.v1",
          gatewayPolicyVersion: "gateway-prune.v1",
          producerReleaseId: harness.producerReleaseId,
          runtimeProfileVersion: "runtime-prune.v1",
          policy: {},
          state: "concluded",
          findings: [],
          turnProvenance: [],
          conclusion: "verified_clean",
          dossierDigest: hash(13),
          createdAt: now,
          updatedAt: now,
          retainUntil: new Date(now.getTime() + 60_000),
        },
      });
      await prisma.reviewRunAuthorization.update({
        omit: historicalAuthorizationOmit,
        where: { authorizationId: harness.authorizationId },
        data: {
          state: "expired",
          createdAt: new Date(now.getTime() - 7_200_000),
          expiresAt: new Date(now.getTime() - 3_600_000),
        },
      });

      const retainedResults = await (async () => {
        try {
          return [
            await store.pruneRetainedHistory({ limit: 10 }),
            await store.pruneRetainedHistory({ limit: 10 }),
          ];
        } finally {
          await prisma.reviewInvestigation.delete({
            where: { investigationId },
          });
        }
      })();

      expect(retainedResults).toEqual([
        {
          compactedLeases: 1,
          deletedObservationRefs: 0,
          deletedArtifacts: 0,
          deletedWorkSlots: 0,
          deletedExecutions: 0,
        },
        {
          compactedLeases: 0,
          deletedObservationRefs: 0,
          deletedArtifacts: 0,
          deletedWorkSlots: 0,
          deletedExecutions: 0,
        },
      ]);
      await expect(
        prisma.reviewExecutionWorkSlotV2.findUnique({
          where: {
            executionId_workSlotId: { executionId, workSlotId: "slot-prune" },
          },
        }),
      ).resolves.not.toBeNull();

      const result = await store.pruneRetainedHistory({ limit: 10 });
      expect(result).toMatchObject({
        compactedLeases: 0,
        deletedWorkSlots: 1,
        deletedExecutions: 1,
      });
      await expect(
        prisma.reviewInvocationLeaseTombstoneV2.findUnique({
          where: { leaseId },
        }),
      ).resolves.toMatchObject({
        leaseId,
        terminalState: "released",
      });
      await expect(
        prisma.reviewExecutionV2.findUnique({ where: { executionId } }),
      ).resolves.toBeNull();
      await expect(store.pruneRetainedHistory({ limit: 10 })).resolves.toEqual({
        compactedLeases: 0,
        deletedObservationRefs: 0,
        deletedArtifacts: 0,
        deletedWorkSlots: 0,
        deletedExecutions: 0,
      });
      await expect(
        prisma.reviewExecutionV2.findUnique({
          where: { executionId: protectedExecutionId },
        }),
      ).resolves.not.toBeNull();
    });

    it("fences pre-submission recovery by the database claim and preserves a newer request", async () => {
      const harness = await createHarness();
      const changes: string[] = [];
      const store = new PrismaReviewRequestedIntentStore(prisma, {
        historyCapture: {
          async register() {},
          async changed(_tx, intent) {
            changes.push(intent.state);
          },
        },
      });
      const now = new Date();
      const candidate = {
        ...harness.scope,
        requestId: `prepare-${randomUUID()}`,
        revision: {
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hash(1),
        },
        triggerKind: ReviewRequestedTriggerKind.PullRequestSynchronized,
        deliveryIdentityHash: hashFromText(randomUUID()),
        canonicalRequestHash: hashFromText(randomUUID()),
        notBefore: now,
        createdAt: now,
        retainUntil: new Date(now.getTime() + 172800000),
      };
      await store.registerIntent({ candidate });
      const ownerIdHash = hashFromText(randomUUID());
      const first = await store.claimIntent({
        requestId: candidate.requestId,
        claimId: randomUUID(),
        ownerIdHash,
        now,
        claimUntil: new Date(now.getTime() + 30000),
      });
      const term = {
        requestId: candidate.requestId,
        expectedVersion: first.intent!.version,
        claimId: first.intent!.claim!.claimId,
        ownerIdHash,
        fencingToken: first.intent!.claim!.fencingToken,
        now,
      };
      const newerRequestId = `new-${randomUUID()}`;
      await store.registerIntent({
        candidate: {
          ...candidate,
          requestId: newerRequestId,
          deliveryIdentityHash: hashFromText(randomUUID()),
          canonicalRequestHash: hashFromText(randomUUID()),
        },
      });
      await expect(
        store.resolvePreparation({
          ...term,
          now: new Date(now.getTime() + 86400000),
        }),
      ).resolves.toMatchObject({
        status: ReviewRequestedTransitionStatus.Applied,
      });
      const pending = await store.findPendingByScope(harness.scope);
      expect(pending?.requestId).toBe(newerRequestId);
      expect(changes).toContain(ReviewRequestedIntentState.Superseded);
      await expect(
        store.beginSubmission({
          ...term,
          nextResolutionAt: new Date(now.getTime() + 1000),
          resolutionDeadlineAt: new Date(now.getTime() + 30000),
        }),
      ).resolves.toMatchObject({
        status: ReviewRequestedTransitionStatus.StaleClaim,
      });
    });

    it("expires abandoned preparation under database time and rejects its former owner", async () => {
      const harness = await createHarness();
      const store =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const now = new Date();
      const candidate = {
        ...harness.scope,
        requestId: `prepare-timeout-${randomUUID()}`,
        revision: {
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hash(1),
        },
        triggerKind: ReviewRequestedTriggerKind.PullRequestSynchronized,
        deliveryIdentityHash: hashFromText(randomUUID()),
        canonicalRequestHash: hashFromText(randomUUID()),
        notBefore: now,
        createdAt: now,
        retainUntil: new Date(now.getTime() + 172800000),
      };
      await store.registerIntent({ candidate });
      const ownerIdHash = hashFromText(randomUUID());
      const first = await store.claimIntent({
        requestId: candidate.requestId,
        claimId: randomUUID(),
        ownerIdHash,
        now,
        claimUntil: new Date(now.getTime() + 30000),
      });
      const old = first.intent!;
      expect(old.resolutionDeadlineAt!.getTime()).toBeGreaterThan(
        now.getTime() + 86000000,
      );
      await prisma.reviewRequestedIntent.update({
        where: { requestId: candidate.requestId },
        data: {
          claimedAt: new Date(now.getTime() - 120000),
          claimUntil: new Date(now.getTime() - 60000),
          resolutionDeadlineAt: new Date(now.getTime() - 1),
        },
      });
      const newer = {
        ...candidate,
        requestId: `newer-active-${randomUUID()}`,
        deliveryIdentityHash: hashFromText(randomUUID()),
        canonicalRequestHash: hashFromText(randomUUID()),
      };
      await store.registerIntent({ candidate: newer });
      const newerClaim = await store.claimIntent({
        requestId: newer.requestId,
        claimId: randomUUID(),
        ownerIdHash,
        now,
        claimUntil: new Date(now.getTime() + 30000),
      });
      expect(newerClaim.status).toBe(ReviewRequestedClaimStatus.Claimed);
      // Occupied scopes must not hide expired no-effect preparations.
      const due = await store.listDue({
        now,
        limit: 10,
        excludeRequestIds: [candidate.requestId],
      });
      expect(due.map((row) => row.requestId)).toContain(candidate.requestId);
      const [expired, lateBegin] = await Promise.all([
        store.claimIntent({
          requestId: candidate.requestId,
          claimId: randomUUID(),
          ownerIdHash,
          now,
          claimUntil: new Date(now.getTime() + 30000),
        }),
        store.beginSubmission({
          requestId: candidate.requestId,
          claimId: old.claim!.claimId,
          ownerIdHash,
          fencingToken: old.claim!.fencingToken,
          now,
          nextResolutionAt: new Date(now.getTime() + 1000),
          resolutionDeadlineAt: new Date(now.getTime() + 30000),
        }),
      ]);
      expect(lateBegin.status).toBe(ReviewRequestedTransitionStatus.StaleClaim);
      expect(expired).toMatchObject({
        status: ReviewRequestedClaimStatus.PreparationExpired,
        intent: {
          state: ReviewRequestedIntentState.Terminal,
          terminalReason:
            ReviewRequestedIntentTerminalReason.DispatchFailedNoEffect,
        },
      });
      await expect(
        store.beginSubmission({
          requestId: newer.requestId,
          claimId: newerClaim.intent!.claim!.claimId,
          ownerIdHash,
          fencingToken: newerClaim.intent!.claim!.fencingToken,
          now,
          nextResolutionAt: new Date(now.getTime() + 1000),
          resolutionDeadlineAt: new Date(now.getTime() + 30000),
        }),
      ).resolves.toMatchObject({
        status: ReviewRequestedTransitionStatus.Applied,
      });
      await expect(
        store.resolvePreparation({
          requestId: candidate.requestId,
          expectedVersion: old.version,
          claimId: old.claim!.claimId,
          ownerIdHash,
          fencingToken: old.claim!.fencingToken,
          now,
        }),
      ).resolves.toMatchObject({
        status: ReviewRequestedTransitionStatus.StaleClaim,
      });
    });

    it("orders due work by next attempt and excludes active preparations", async () => {
      const harness = await createHarness();
      const store =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const now = new Date();
      const candidate = {
        ...harness.scope,
        requestId: `fair-old-${randomUUID()}`,
        revision: {
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hash(1),
        },
        triggerKind: ReviewRequestedTriggerKind.PullRequestSynchronized,
        deliveryIdentityHash: hashFromText(randomUUID()),
        canonicalRequestHash: hashFromText(randomUUID()),
        notBefore: now,
        createdAt: now,
        retainUntil: new Date(now.getTime() + 172800000),
      };
      await store.registerIntent({ candidate });
      await store.claimIntent({
        requestId: candidate.requestId,
        claimId: randomUUID(),
        ownerIdHash: hashFromText(randomUUID()),
        now,
        claimUntil: new Date(now.getTime() + 30000),
      });
      const fresh = {
        ...candidate,
        pullRequestNumber: candidate.pullRequestNumber + 1,
        requestId: `fair-new-${randomUUID()}`,
        deliveryIdentityHash: hashFromText(randomUUID()),
        canonicalRequestHash: hashFromText(randomUUID()),
      };
      await store.registerIntent({ candidate: fresh });
      await prisma.reviewRequestedIntent.update({
        where: { requestId: candidate.requestId },
        data: {
          notBefore: new Date(now.getTime() - 86400000),
          claimedAt: new Date(now.getTime() - 120000),
          claimUntil: new Date(now.getTime() - 60000),
        },
      });
      await prisma.reviewRequestedIntent.update({
        where: { requestId: fresh.requestId },
        data: { notBefore: new Date(now.getTime() - 90000) },
      });
      const due = await store.listDue({ now, limit: 2 });
      expect(due.map((row) => row.requestId)).toEqual([
        fresh.requestId,
        candidate.requestId,
      ]);
      const excluded = await store.listDue({
        now,
        limit: 2,
        excludeRequestIds: [candidate.requestId],
      });
      expect(excluded.map((row) => row.requestId)).toEqual([fresh.requestId]);
      await prisma.reviewRequestedIntent.update({
        where: { requestId: candidate.requestId },
        data: { resolutionDeadlineAt: new Date(now.getTime() - 1) },
      });
      const expired = await store.listDue({
        now,
        limit: 2,
        excludeRequestIds: [candidate.requestId],
      });
      expect(expired.map((row) => row.requestId)).toEqual([
        candidate.requestId,
        fresh.requestId,
      ]);
      const excludedBegin = await store.listDue({
        now,
        limit: 2,
        excludeRequestIds: [candidate.requestId],
        excludeAlwaysRequestIds: [candidate.requestId],
      });
      expect(excludedBegin.map((row) => row.requestId)).toEqual([
        fresh.requestId,
      ]);
    });

    it("expires an in-flight preparation with a worker clock behind database time", async () => {
      const harness = await createHarness();
      const store =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const now = new Date();
      const candidate = {
        ...harness.scope,
        requestId: `skewed-preparation-${randomUUID()}`,
        revision: {
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hash(1),
        },
        triggerKind: ReviewRequestedTriggerKind.PullRequestSynchronized,
        deliveryIdentityHash: hashFromText(randomUUID()),
        canonicalRequestHash: hashFromText(randomUUID()),
        notBefore: now,
        createdAt: now,
        retainUntil: new Date(now.getTime() + 172800000),
      };
      await store.registerIntent({ candidate });
      let workerNow = now;
      const ownerIdHash = hashFromText(randomUUID());
      const dispatcher = new DispatchDueReviewRequestedIntents(
        store,
        store,
        {
          async prepare() {
            return await new Promise<never>(() => {});
          },
          async findByRequestIdentity() {
            return {
              status: ReviewRequestedDispatchLookupStatus.Absent as const,
            };
          },
          async inspectKnownRun() {
            return { status: ReviewRequestedDispatchRunStatus.Pending };
          },
          async inspectRunnerWait() {
            return {
              waitingForRunner: false,
              neverStarted: false,
              revisionCurrent: true,
            };
          },
          async cancelKnownRun() {},
        },
        { now: () => workerNow },
        { nextClaimId: () => randomUUID(), nextRequestId: () => randomUUID() },
        { digestUtf8: async () => hash(1) },
        {
          claimDurationMs: 200,
          dispatchResolutionDelayMs: 1000,
          dispatchResolutionTimeoutMs: 300000,
          authorizationResolutionDelayMs: 1000,
          authorizationResolutionTimeoutMs: 300000,
          retryDelayMs: 1000,
          retentionMs: 86400000,
          maxDispatchAttempts: 3,
        },
      );
      await expect(
        dispatcher.execute({ ownerIdHash, limit: 10 }),
      ).resolves.toMatchObject({ failed: 1, preparationsInFlight: 1 });
      await prisma.reviewRequestedIntent.update({
        where: { requestId: candidate.requestId },
        data: {
          claimedAt: new Date(now.getTime() - 120000),
          claimUntil: new Date(now.getTime() - 60000),
          resolutionDeadlineAt: new Date(now.getTime() - 1),
        },
      });
      workerNow = new Date(now.getTime() - 86400000);
      await expect(
        dispatcher.execute({ ownerIdHash, limit: 10 }),
      ).resolves.toMatchObject({ failed: 1, preparationsInFlight: 1 });
      await expect(
        store.findByRequestId(candidate.requestId),
      ).resolves.toMatchObject({
        state: ReviewRequestedIntentState.Terminal,
        terminalReason:
          ReviewRequestedIntentTerminalReason.DispatchFailedNoEffect,
      });
    });

    it("uses database time rather than a caller-supplied future claim clock", async () => {
      const harness = await createHarness();
      const intent = harness.requestedIntents;
      const now = new Date();
      const candidate = {
        ...harness.scope,
        requestId: `request-db-time-${randomUUID()}`,
        revision: {
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hash(1),
        },
        triggerKind: ReviewRequestedTriggerKind.ManualCommand,
        deliveryIdentityHash: hash(11),
        canonicalRequestHash: hash(12),
        notBefore: now,
        createdAt: now,
        retainUntil: new Date(now.getTime() + 60_000),
      };
      await intent.registerIntent({ candidate });
      const callerNow = new Date(now.getTime() + 86_400_000);
      const result = await intent.claimIntent({
        requestId: candidate.requestId,
        claimId: "claim-db-time",
        ownerIdHash: "owner-db-time",
        now: callerNow,
        claimUntil: new Date(callerNow.getTime() + 30_000),
      });
      expect(result.status).toBe("claimed");
      expect(result.intent?.claim?.claimedAt.getTime()).toBeLessThan(
        now.getTime() + 5_000,
      );
    });

    it("anchors lease and report windows to database time", async () => {
      const harness = await createHarness();
      const running = await prepareAndAdmit(harness, "lease-db-time");
      const actualNow = new Date();
      const callerNow = new Date(actualNow.getTime() + 86_400_000);
      const command = {
        ...leaseCommand(harness, running.snapshot, "lease-db-time"),
        now: callerNow,
        expiresAt: new Date(callerNow.getTime() + 30_000),
        resultReportUntil: new Date(callerNow.getTime() + 90_000),
        retainUntil: new Date(callerNow.getTime() + 86_400_000),
      };

      const result = await harness.executions.acquireLease(command);
      expect(result.status).toBe("acquired");
      expect(result.lease?.acquiredAt.getTime()).toBeLessThan(
        actualNow.getTime() + 5_000,
      );
      expect(
        result.lease!.expiresAt.getTime() - result.lease!.acquiredAt.getTime(),
      ).toBe(30_000);
      expect(
        result.lease!.resultReportUntil.getTime() -
          result.lease!.acquiredAt.getTime(),
      ).toBe(90_000);
    });

    it.each(["execution", "authority"] as const)(
      "keeps the absolute %s deadline when rebasing a lagging acquisition clock",
      async (owner) => {
        const harness = await createHarness();
        const running = await prepareAndAdmit(harness, `lease-cap-${owner}`);
        const actualNow = await databaseClock();
        const notAfter = new Date(actualNow.getTime() + 20_000);
        if (owner === "execution") {
          await prisma.reviewExecutionV2.update({
            where: { executionId: running.snapshot.execution.executionId },
            data: { executionDeadlineAt: notAfter },
          });
        }
        const command = {
          ...leaseCommand(harness, running.snapshot, `lease-cap-${owner}`),
          now: new Date(actualNow.getTime() - 5_000),
          expiresAt: notAfter,
          resultReportUntil: notAfter,
          ...(owner === "authority" ? { notAfter } : {}),
        };
        const result = await harness.executions.acquireLease(command);
        expect(result.status).toBe(ReviewInvocationLeaseAcquireStatus.Acquired);
        expect(result.lease?.acquiredAt.getTime()).toBeGreaterThanOrEqual(
          actualNow.getTime(),
        );
        expect(result.lease?.expiresAt).toEqual(notAfter);
        expect(result.lease?.resultReportUntil).toEqual(notAfter);
        const persisted = await harness.executions.findLease(command.leaseId);
        expect(persisted?.expiresAt).toEqual(notAfter);
        expect(persisted?.resultReportUntil).toEqual(notAfter);
      },
    );

    it("does not persist a lease or charge an attempt once its absolute authority deadline has passed", async () => {
      const harness = await createHarness();
      const running = await prepareAndAdmit(harness, "lease-expired-authority");
      const command = {
        ...leaseCommand(harness, running.snapshot, "lease-expired-authority"),
        notAfter: await databaseClock(),
      };
      const result = await harness.executions.acquireLease(command);
      expect(result).toEqual({
        status: ReviewInvocationLeaseAcquireStatus.NotRunnable,
      });
      expect(await harness.executions.findLease(command.leaseId)).toBeNull();
      const persisted = await harness.executions.findExecution(
        command.executionId,
      );
      expect(persisted?.execution.workSlots[0]?.nextAttemptOrdinal).toBe(1);
      expect(persisted?.execution.workSlots[0]?.activeLeaseId).toBeNull();
    });

    it("rejects adoption beyond the persisted result-report deadline despite a lagging caller clock", async () => {
      const harness = await createHarness();
      const running = await prepareAndAdmit(harness, "adoption-db-deadline");
      const acquired = await harness.executions.acquireLease(
        leaseCommand(harness, running.snapshot, "adoption-db-deadline"),
      );
      const source = acquired.lease!;
      const sourceObservationId = "observation-adoption-db-deadline";
      const payloadHash = hash(9);
      await harness.ensureObservation({
        observationId: sourceObservationId,
        executionId: source.executionId,
        workSlotId: source.workSlotId,
        attemptId: source.attemptId!,
        leaseId: source.leaseId,
        fencingToken: source.fencingToken,
        providerInvocationKey: source.providerInvocationKey,
        providerVoteIdentityHash: source.providerVoteIdentityHash,
        payloadHash,
        createdAt: source.acquiredAt,
      });
      const resultReportUntil = await databaseClock();
      await prisma.reviewInvocationLeaseV2.update({
        where: { leaseId: source.leaseId },
        data: { expiresAt: resultReportUntil, resultReportUntil },
      });
      const before = (await harness.executions.findExecution(
        source.executionId,
      ))!;
      const beforeLease = await harness.executions.findLease(source.leaseId);
      const adoptionLeaseId = "lease-adopted-db-deadline";

      const result = await harness.executions.adoptObservation({
        scope: harness.scope,
        executionId: source.executionId,
        expectedStreamVersion: before.stream.version,
        expectedExecutionVersion: before.execution.version,
        workSlotId: source.workSlotId,
        sourceLeaseId: source.leaseId,
        sourceFencingToken: source.fencingToken,
        sourceObservationId,
        observationRefId: "observation-ref-adoption-db-deadline",
        providerInvocationKey: source.providerInvocationKey,
        providerVoteIdentityHash: source.providerVoteIdentityHash,
        payloadHash,
        byteCount: 2,
        findingCount: 0,
        eligibilityPolicyVersion: "eligibility-v1",
        adoptionLeaseId,
        adoptionAcquireRequestIdHash: hash(10),
        adoptionAcquireRequestHash: hash(11),
        ownerIdHash: source.ownerIdHash,
        leaseCapabilityId: "capability-adopted-db-deadline",
        capabilitySigningKeyId: "signing-key-v1",
        leaseSafetyDecisionHash: hash(12),
        now: source.acquiredAt,
        retainUntil: source.retainUntil,
      });

      expect(result.status).toBe(
        ReviewObservationAttachmentStatus.ReportWindowExpired,
      );
      expect(
        await harness.executions.findExecution(source.executionId),
      ).toEqual(before);
      expect(await harness.executions.findLease(source.leaseId)).toEqual(
        beforeLease,
      );
      expect(await harness.executions.findLease(adoptionLeaseId)).toBeNull();
    });

    it("preserves absolute renewal deadlines across caller clock skew", async () => {
      const harness = await createHarness();
      const running = await prepareAndAdmit(harness, "renew-db-time");
      const command = leaseCommand(harness, running.snapshot, "renew-db-time");
      const acquired = await harness.executions.acquireLease({
        ...command,
        expiresAt: new Date(Date.now() + 30_000),
        resultReportUntil: new Date(Date.now() + 90_000),
      });
      const lease = acquired.lease!;
      const skewedNow = new Date(Date.now() + 5_000);
      const requestedExpiresAt = new Date(lease.expiresAt.getTime() + 10_000);

      const renewed = await harness.executions.renewLease({
        leaseId: lease.leaseId,
        ownerIdHash: lease.ownerIdHash,
        leaseCapabilityId: lease.leaseCapabilityId,
        fencingToken: lease.fencingToken,
        renewRequestIdHash: hash(13),
        renewRequestHash: hash(14),
        now: skewedNow,
        expiresAt: requestedExpiresAt,
        resultReportUntil: lease.resultReportUntil,
        limits: command.limits,
      });

      expect(renewed.status).toBe("applied");
      expect(renewed.lease?.expiresAt).toEqual(requestedExpiresAt);
      expect(renewed.lease?.resultReportUntil).toEqual(lease.resultReportUntil);
    });

    it("prepares, admits, then acquires 16 same-vote leases across pull requests in one repository", async () => {
      await expect(
        prisma.$queryRaw<Array<{ postgresMajor: number }>>`
          SELECT current_setting('server_version_num')::integer / 10000 AS "postgresMajor"
        `,
      ).resolves.toEqual([{ postgresMajor: 17 }]);
      await setProviderScopeConcurrency(true);
      const firstHarness = await createHarness(100);
      const harnesses = [
        firstHarness,
        ...(await settleConcurrent(
          Array.from({ length: 15 }, (_, index) =>
            createPullRequestHarness(firstHarness, 101 + index),
          ),
        )),
      ];
      expect(
        new Set(harnesses.map((harness) => harness.scope.workspaceId)),
      ).toEqual(new Set([firstHarness.scope.workspaceId]));
      expect(
        new Set(
          harnesses.map((harness) => harness.scope.repositoryConnectionId),
        ),
      ).toEqual(new Set([firstHarness.scope.repositoryConnectionId]));
      expect(
        harnesses.map((harness) => harness.scope.pullRequestNumber),
      ).toEqual(Array.from({ length: 16 }, (_, index) => 100 + index));

      const identities = harnesses.map((_, index) => `provider-scope-${index}`);
      const prepared = await settleConcurrent(
        harnesses.map((harness, index) =>
          harness.executions.prepareExecution(
            prepareCommand(harness, identities[index]!, [
              workSlot(`slot-${identities[index]}`, 4),
            ]),
          ),
        ),
      );
      expect(prepared.map((result) => result.status)).toEqual(
        Array.from({ length: 16 }, () => ReviewExecutionPrepareStatus.Prepared),
      );

      const admitted = await settleConcurrent(
        harnesses.map((harness, index) => {
          const snapshot = prepared[index]!.snapshot!;
          return harness.executions.confirmAdmission({
            scope: harness.scope,
            expectedStreamVersion: snapshot.stream.version,
            executionId: snapshot.execution.executionId,
            authorizationId: harness.authorizationId,
            mutationEpoch: 1n,
            requestedRevision: snapshot.execution.revision,
            observedRevision: snapshot.execution.revision,
            verdict: ReviewExecutionAdmissionVerdict.Current,
            checkedAt: new Date(),
          });
        }),
      );
      expect(admitted.map((result) => result.status)).toEqual(
        Array.from(
          { length: 16 },
          () => ReviewExecutionAdmissionStatus.Admitted,
        ),
      );

      const commands = harnesses.map((harness, index) =>
        leaseCommand(harness, admitted[index]!.snapshot!, identities[index]!),
      );
      expect(
        new Set(commands.map((command) => command.providerVoteIdentityHash))
          .size,
      ).toBe(1);

      const results = await settleConcurrent(
        harnesses.map((harness, index) =>
          harness.executions.acquireLease(commands[index]!),
        ),
      );

      expect(results.map((result) => result.status)).toEqual(
        Array.from({ length: 16 }, () => "acquired"),
      );
      await expect(
        prisma.reviewInvocationLeaseV2.count({
          where: {
            providerVoteIdentityHash: commands[0]!.providerVoteIdentityHash,
            purpose: "provider_execution",
            state: "active",
          },
        }),
      ).resolves.toBe(16);
    });

    it("keeps old-binary global reads safe after 000079 until activation", async () => {
      await setProviderScopeConcurrency(false);
      const harnesses = await settleConcurrent([
        createHarness(301),
        createHarness(302),
      ]);
      const running = await settleConcurrent(
        harnesses.map((harness, index) =>
          prepareAndAdmit(harness, `mixed-version-${index}`),
        ),
      );
      const commands = harnesses.map((harness, index) =>
        leaseCommand(
          harness,
          running[index]!.snapshot,
          `mixed-version-${index}`,
        ),
      );

      const results = await settleConcurrent(
        harnesses.map((harness, index) =>
          harness.executions.acquireLease(commands[index]!),
        ),
      );
      expect(results.map((result) => result.status).sort()).toEqual([
        "acquired",
        "busy",
      ]);

      // This is the pre-000079 read shape: it is safe only while at most one
      // globally active row exists for a vote identity.
      await expect(
        prisma.reviewInvocationLeaseV2.findMany({
          where: {
            providerVoteIdentityHash: commands[0]!.providerVoteIdentityHash,
            purpose: "provider_execution",
            state: "active",
          },
          take: 2,
        }),
      ).resolves.toHaveLength(1);
    });

    it("fences flight observation across the scope-concurrency activation boundary", async () => {
      await setProviderScopeConcurrency(false);
      await restoreLegacyProviderVoteIndex();
      const harness = await createHarness(303);
      let activationReady!: () => void;
      const ready = new Promise<void>((resolve) => {
        activationReady = resolve;
      });
      let releaseActivation!: () => void;
      const released = new Promise<void>((resolve) => {
        releaseActivation = resolve;
      });
      const activation = prisma
        .$transaction(async (transaction) => {
          await setReleaseMigrationSessionAuthorization(transaction);
          await transaction.$queryRaw`
            SELECT public.reviewrouter_provider_scope_concurrency_activate()
          `;
          activationReady();
          await released;
        })
        .then(
          () => ({ error: null }),
          (error: unknown) => {
            activationReady();
            return { error };
          },
        );
      let observation:
        | ReturnType<typeof harness.executions.observeActiveInvocationFlight>
        | undefined;

      try {
        await ready;
        const priorWaiterCount = await cutoverSharedLockWaiterCount();
        observation = harness.executions.observeActiveInvocationFlight({
          scope: harness.scope,
          providerInvocationKey: hashFromText("activation-boundary-provider"),
          providerVoteIdentityHash: hashFromText("activation-boundary-vote"),
          requestedAt: new Date(),
        });

        await waitForCutoverSharedLockWaiter(priorWaiterCount);
        releaseActivation();
        const activationResult = await activation;
        if (activationResult.error !== null) throw activationResult.error;
        await expect(observation).resolves.toMatchObject({ flight: null });
        await expect(
          prisma.$queryRaw<Array<{ activated: boolean }>>`
            SELECT "activated"
            FROM "ReviewProviderScopeConcurrencyControl"
            WHERE "singleton" = true
          `,
        ).resolves.toEqual([{ activated: true }]);
      } finally {
        releaseActivation();
        await activation;
        if (observation !== undefined) {
          await Promise.allSettled([observation]);
        }
        await setProviderScopeConcurrency(false);
        await restoreLegacyProviderVoteIndex();
      }
    });

    it("drives production flight acquisition through legacy and activated scope observation", async () => {
      await expect(
        prisma.$queryRaw<Array<{ postgresMajor: number }>>`
          SELECT current_setting('server_version_num')::integer / 10000 AS "postgresMajor"
        `,
      ).resolves.toEqual([{ postgresMajor: 17 }]);
      const harnesses = await settleConcurrent([
        createHarness(501),
        createHarness(502),
      ]);
      expect(
        new Set(
          harnesses.map((harness) => harness.scope.repositoryConnectionId),
        ).size,
      ).toBe(2);
      expect(
        new Set(harnesses.map((harness) => harness.scope.pullRequestNumber))
          .size,
      ).toBe(2);
      const running = await settleConcurrent(
        harnesses.map((harness, index) =>
          prepareAndAdmit(harness, `production-flight-${index}`),
        ),
      );
      const useCases = harnesses.map(
        (harness) =>
          new AcquireOrJoinInvocationFlight(
            harness.executions,
            harness.executions,
            harness.executions,
          ),
      );
      const providerInvocationKey = hashFromText(
        "shared-production-provider-account",
      );
      const commandsFor = (phase: string) =>
        harnesses.map((harness, index) => ({
          ...leaseCommand(
            harness,
            running[index]!.snapshot,
            `${phase}-${index}`,
          ),
          providerInvocationKey,
          preparedManifestKey: hashFromText(`manifest-${index}`),
        }));

      try {
        await setProviderScopeConcurrency(false);
        const legacyCommands = commandsFor("legacy-production-flight");
        expect(
          new Set(
            legacyCommands.map((command) => command.providerVoteIdentityHash),
          ).size,
        ).toBe(1);
        const legacy = await settleConcurrent(
          useCases.map((useCase, index) =>
            useCase.execute(legacyCommands[index]!),
          ),
        );
        expect(legacy.map((result) => result.status).sort()).toEqual([
          AcquireOrJoinInvocationFlightStatus.Busy,
          AcquireOrJoinInvocationFlightStatus.OwnerAcquired,
        ]);
        const legacyOwnerIndex = legacy.findIndex(
          (result) =>
            result.status === AcquireOrJoinInvocationFlightStatus.OwnerAcquired,
        );
        const legacyOwner = legacy[legacyOwnerIndex]!;
        const legacyOwnerCommand = legacyCommands[legacyOwnerIndex]!;
        await expect(
          harnesses[legacyOwnerIndex]!.executions.releaseLease({
            leaseId: legacyOwner.flight!.ownerLeaseId,
            ownerIdHash: legacyOwnerCommand.ownerIdHash,
            leaseCapabilityId: legacyOwnerCommand.leaseCapabilityId,
            fencingToken: legacyOwner.flight!.fencingToken,
            now: new Date(),
          }),
        ).resolves.toMatchObject({ status: "applied" });

        await setProviderScopeConcurrency(true);
        const activatedCommands = commandsFor("activated-production-flight");
        const activated = await settleConcurrent(
          useCases.map((useCase, index) =>
            useCase.execute(activatedCommands[index]!),
          ),
        );
        expect(activated.map((result) => result.status)).toEqual([
          AcquireOrJoinInvocationFlightStatus.OwnerAcquired,
          AcquireOrJoinInvocationFlightStatus.OwnerAcquired,
        ]);

        const duplicate = await useCases[0]!.execute({
          ...activatedCommands[0]!,
          leaseId: "lease-activated-production-flight-duplicate",
          attemptId: "attempt-activated-production-flight-duplicate",
          acquireRequestIdHash: hashFromText(
            "activated-production-flight-duplicate-request-id",
          ),
          acquireRequestHash: hashFromText(
            "activated-production-flight-duplicate-request",
          ),
          ownerIdHash: "owner-activated-production-flight-duplicate",
          leaseCapabilityId: "capability-activated-production-flight-duplicate",
        });
        expect(duplicate).toMatchObject({
          status: AcquireOrJoinInvocationFlightStatus.Joined,
          flight: { flightId: activated[0]!.flight!.flightId },
        });
      } finally {
        await setProviderScopeConcurrency(false);
        await prisma.reviewInvocationLeaseV2.updateMany({
          where: {
            workspaceId: {
              in: harnesses.map((item) => item.scope.workspaceId),
            },
            purpose: "provider_execution",
            state: "active",
          },
          data: { state: "released" },
        });
        await restoreLegacyProviderVoteIndex();
      }
    });

    it("requires close then active-lane drain before reverse-order rollback", async () => {
      await setProviderScopeConcurrency(true);
      const harnesses = await settleConcurrent([
        createHarness(401),
        createHarness(402),
      ]);
      const running = await settleConcurrent(
        harnesses.map((harness, index) =>
          prepareAndAdmit(harness, `rollback-${index}`),
        ),
      );
      const commands = harnesses.map((harness, index) =>
        leaseCommand(harness, running[index]!.snapshot, `rollback-${index}`),
      );
      const acquired = await settleConcurrent(
        harnesses.map((harness, index) =>
          harness.executions.acquireLease(commands[index]!),
        ),
      );
      expect(acquired.every((result) => result.status === "acquired")).toBe(
        true,
      );

      await setProviderScopeConcurrency(false);
      await expect(activeVoteLaneDuplicateCount()).resolves.toBe(1);

      await prisma.reviewInvocationLeaseV2.updateMany({
        where: {
          providerVoteIdentityHash: commands[0]!.providerVoteIdentityHash,
          purpose: "provider_execution",
          state: "active",
        },
        data: { state: "released" },
      });
      await expect(activeVoteLaneDuplicateCount()).resolves.toBe(0);
      await restoreLegacyProviderVoteIndex();
      await expect(
        prisma.$queryRaw<Array<{ present: boolean }>>`
          SELECT to_regclass('"ReviewInvocationLeaseV2_one_active_provider_vote_lane"') IS NOT NULL AS present
        `,
      ).resolves.toEqual([{ present: true }]);
    });

    it("joins an exact acquire race and keeps work-slot conflicts busy", async () => {
      const harness = await createHarness();
      const running = await prepareAndAdmit(harness, "exact-race");
      const exact = leaseCommand(harness, running.snapshot, "exact-race");
      const exactResults = await settleConcurrent([
        harness.executions.acquireLease(exact),
        harness.executions.acquireLease(exact),
      ]);
      expect(exactResults.map((result) => result.status).sort()).toEqual([
        "acquired",
        "restored",
      ]);

      const conflict = {
        ...leaseCommand(harness, running.snapshot, "work-slot-conflict"),
        providerInvocationKey: hashFromText("different-provider-invocation"),
      };
      await expect(
        harness.executions.acquireLease(conflict),
      ).resolves.toMatchObject({
        status: "busy",
      });
      await expect(
        prisma.reviewInvocationLeaseV2.count({
          where: {
            executionId: running.snapshot.execution.executionId,
            state: "active",
          },
        }),
      ).resolves.toBe(1);
    });

    it.each([
      { deadline: "open", expireBeforeReadback: false },
      { deadline: "expired", expireBeforeReadback: true },
    ])(
      "restores an exact committed admission link after P2028 with an $deadline resolution deadline",
      async ({ expireBeforeReadback }) => {
        const harness = await createHarness();
        const intentStore =
          harness.requestedIntents as PrismaReviewRequestedIntentStore;
        const running = await prepareAndAdmit(harness, "intent-link-lost-ack");
        const requestId = `request-link-lost-ack-${randomUUID()}`;
        const dispatched = await dispatchQueuedRequest(
          intentStore,
          harness.scope,
          requestId,
          60_000,
        );
        const now = new Date();
        await intentStore.recordAdmissionDecision({
          requestId,
          expectedVersion: dispatched.version,
          changedLines: 100,
          maxChangedLines: 250_000,
          policySnapshotId: "hosted-review-size-v1:test",
          decisionHash: "7".repeat(64),
          verdict: ReviewRequestAdmissionState.Admitted,
          now,
        });
        const command = {
          requestId,
          sourceRunId: dispatched.sourceRunId!,
          sourceRunAttempt: dispatched.sourceRunAttempt!,
          authorizationId: harness.authorizationId,
          executionId: running.snapshot.execution.executionId,
          revision: dispatched.revision,
          now,
        };
        const lostAck = new Prisma.PrismaClientKnownRequestError(
          "transaction outcome unknown",
          { code: "P2028", clientVersion: "test" },
        );
        let transactionCalls = 0;
        const faultedPrisma = new Proxy(prisma, {
          get(target, property) {
            if (property === "$transaction") {
              return async (...args: unknown[]) => {
                transactionCalls += 1;
                const transaction = target.$transaction.bind(
                  target,
                ) as unknown as (...input: unknown[]) => Promise<unknown>;
                if (transactionCalls === 2)
                  throw new Prisma.PrismaClientKnownRequestError(
                    "transient readback timeout",
                    { code: "P2028", clientVersion: "test" },
                  );
                const result = await transaction(...args);
                if (transactionCalls === 1) {
                  if (expireBeforeReadback) {
                    // A committed link is an idempotent readback, not a new
                    // admission. Its resolution deadline must not erase it.
                    const expiredDeadline = new Date(
                      (await databaseClock()).getTime() - 1_000,
                    );
                    await target.reviewRequestedIntent.update({
                      where: { requestId },
                      data: {
                        nextResolutionAt: null,
                        resolutionDeadlineAt: expiredDeadline,
                      },
                    });
                  }
                  throw lostAck;
                }
                return result;
              };
            }
            return Reflect.get(target, property, target);
          },
        }) as PrismaClient;
        const faultedStore = new PrismaReviewRequestedIntentStore(
          faultedPrisma,
        );

        await expect(
          faultedStore.linkAdmission(command),
        ).resolves.toMatchObject({
          status: ReviewRequestedTransitionStatus.Restored,
          intent: {
            state: ReviewRequestedIntentState.Dispatched,
            authorizationId: command.authorizationId,
            executionId: command.executionId,
            sourceRunId: command.sourceRunId,
            sourceRunAttempt: command.sourceRunAttempt,
          },
        });
        // The write was attempted once; only the locked read is retried
        // after its first transient P2028 failure.
        expect(transactionCalls).toBe(3);
        await expect(
          intentStore.findByRequestId(requestId),
        ).resolves.toMatchObject({
          state: ReviewRequestedIntentState.Dispatched,
          authorizationId: command.authorizationId,
          executionId: command.executionId,
          nextResolutionAt: null,
        });
      },
    );

    it("does not replay a rolled-back admission link after its resolution deadline expires", async () => {
      const harness = await createHarness();
      const intentStore =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const running = await prepareAndAdmit(harness, "intent-link-expired");
      const requestId = `request-link-expired-${randomUUID()}`;
      const dispatched = await dispatchQueuedRequest(
        intentStore,
        harness.scope,
        requestId,
        60_000,
      );
      const now = new Date();
      await intentStore.recordAdmissionDecision({
        requestId,
        expectedVersion: dispatched.version,
        changedLines: 100,
        maxChangedLines: 250_000,
        policySnapshotId: "hosted-review-size-v1:test",
        decisionHash: "7".repeat(64),
        verdict: ReviewRequestAdmissionState.Admitted,
        now,
      });

      // The first transaction evaluates and writes the admission link using
      // database time, then rolls back. The deadline expires before readback.
      const expiredDeadline = new Date(
        (await databaseClock()).getTime() - 1_000,
      );
      const command = {
        requestId,
        sourceRunId: dispatched.sourceRunId!,
        sourceRunAttempt: dispatched.sourceRunAttempt!,
        authorizationId: harness.authorizationId,
        executionId: running.snapshot.execution.executionId,
        revision: dispatched.revision,
        // Even a caller timestamp before expiry cannot establish a commit.
        now: new Date(expiredDeadline.getTime() - 1),
      };
      const lostAck = new Prisma.PrismaClientKnownRequestError(
        "transaction outcome unknown",
        { code: "P2028", clientVersion: "test" },
      );
      const rollback = new Error("fixture ambiguous admission rollback");
      let transactionCalls = 0;
      const faultedPrisma = new Proxy(prisma, {
        get(target, property) {
          if (property === "$transaction") {
            return async (...args: unknown[]) => {
              transactionCalls += 1;
              const transaction = target.$transaction.bind(
                target,
              ) as unknown as (
                operation: (
                  client: Prisma.TransactionClient,
                ) => Promise<unknown>,
                options?: unknown,
              ) => Promise<unknown>;
              if (transactionCalls === 1) {
                try {
                  await transaction(async (client) => {
                    const applied = await (
                      args[0] as (
                        client: Prisma.TransactionClient,
                      ) => Promise<unknown>
                    )(client);
                    expect(applied).toMatchObject({
                      status: ReviewRequestedTransitionStatus.Applied,
                      intent: { state: ReviewRequestedIntentState.Dispatched },
                    });
                    throw rollback;
                  }, args[1]);
                } catch (error) {
                  if (error !== rollback) throw error;
                }
                await target.reviewRequestedIntent.update({
                  where: { requestId },
                  data: {
                    nextResolutionAt: expiredDeadline,
                    resolutionDeadlineAt: expiredDeadline,
                  },
                });
                throw lostAck;
              }
              return transaction(
                args[0] as (
                  client: Prisma.TransactionClient,
                ) => Promise<unknown>,
                args[1],
              );
            };
          }
          return Reflect.get(target, property, target);
        },
      }) as PrismaClient;
      const faultedStore = new PrismaReviewRequestedIntentStore(faultedPrisma);

      await expect(faultedStore.linkAdmission(command)).rejects.toBe(lostAck);
      expect(transactionCalls).toBe(2);
      await expect(
        intentStore.findByRequestId(requestId),
      ).resolves.toMatchObject({
        state: ReviewRequestedIntentState.AwaitingAuthorization,
        authorizationId: null,
        executionId: null,
        nextResolutionAt: expiredDeadline,
        resolutionDeadlineAt: expiredDeadline,
      });
    });

    it.each([
      { label: "commit", shouldCommit: true },
      { label: "rollback", shouldCommit: false },
    ])(
      "waits for an in-flight admission-link transaction before reconciling P2028 ($label)",
      async ({ shouldCommit }) => {
        const harness = await createHarness();
        const intentStore =
          harness.requestedIntents as PrismaReviewRequestedIntentStore;
        const running = await prepareAndAdmit(harness, "intent-link-in-flight");
        const requestId = `request-link-in-flight-${randomUUID()}`;
        const dispatched = await dispatchQueuedRequest(
          intentStore,
          harness.scope,
          requestId,
          60_000,
        );
        const now = new Date();
        await intentStore.recordAdmissionDecision({
          requestId,
          expectedVersion: dispatched.version,
          changedLines: 100,
          maxChangedLines: 250_000,
          policySnapshotId: "hosted-review-size-v1:test",
          decisionHash: "7".repeat(64),
          verdict: ReviewRequestAdmissionState.Admitted,
          now,
        });
        const command = {
          requestId,
          sourceRunId: dispatched.sourceRunId!,
          sourceRunAttempt: dispatched.sourceRunAttempt!,
          authorizationId: harness.authorizationId,
          executionId: running.snapshot.execution.executionId,
          revision: dispatched.revision,
          now,
        };
        const lostAck = new Prisma.PrismaClientKnownRequestError(
          "transaction outcome unknown",
          { code: "P2028", clientVersion: "test" },
        );
        const rollbackError = new Error("fixture admission-link rollback");
        let transactionCalls = 0;
        let originalTransaction: Promise<unknown> | undefined;
        let enterOriginal!: () => void;
        const originalEntered = new Promise<void>((resolve) => {
          enterOriginal = resolve;
        });
        let releaseOriginal!: () => void;
        const originalHold = new Promise<void>((resolve) => {
          releaseOriginal = resolve;
        });
        let notifyReadback!: () => void;
        const readbackStarted = new Promise<void>((resolve) => {
          notifyReadback = resolve;
        });
        const faultedPrisma = new Proxy(prisma, {
          get(target, property) {
            if (property === "$transaction") {
              return async (...args: unknown[]) => {
                transactionCalls += 1;
                const transaction = target.$transaction.bind(
                  target,
                ) as unknown as (...input: unknown[]) => Promise<unknown>;
                if (transactionCalls === 1) {
                  const callback = args[0] as (
                    transaction: Prisma.TransactionClient,
                  ) => Promise<unknown>;
                  originalTransaction = transaction(
                    async (tx: Prisma.TransactionClient) => {
                      const result = await callback(tx);
                      // Hold the real row lock after the write, before COMMIT.
                      enterOriginal();
                      await originalHold;
                      if (!shouldCommit) throw rollbackError;
                      return result;
                    },
                    args[1],
                  );
                  void originalTransaction.catch(() => undefined);
                  await originalEntered;
                  // The caller sees an ambiguous outcome while PostgreSQL still
                  // owns the original transaction and its row lock.
                  throw lostAck;
                }
                if (transactionCalls === 2) notifyReadback();
                return transaction(...args);
              };
            }
            return Reflect.get(target, property, target);
          },
        }) as PrismaClient;
        const faultedStore = new PrismaReviewRequestedIntentStore(
          faultedPrisma,
        );
        const linking = faultedStore.linkAdmission(command).then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error }),
        );

        try {
          let readbackTimeout: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            readbackStarted,
            new Promise<never>((_resolve, reject) => {
              readbackTimeout = setTimeout(
                () => reject(new Error("intent_link_readback_did_not_start")),
                4_000,
              );
            }),
          ]).finally(() => clearTimeout(readbackTimeout));
          let waitingForIntentLock = false;
          for (let attempt = 0; attempt < 100; attempt += 1) {
            const [row] = await prisma.$queryRaw<Array<{ count: bigint }>>`
              SELECT count(*)::bigint AS count
              FROM pg_stat_activity
              WHERE datname = current_database()
                AND wait_event_type = 'Lock'
                AND query ILIKE '%ReviewRequestedIntent%'
                AND query ILIKE '%FOR UPDATE%'
            `;
            if ((row?.count ?? 0n) > 0n) {
              waitingForIntentLock = true;
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          expect(waitingForIntentLock).toBe(true);
        } finally {
          // Always let the original real transaction commit before fixture cleanup.
          releaseOriginal();
        }

        if (originalTransaction === undefined)
          throw new Error("intent_link_original_transaction_missing");
        if (shouldCommit)
          await expect(originalTransaction).resolves.toBeDefined();
        else await expect(originalTransaction).rejects.toBe(rollbackError);
        const outcome = await linking;
        if (shouldCommit) {
          expect(outcome).toMatchObject({
            ok: true,
            value: {
              status: ReviewRequestedTransitionStatus.Restored,
              intent: {
                state: ReviewRequestedIntentState.Dispatched,
                authorizationId: command.authorizationId,
                executionId: command.executionId,
                sourceRunId: command.sourceRunId,
                sourceRunAttempt: command.sourceRunAttempt,
              },
            },
          });
          await expect(
            intentStore.findByRequestId(requestId),
          ).resolves.toMatchObject({
            state: ReviewRequestedIntentState.Dispatched,
            authorizationId: command.authorizationId,
            executionId: command.executionId,
          });
        } else {
          expect(outcome).toEqual({ ok: false, error: lostAck });
          await expect(
            intentStore.findByRequestId(requestId),
          ).resolves.toMatchObject({
            state: ReviewRequestedIntentState.AwaitingAuthorization,
            authorizationId: null,
            executionId: null,
          });
        }
        expect(transactionCalls).toBe(2);
      },
      15_000,
    );

    it("propagates P2028 when no exact committed admission link can be read back", async () => {
      const harness = await createHarness();
      const intentStore =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const running = await prepareAndAdmit(harness, "intent-link-no-commit");
      const requestId = `request-link-no-commit-${randomUUID()}`;
      const dispatched = await dispatchQueuedRequest(
        intentStore,
        harness.scope,
        requestId,
        60_000,
      );
      const now = new Date();
      await intentStore.recordAdmissionDecision({
        requestId,
        expectedVersion: dispatched.version,
        changedLines: 100,
        maxChangedLines: 250_000,
        policySnapshotId: "hosted-review-size-v1:test",
        decisionHash: "7".repeat(64),
        verdict: ReviewRequestAdmissionState.Admitted,
        now,
      });
      const command = {
        requestId,
        sourceRunId: dispatched.sourceRunId!,
        sourceRunAttempt: dispatched.sourceRunAttempt!,
        authorizationId: harness.authorizationId,
        executionId: running.snapshot.execution.executionId,
        revision: dispatched.revision,
        now,
      };
      const lostAck = new Prisma.PrismaClientKnownRequestError(
        "transaction outcome unknown",
        { code: "P2028", clientVersion: "test" },
      );
      let transactionCalls = 0;
      const faultedPrisma = new Proxy(prisma, {
        get(target, property) {
          if (property === "$transaction") {
            return async (...args: unknown[]) => {
              transactionCalls += 1;
              if (transactionCalls === 1) throw lostAck;
              const transaction = target.$transaction.bind(
                target,
              ) as unknown as (...input: unknown[]) => Promise<unknown>;
              return transaction(...args);
            };
          }
          return Reflect.get(target, property, target);
        },
      }) as PrismaClient;
      const faultedStore = new PrismaReviewRequestedIntentStore(faultedPrisma);

      await expect(faultedStore.linkAdmission(command)).rejects.toBe(lostAck);
      expect(transactionCalls).toBe(2);
      await expect(
        intentStore.findByRequestId(requestId),
      ).resolves.toMatchObject({
        state: ReviewRequestedIntentState.AwaitingAuthorization,
        authorizationId: null,
        executionId: null,
      });
    });

    it("does not retry admission-link transactions on diagnostic-only or non-rollback errors", async () => {
      const harness = await createHarness();
      const intentStore =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const running = await prepareAndAdmit(harness, "intent-link-retry-proof");
      const requestId = `request-link-retry-proof-${randomUUID()}`;
      const dispatched = await dispatchQueuedRequest(
        intentStore,
        harness.scope,
        requestId,
        60_000,
      );
      const now = new Date();
      await intentStore.recordAdmissionDecision({
        requestId,
        expectedVersion: dispatched.version,
        changedLines: 100,
        maxChangedLines: 250_000,
        policySnapshotId: "hosted-review-size-v1:test",
        decisionHash: "7".repeat(64),
        verdict: ReviewRequestAdmissionState.Admitted,
        now,
      });
      const command = {
        requestId,
        sourceRunId: dispatched.sourceRunId!,
        sourceRunAttempt: dispatched.sourceRunAttempt!,
        authorizationId: harness.authorizationId,
        executionId: running.snapshot.execution.executionId,
        revision: dispatched.revision,
        now,
      };
      const diagnosticOnly = new Prisma.PrismaClientKnownRequestError(
        "serialization diagnostic 40001",
        {
          code: "P2010",
          clientVersion: "test",
          meta: { code: "23505" },
        },
      );
      const adapterConnectionFailure = Object.assign(
        new Error("adapter transaction connection lost"),
        {
          name: "DriverAdapterError",
          cause: {
            kind: "TransactionWriteConflict",
            originalCode: "08006",
          },
        },
      );
      const failures = [diagnosticOnly, adapterConnectionFailure];
      let transactionCalls = 0;
      const faultedPrisma = new Proxy(prisma, {
        get(target, property) {
          if (property === "$transaction") {
            return async () => {
              transactionCalls += 1;
              throw failures.shift();
            };
          }
          return Reflect.get(target, property, target);
        },
      }) as PrismaClient;
      const faultedStore = new PrismaReviewRequestedIntentStore(faultedPrisma);

      await expect(faultedStore.linkAdmission(command)).rejects.toBe(
        diagnosticOnly,
      );
      await expect(faultedStore.linkAdmission(command)).rejects.toBe(
        adapterConnectionFailure,
      );
      expect(transactionCalls).toBe(2);
      await expect(
        intentStore.findByRequestId(requestId),
      ).resolves.toMatchObject({
        state: ReviewRequestedIntentState.AwaitingAuthorization,
        authorizationId: null,
        executionId: null,
      });
    });

    it("prunes terminal requested intents only after retention expires", async () => {
      const harness = await createHarness();
      const intentStore =
        harness.requestedIntents as PrismaReviewRequestedIntentStore;
      const running = await prepareAndAdmit(harness, "intent-prune");
      const now = new Date();
      const requestId = `request-prune-${randomUUID()}`;
      const candidate = {
        ...harness.scope,
        requestId,
        revision: {
          baseSha: "a".repeat(40),
          mergeBaseSha: "b".repeat(40),
          headSha: "c".repeat(40),
          reviewRevisionHash: hash(1),
        },
        triggerKind: ReviewRequestedTriggerKind.ManualCommand,
        deliveryIdentityHash: hashFromText(`delivery-${requestId}`),
        canonicalRequestHash: hashFromText(`request-${requestId}`),
        notBefore: now,
        createdAt: now,
        retainUntil: new Date(now.getTime() + 60_000),
      } as const;
      await intentStore.registerIntent({ candidate });
      const claimed = await intentStore.claimIntent({
        requestId,
        claimId: `claim-${requestId}`,
        ownerIdHash: `owner-${requestId}`,
        now,
        claimUntil: new Date(now.getTime() + 30_000),
      });
      if (!("intent" in claimed) || !claimed.intent?.claim)
        throw new Error("fixture_claim_missing");
      const claim = claimed.intent.claim;
      await intentStore.beginSubmission({
        requestId,
        claimId: claim.claimId,
        ownerIdHash: claim.ownerIdHash,
        fencingToken: claim.fencingToken,
        now,
        nextResolutionAt: new Date(now.getTime() + 1_000),
        resolutionDeadlineAt: new Date(now.getTime() + 60_000),
      });
      const dispatched = await intentStore.recordDispatch({
        requestId,
        claimId: claim.claimId,
        ownerIdHash: claim.ownerIdHash,
        fencingToken: claim.fencingToken,
        sourceRunId: `run-${requestId}`,
        sourceRunAttempt: "1",
        now,
        nextResolutionAt: new Date(now.getTime() + 1_000),
        resolutionDeadlineAt: new Date(now.getTime() + 60_000),
      });
      if (!("intent" in dispatched) || !dispatched.intent)
        throw new Error("fixture_dispatch_missing");
      await intentStore.recordAdmissionDecision({
        requestId,
        expectedVersion: dispatched.intent.version,
        changedLines: 100,
        maxChangedLines: 250_000,
        policySnapshotId: "hosted-review-size-v1:test",
        decisionHash: "7".repeat(64),
        verdict: ReviewRequestAdmissionState.Admitted,
        now,
      });
      await intentStore.linkAdmission({
        requestId,
        sourceRunId: `run-${requestId}`,
        sourceRunAttempt: "1",
        authorizationId: harness.authorizationId,
        executionId: running.snapshot.execution.executionId,
        revision: candidate.revision,
        now,
      });

      await expect(
        intentStore.pruneRetainedIntents({ limit: 10 }),
      ).resolves.toBe(0);
      await prisma.reviewRequestedIntent.update({
        where: { requestId },
        data: { retainUntil: new Date(now.getTime() - 1_000) },
      });
      await expect(
        intentStore.pruneRetainedIntents({ limit: 10 }),
      ).resolves.toBe(1);
      await expect(intentStore.findByRequestId(requestId)).resolves.toBeNull();
    });
  });
} else {
  describe.skip("Prisma review execution PostgreSQL contracts", () => {
    it("requires REVIEW_ROUTER_PROVIDER_SCOPE_TEST_DATABASE_URL", () =>
      undefined);
  });
}

function finalizationCommand(
  harness: ReviewExecutionStoreContractHarness,
  snapshot: ReviewExecutionSnapshot,
  timing: { readonly now: Date; readonly publicationNotAfter: Date },
): FinalizeReviewExecutionCommand {
  const projectionEnvelopeJson = '{"findings":[]}';
  return {
    scope: harness.scope,
    executionId: snapshot.execution.executionId,
    expectedStreamVersion: snapshot.stream.version,
    expectedExecutionVersion: snapshot.execution.version,
    artifactId: `artifact-${randomUUID()}`,
    artifactHash: hash(11),
    projectionEnvelopeVersion: 1,
    projectionEnvelopeJson,
    projectionHash: hash(12),
    byteCount: new TextEncoder().encode(projectionEnvelopeJson).byteLength,
    findingCount: 0,
    lifecycleStateHash: hash(13),
    commandLedgerWatermark: 7n,
    projectionPolicyVersion: "projection-v1",
    publicationSafetyDecisionHash: hash(14),
    publicationNotAfter: timing.publicationNotAfter,
    permitEpoch: 1n,
    allowPartial: true,
    limits: {
      profileId: limitsProfileId,
      maxWorkSlots: 16,
      maxAttemptBudget: 4,
      maxProjectionBytes: 1_000_000,
      maxFindingCount: 1_000,
      maxLeaseDurationMs: 120_000,
      maxResultReportDurationMs: 180_000,
    },
    now: timing.now,
    retainUntil: new Date(timing.now.getTime() + 86_400_000),
  };
}

async function createHarness(
  pullRequestNumber = 42,
): Promise<ReviewExecutionStoreContractHarness> {
  const suffix = randomUUID();
  const workspaceId = `execution-workspace-${suffix}`;
  const repositoryConnectionId = `execution-repository-${suffix}`;
  const scmRepositoryIdentityId = `execution-scm-${suffix}`;
  const producerReleaseId = `execution-release-${suffix}`;
  const authorizationId = `execution-authorization-${suffix}`;
  const producerSchemaDigest = hashFromText(`schema-${suffix}`);
  currentWorkspaceIds.add(workspaceId);
  const now = new Date();

  // Current Prisma inserts deletion defaults added by 000127 even with an
  // id-only selection. This fixture intentionally stops at 000079.
  await prisma.$executeRaw`
    INSERT INTO "Workspace" ("id", "slug", "name", "updatedAt")
    VALUES (${workspaceId}, ${workspaceId}, ${workspaceId}, ${now})
  `;
  await prisma.scmRepositoryIdentity.create({
    data: {
      scmRepositoryIdentityId,
      provider: "github",
      normalizedSourceBaseUrl: "https://github.com",
      externalRepositoryId: `external-${suffix}`,
      createdAt: now,
    },
  });
  // This fixture stops at 000079; current Prisma create also inserts the
  // inventoryGeneration default added in 000091. Keep the INSERT historical.
  await prisma.$executeRaw`
    INSERT INTO "RepositoryConnection" (
      "id", "workspaceId", "provider", "sourceBaseUrl", "externalRepositoryId",
      "scmRepositoryIdentityId", "owner", "name", "fullName", "defaultBranch",
      "visibility", "updatedAt"
    ) VALUES (
      ${repositoryConnectionId}, ${workspaceId}, 'github'::"ScmProvider",
      ${"https://github.com"}, ${`external-${suffix}`}, ${scmRepositoryIdentityId},
      ${"reviewrouter-test"}, ${`execution-${suffix}`},
      ${`reviewrouter-test/execution-${suffix}`}, ${"main"},
      'private'::"RepositoryVisibility", ${now}
    )
  `;
  await prisma.scmRepositoryIdentity.update({
    where: { scmRepositoryIdentityId },
    data: {
      currentWorkspaceId: workspaceId,
      currentRepositoryConnectionId: repositoryConnectionId,
      boundAt: now,
    },
  });
  await prisma.producerRelease.create({
    // Later optional metadata is absent from this historical SQL079 database.
    omit: {
      agentProfilesJson: true,
      prDescriptionProfile: true,
      contextToolsProfile: true,
      lifecycleVerificationProfile: true,
      modelDispatchProfile: true,
      reviewerPlanProfile: true,
      findingPairProfile: true,
      relatedTargetProfile: true,
    },
    data: {
      producerReleaseId,
      distributionKind: "hosted_composite",
      actionCommitSha: hashFromText(`action-${suffix}`).slice(0, 40),
      runtimeCommitSha: hashFromText(`runtime-${suffix}`).slice(0, 40),
      wrapperEntrypointDigest: hashFromText(`wrapper-${suffix}`),
      runtimeEntrypointDigest: hashFromText(`entrypoint-${suffix}`),
      schemaDigest: producerSchemaDigest,
      capabilityProfile: "execution-contract",
      protocolLimitsProfileId: limitsProfileId,
      operationalSloProfileId: sloProfileId,
      state: "registered",
      registeredAt: now,
    },
  });
  await prisma.reviewRunAuthorization.create({
    omit: historicalAuthorizationOmit,
    data: {
      authorizationId,
      workspaceId,
      repositoryConnectionId,
      scmRepositoryIdentityId,
      pullRequestNumber,
      sourceRunId: `run-${suffix}`,
      sourceRunAttempt: "1",
      workflowIdentityHash: hash(0),
      baseSha: "a".repeat(40),
      mergeBaseSha: "b".repeat(40),
      headSha: "c".repeat(40),
      reviewRevisionHash: hash(1),
      trustDomain: "trusted_managed",
      producerReleaseId,
      selectedProtocolVersion: "review-action-v2",
      schemaDigest: producerSchemaDigest,
      protocolLimitsProfileId: limitsProfileId,
      operationalSloProfileId: sloProfileId,
      mutationEpoch: 1n,
      providerVoteLanes: [],
      authorizationSafetyDecisionHash: hash(2),
      protocolOfferHash: hash(3),
      oidcReplayKeyHash: hashFromText(`oidc-${suffix}`),
      tokenSigningKeyId: "contract-key",
      tokenIssuer: "reviewrouter-contract",
      tokenAudience: "review-run",
      state: "active",
      expiresAt: new Date(now.getTime() + 3_600_000),
      maxExpiresAt: new Date(now.getTime() + 7_200_000),
      createdAt: now,
    },
  });

  const executions = new PrismaReviewExecutionStore(prisma);
  const requestedIntents = new PrismaReviewRequestedIntentStore(prisma);
  return {
    executions,
    requestedIntents,
    scope: {
      workspaceId,
      repositoryConnectionId,
      scmRepositoryIdentityId,
      pullRequestNumber,
    },
    authorizationId,
    producerReleaseId,
    ensureObservation: async (input) => {
      await prisma.reviewEvidenceObservation.create({
        data: {
          observationId: input.observationId,
          workspaceId,
          repositoryConnectionId,
          scmRepositoryIdentityId,
          pullRequestNumber: 42,
          manifestKey: hash(4),
          providerInvocationKey: input.providerInvocationKey,
          providerVoteIdentityHash: input.providerVoteIdentityHash,
          manifestVersion: 1,
          providerKind: "codex",
          requestedModel: "gpt-contract",
          actualModel: "gpt-contract",
          providerRuntimeVersion: "contract-v1",
          taskKindSet: ["finding_discovery"],
          producerReleaseId,
          selectedProtocolVersion: "review-action-v2",
          trustedCapabilityProfile: "execution-contract",
          executionProfile: "prompt_only_envelope_v1",
          trustDomain: "trusted_managed",
          authorizationScopeHash: hash(5),
          sourceBaseSha: "a".repeat(40),
          sourceMergeBaseSha: "b".repeat(40),
          sourceHeadSha: "c".repeat(40),
          sourceReviewRevisionHash: hash(1),
          sourcePlanHash: hash(3),
          sourceExecutionId: input.executionId,
          sourceWorkSlotId: input.workSlotId,
          sourceAuthorizationId: authorizationId,
          evidenceWriteSafetyDecisionHash: hash(6),
          sourceRunId: `run-${suffix}`,
          sourceRunAttempt: "1",
          attemptId: input.attemptId,
          sourceLeaseId: input.leaseId,
          sourceFencingToken: input.fencingToken,
          payloadJson: {
            payloadVersion: 2,
            normalizedFindings: [],
            normalizedLifecycleRevalidations: [],
            safeUsage: {
              inputTokens: null,
              outputTokens: null,
              totalTokens: null,
            },
          },
          payloadHash: input.payloadHash,
          byteCount: 2,
          findingCount: 0,
          qualityFlagsJson: [],
          transportAttemptCount: 1,
          createdAt: input.createdAt,
          reuseExpiresAt: new Date(input.createdAt.getTime() + 60_000),
          retainUntil: new Date(input.createdAt.getTime() + 86_400_000),
        },
      });
    },
  };
}

async function createPullRequestHarness(
  base: ReviewExecutionStoreContractHarness,
  pullRequestNumber: number,
): Promise<ReviewExecutionStoreContractHarness> {
  const source = await prisma.reviewRunAuthorization.findUniqueOrThrow({
    omit: historicalAuthorizationOmit,
    where: { authorizationId: base.authorizationId },
  });
  const suffix = randomUUID();
  const authorizationId = `execution-authorization-${suffix}`;
  await prisma.reviewRunAuthorization.create({
    omit: historicalAuthorizationOmit,
    data: {
      ...source,
      authorizationId,
      pullRequestNumber,
      sourceRunId: `run-${suffix}`,
      oidcReplayKeyHash: hashFromText(`oidc-${suffix}`),
      createdAt: new Date(),
      renewedAt: null,
      revokedAt: null,
    } as Prisma.ReviewRunAuthorizationUncheckedCreateInput,
  });
  return {
    ...base,
    scope: { ...base.scope, pullRequestNumber },
    authorizationId,
  };
}

async function settleConcurrent<T>(
  promises: Iterable<PromiseLike<T>>,
): Promise<T[]> {
  const outcomes = await Promise.allSettled(promises);
  const failure = outcomes.find(
    (outcome): outcome is PromiseRejectedResult =>
      outcome.status === "rejected",
  );
  if (failure !== undefined) throw failure.reason;
  return outcomes.map(
    (outcome) => (outcome as PromiseFulfilledResult<T>).value,
  );
}

async function setProviderScopeConcurrency(activated: boolean): Promise<void> {
  await serializableFixtureUpdate(async (transaction) => {
    await setReleaseMigrationSessionAuthorization(transaction);
    if (activated) {
      await transaction.$queryRaw`
          SELECT public.reviewrouter_provider_scope_concurrency_activate()
        `;
    } else {
      await transaction.$queryRaw`
          SELECT public.reviewrouter_provider_scope_concurrency_close_for_rollback()
        `;
    }
  });
}

async function setReleaseMigrationSessionAuthorization(
  transaction: Prisma.TransactionClient,
): Promise<void> {
  await transaction.$executeRawUnsafe(
    "SET LOCAL SESSION AUTHORIZATION reviewrouter_release_migration",
  );
}

async function serializableFixtureUpdate(
  update: (transaction: Prisma.TransactionClient) => Promise<unknown>,
): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await prisma.$transaction(update, { isolationLevel: "Serializable" });
      return;
    } catch (error) {
      if (attempt === 3 || !isTransactionConflictError(error)) throw error;
    }
  }
}

async function restoreLegacyProviderVoteIndex(): Promise<void> {
  await prisma.$transaction(async (transaction) => {
    await transaction.$executeRawUnsafe(
      "SET LOCAL SESSION AUTHORIZATION reviewrouter_release_schema_owner",
    );
    await transaction.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "ReviewInvocationLeaseV2_one_active_provider_vote_lane"
      ON "ReviewInvocationLeaseV2" ("providerVoteIdentityHash")
      WHERE "state" = 'active' AND "purpose" = 'provider_execution'
    `);
  });
  await serializableFixtureUpdate(async (transaction) => {
    await setReleaseMigrationSessionAuthorization(transaction);
    await transaction.$queryRaw`
      SELECT public.reviewrouter_provider_scope_concurrency_verify_rollback()
    `;
  });
}

async function activeVoteLaneDuplicateCount(): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT count(*)::bigint AS count
    FROM (
      SELECT "providerVoteIdentityHash"
      FROM "ReviewInvocationLeaseV2"
      WHERE "purpose" = 'provider_execution' AND "state" = 'active'
      GROUP BY "providerVoteIdentityHash"
      HAVING count(*) > 1
    ) duplicate
  `;
  return Number(rows[0]?.count ?? 0n);
}

async function waitForCutoverSharedLockWaiter(
  priorWaiterCount: number,
): Promise<void> {
  for (let attempt = 1; attempt <= 1_000; attempt += 1) {
    if ((await cutoverSharedLockWaiterCount()) > priorWaiterCount) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error("flight observer did not wait on the fleet cutover lock");
}

async function cutoverSharedLockWaiterCount(): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT count(*)::bigint AS count
    FROM pg_locks
    WHERE locktype = 'advisory'
      AND database = (
        SELECT oid FROM pg_database WHERE datname = current_database()
      )
      AND classid = 1381126735
      AND objid = 1381192279
      AND mode = 'ShareLock'
      AND NOT granted
  `;
  return Number(rows[0]?.count ?? 0n);
}

async function seedSharedProfiles(): Promise<void> {
  const now = new Date();
  await prisma.reviewProtocolLimitsV2.upsert({
    where: { protocolLimitsProfileId: limitsProfileId },
    update: {},
    create: {
      protocolLimitsProfileId: limitsProfileId,
      limitsDigest: hashFromText(`limits-${randomUUID()}`),
      maxWorkSlots: 16,
      maxAttemptsPerSlot: 4,
      maxObservationBytes: 1_000_000,
      maxObservationFindings: 1_000,
      maxProjectionBytes: 1_000_000,
      maxProjectionFindings: 1_000,
      maxPublicationOperations: 100,
      maxPublicationChunks: 100,
      maxPublicationBodyBytes: 1_000_000,
      maxRequestBatchSize: 100,
      maxLeaseDurationMs: 120_000,
      maxResultReportDurationMs: 180_000,
      maxReconciliationDurationMs: 3_600_000,
      registeredAt: now,
    },
  });
  await prisma.reviewOperationalSloProfileV2.upsert({
    where: { operationalSloProfileId: sloProfileId },
    update: {},
    create: {
      operationalSloProfileId: sloProfileId,
      sloDigest: hashFromText(`slo-${randomUUID()}`),
      integrationEventDeliveryMs: 1_000,
      outboxClaimAgeMs: 1_000,
      missingCompletionProcessMs: 1_000,
      dueCompletionProcessMs: 1_000,
      publicationReconciliationMs: 1_000,
      v1DrainMs: 1_000,
      admissionMs: 1_000,
      pruningBacklogAgeMs: 1_000,
      ownerRefs: ["reviewrouter-test"],
      runbookRefs: ["reviewrouter-test"],
      registeredAt: now,
    },
  });
}

async function cleanupScope(workspaceId: string): Promise<void> {
  // Fixed contract execution IDs are reused on a fresh workspace in later runs.
  // Their finalized-event idempotency keys must leave with this owned fixture.
  await prisma.outboxEvent.deleteMany({ where: { workspaceId } });
  const executions = await prisma.reviewExecutionV2.findMany({
    where: { workspaceId },
    select: { executionId: true },
  });
  const executionIds = executions.map((entry) => entry.executionId);
  await prisma.reviewRequestedIntent.deleteMany({ where: { workspaceId } });
  if (executionIds.length > 0) {
    await prisma.reviewExecutionObservationRefV2.deleteMany({
      where: { executionId: { in: executionIds } },
    });
    await prisma.finalizedReviewProjectionArtifactV2.deleteMany({
      where: { executionId: { in: executionIds } },
    });
  }
  await prisma.reviewEvidenceObservation.deleteMany({ where: { workspaceId } });
  await prisma.reviewInvocationLeaseV2.deleteMany({ where: { workspaceId } });
  await prisma.reviewInvestigation.deleteMany({ where: { workspaceId } });
  await prisma.reviewInvocationLeaseTombstoneV2.deleteMany({
    where: {
      authorizationId: {
        startsWith: "execution-authorization-",
      },
    },
  });
  if (executionIds.length > 0) {
    await prisma.reviewExecutionWorkSlotV2.deleteMany({
      where: { executionId: { in: executionIds } },
    });
  }
  await prisma.reviewExecutionV2.deleteMany({ where: { workspaceId } });
  await prisma.reviewExecutionStreamV2.deleteMany({ where: { workspaceId } });
  const authorizations = await prisma.reviewRunAuthorization.findMany({
    where: { workspaceId },
    select: { producerReleaseId: true },
  });
  await prisma.reviewRunAuthorization.deleteMany({ where: { workspaceId } });
  await prisma.producerRelease.deleteMany({
    where: {
      producerReleaseId: {
        in: authorizations.map((entry) => entry.producerReleaseId),
      },
    },
  });
  const repository = await prisma.repositoryConnection.findFirst({
    where: { workspaceId },
    select: { id: true, scmRepositoryIdentityId: true },
  });
  if (repository !== null) {
    await prisma.scmRepositoryIdentity.updateMany({
      where: {
        scmRepositoryIdentityId: repository.scmRepositoryIdentityId ?? "",
      },
      data: {
        currentWorkspaceId: null,
        currentRepositoryConnectionId: null,
        unboundAt: new Date(),
      },
    });
    await prisma.repositoryConnection.delete({
      where: { id: repository.id },
      select: { id: true },
    });
    if (repository.scmRepositoryIdentityId !== null) {
      await prisma.scmRepositoryIdentity.delete({
        where: { scmRepositoryIdentityId: repository.scmRepositoryIdentityId },
      });
    }
  }
  await prisma.workspace.delete({
    where: { id: workspaceId },
    select: { id: true },
  });
}

function hash(index: number): string {
  return "0123456789abcdef"[index % 16]!.repeat(64);
}

function hashFromText(value: string): string {
  return Buffer.from(value).toString("hex").slice(0, 64).padEnd(64, "0");
}

async function waitForRegistrationCompareAndSet(
  signal: Promise<void>,
  registration: ReturnType<PrismaReviewRequestedIntentStore["registerIntent"]>,
) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      signal.then(() => ({ status: "compare_and_set" as const })),
      registration.then((result) => ({
        status: "completed" as const,
        result,
      })),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () =>
            reject(
              new Error("registration did not reach supersede compare-and-set"),
            ),
          5_000,
        );
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}
