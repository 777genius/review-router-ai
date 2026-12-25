import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { createPrismaClient } from "../../packages/platform/db/src/index.js";
import { PrismaProviderAccountRepository } from "../../packages/features/provider-accounts/src/index.js";
import {
  parseReviewConfigurationStrict,
  saveReviewConfiguration,
} from "../../packages/features/review-config/src/index.js";
import { PrismaReviewConfigurationRepository } from "../../packages/features/review-config/src/composition/index.js";
import {
  systemPolicyWriteFixture,
  workspacePolicyFixture,
} from "../../packages/features/review-config/src/tests/current-policy-fixture.js";
import {
  ReviewEvidenceCommitResultStatus,
  ReviewEvidenceLookupResultStatus,
  ReviewExecutionMutationResultStatus,
  ReviewInvocationLeaseResultStatus,
} from "../../packages/protocol-review-action-v2/src/index.js";
import { parseReviewRunRuntimeSnapshot } from "../../packages/features/review-run-control/src/index.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  reviewStatisticsSettledEventType,
  reviewStatisticsSettledEventVersion,
} from "../../packages/features/review-statistics/src/index.js";
import { createReviewStatisticsFeature } from "../../packages/features/review-statistics/src/composition/index.js";
import { createReviewHistoryFeature } from "../../packages/features/review-history/src/composition/index.js";
import { createReviewStatisticsSettledHandler } from "../../apps/worker/src/review-statistics-worker-runtime.js";
import { formatGithubProgressComment } from "../../packages/features/review-progress/src/index.js";
import { parseSnapshot } from "../../apps/worker/src/review-progress-snapshot-policy.js";
import { PrismaReviewProgressPublicationStore } from "../../apps/worker/src/review-progress-store.js";
import { reserveInstallationBudgetMutation } from "../../apps/worker/src/review-progress-installation-budget.js";
import {
  reviewExecutionFinalizedEventType,
  reviewExecutionFinalizedEventVersion,
} from "../../apps/worker/src/review-v2-worker-runtime.js";
import {
  createReviewActionV2E2EHarness,
  resetReviewActionV2E2EDatabase,
  type ReviewActionV2E2EHarness,
} from "./support/review-action-v2-e2e-harness.js";

const databaseUrl = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const discoveryGatewayProfile = "discovery-lifecycle-e2e";
const discoveryGatewayModel = "gpt-5-codex";
const enabled = process.env.REVIEW_ROUTER_REVIEW_V2_E2E === "1";
if (enabled && !databaseUrl) {
  throw new Error(
    "REVIEW_ROUTER_TEST_DATABASE_URL is required for review-v2:e2e",
  );
}
const describeWithDatabase = databaseUrl && enabled ? describe : describe.skip;

describeWithDatabase.sequential(
  "Review Action v2 production PostgreSQL E2E and fault recovery",
  () => {
    let harness: ReviewActionV2E2EHarness | null = null;

    beforeEach(async () => {
      await resetReviewActionV2E2EDatabase(databaseUrl!);
      harness = await createReviewActionV2E2EHarness(databaseUrl!);
    });

    afterEach(async () => {
      await harness?.close();
      harness = null;
      await resetReviewActionV2E2EDatabase(databaseUrl!);
    });

    it("publishes discovery with captured lifecycle capability before resolution history activation", async () => {
      await harness?.close();
      harness = null;
      await resetReviewActionV2E2EDatabase(databaseUrl!);
      harness = await createReviewActionV2E2EHarness(databaseUrl!, {
        modelTransport: "account_gateway",
        repositoryProviderSelection: "none",
        lifecycleVerificationProfile: true,
        environmentOverrides: {
          REVIEW_ROUTER_ACCOUNT_GATEWAY_RELAY_ENABLED: "1",
          REVIEW_ROUTER_ACCOUNT_GATEWAY_ORIGIN:
            "https://gateway.reviewrouter.e2e",
          REVIEW_ROUTER_ACCOUNT_GATEWAY_CONTROL_ORIGIN:
            "https://gateway.reviewrouter.e2e",
          REVIEW_ROUTER_ACCOUNT_GATEWAY_RUN_CONTROL_BEARER:
            "discovery-lifecycle-e2e-control-token",
          REVIEW_ROUTER_ACCOUNT_GATEWAY_POLICY: JSON.stringify({
            profiles: [
              {
                profileRef: discoveryGatewayProfile,
                limits: {
                  requests: 9,
                  concurrency: 1,
                  requestBytes: 98304,
                  outputBytes: 32768,
                  tokens: 4096,
                },
              },
            ],
          }),
          REVIEW_ROUTER_ACCOUNT_GATEWAY_RELAY_POLICY: JSON.stringify({
            profiles: [
              {
                profile: {
                  profileId: discoveryGatewayProfile,
                  protocol: "openai-responses",
                  modelIds: [discoveryGatewayModel],
                  authKinds: ["api_key"],
                },
                outputTokens: 4096,
              },
            ],
            ingressBytes: 98304,
            requestTimeoutMs: 60000,
            waitBudgetMs: 0,
            maxWaits: 0,
            maxSessions: 4,
            maxInFlight: 4,
          }),
        },
      });
      const fixture = requiredHarness(harness);
      await selectSavedDiscoveryGateway(fixture);
      const flow = await fixture.createCommittedFlow();
      const authorization =
        await fixture.prisma.reviewRunAuthorization.findUniqueOrThrow({
          where: { authorizationId: flow.authorizationId },
          select: { runtimeSnapshotCanonicalJson: true },
        });
      expect(
        parseReviewRunRuntimeSnapshot(
          authorization.runtimeSnapshotCanonicalJson,
        )?.lifecycleVerificationCapability,
      ).toMatchObject({
        modelTransport: "account_gateway",
        model: discoveryGatewayModel,
      });
      await expect(
        fixture.prisma.repositoryConnection.findUniqueOrThrow({
          where: { id: fixture.repositoryConnectionId },
          select: {
            lifecycleResolutionMode: true,
            lifecycleResolutionActivatedAt: true,
            lifecycleResolutionActivationVersion: true,
          },
        }),
      ).resolves.toEqual({
        lifecycleResolutionMode: "legacy_open",
        lifecycleResolutionActivatedAt: null,
        lifecycleResolutionActivationVersion: 0,
      });

      const finalized = await fixture.finalize(flow);
      expect(finalized.result.status).toBe(
        ReviewExecutionMutationResultStatus.Applied,
      );
      await expect(fixture.processFinalizedOutbox()).resolves.toMatchObject({
        processed: 1,
        deadLettered: 0,
      });
      await fixture.runWorkerUntilSettled();

      await expectTerminalSuccess(fixture, flow.executionId);
      await expectSnapshot(fixture, flow.executionId, true);
      expect(fixture.fakeGitHub.comments).toHaveLength(1);
      expect(fixture.fakeGitHub.checkRuns).toHaveLength(1);
      const publication =
        await fixture.prisma.reviewPublicationAttemptV2.findFirstOrThrow({
          where: { executionId: flow.executionId },
          select: { publicationAttemptId: true },
        });
      await expect(
        fixture.prisma.reviewPublicationOperationV2.findMany({
          where: { publicationAttemptId: publication.publicationAttemptId },
          select: { publicationKind: true, state: true },
          orderBy: { publicationKind: "asc" },
        }),
      ).resolves.toEqual([
        { publicationKind: "summary", state: "completed" },
        { publicationKind: "managed_check", state: "completed" },
      ]);
      await expect(
        fixture.prisma.reviewPublicationReceiptV2.count({
          where: {
            publicationAttemptId: publication.publicationAttemptId,
            status: "succeeded",
          },
        }),
      ).resolves.toBe(2);
    }, 60_000);

    it("adopts a committed observation after provider restart without another semantic attempt", async () => {
      const fixture = requiredHarness(harness);
      const flow = await fixture.createCommittedFlow({ attachSlotCount: 0 });

      const released = await fixture.releaseProviderLease(flow);
      expect(released.result.status).toBe(
        ReviewInvocationLeaseResultStatus.Applied,
      );
      await expect(
        fixture.prisma.reviewInvocationLeaseV2.findUniqueOrThrow({
          where: { leaseId: flow.leaseId },
          select: { state: true },
        }),
      ).resolves.toEqual({ state: "released" });

      const replay = await fixture.replayCommit(flow);
      expect(replay.result.status).toBe(
        ReviewEvidenceCommitResultStatus.Idempotent,
      );
      expect(replay.result.observationId).toBe(flow.observationId);

      const lookup = await fixture.lookup(flow);
      expect(lookup.result).toMatchObject({
        status: ReviewEvidenceLookupResultStatus.Shadow,
        observationId: flow.observationId,
        payloadHash: flow.payloadHash,
      });
      const adopted = await fixture.adoptCommittedObservation(flow);
      expect(adopted.response.result.status).toBe(
        ReviewExecutionMutationResultStatus.Applied,
      );
      expect(
        JSON.parse(
          requiredString(adopted.response.result.observationFactsCanonicalJson),
        ),
      ).toMatchObject({ observationId: flow.observationId });

      const adoptionReplay = await fixture.replayObservationAdoption(
        adopted.request,
      );
      expect(adoptionReplay.result.status).toBe(
        ReviewExecutionMutationResultStatus.Restored,
      );
      await expectAdoptedExactlyOnce(fixture, flow);

      const finalized = await fixture.finalize(flow);
      expect(finalized.result.status).toBe(
        ReviewExecutionMutationResultStatus.Applied,
      );
      await expect(fixture.processFinalizedOutbox()).resolves.toMatchObject({
        processed: 1,
        deadLettered: 0,
      });
      await fixture.runWorkerUntilSettled();

      await expectTerminalSuccess(fixture, flow.executionId);
      await expectSnapshot(fixture, flow.executionId, true);
      expect(fixture.fakeGitHub.comments).toHaveLength(1);
      expect(fixture.fakeGitHub.checkRuns).toHaveLength(1);

      // Drain the actual accepted settlement separately from finalized-only
      // dispatch, using the genuine registered statistics projector.
      const settlementEvent = await fixture.prisma.outboxEvent.findFirstOrThrow(
        {
          where: {
            workspaceId: fixture.workspaceId,
            aggregateId: flow.executionId,
            type: reviewStatisticsSettledEventType,
            version: reviewStatisticsSettledEventVersion,
          },
        },
      );
      expect(settlementEvent.status).toBe("pending");
      expect(settlementEvent.payload).toMatchObject({
        executionId: flow.executionId,
        repositoryConnectionId: fixture.repositoryConnectionId,
        issues: [], // The real finalized all-clear fixture has no occurrences.
      });
      const statistics = await createReviewStatisticsFeature({
        prisma: fixture.prisma,
      });
      await expect(
        fixture.processFinalizedOutbox({
          handlers: [
            createReviewStatisticsSettledHandler(statistics.projector),
          ],
        }),
      ).resolves.toMatchObject({ processed: 1, deadLettered: 0 });
      await expect(
        fixture.prisma.outboxEvent.findUniqueOrThrow({
          where: { id: settlementEvent.id },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: "processed" });
      const actorId = `${fixture.prefix}-statistics-reader`;
      await fixture.prisma.user.create({
        data: {
          id: actorId,
          memberships: {
            create: { workspaceId: fixture.workspaceId, role: "member" },
          },
        },
      });
      try {
        const report = await statistics.reader.readReport({
          actorId,
          workspaceId: fixture.workspaceId,
          filter: { days: 7, severity: "all" },
        });
        expect(report.totals).toEqual({
          reviews: 1,
          pullRequestsReviewed: 1,
          issuesCaught: 0,
          repositoriesWithIssues: 0,
        });
        await expect(
          statistics.reader.readIssues({
            actorId,
            workspaceId: fixture.workspaceId,
            from: report.period.from,
            to: report.period.to,
            severity: "all",
          }),
        ).resolves.toEqual({ items: [], nextCursor: null });
      } finally {
        await fixture.prisma.workspaceMember.deleteMany({
          where: { workspaceId: fixture.workspaceId, userId: actorId },
        });
        await fixture.prisma.user.delete({ where: { id: actorId } });
      }
    }, 60_000);

    it("adopts accepted evidence after the sole attempt is exhausted and advances progress atomically", async () => {
      const fixture = requiredHarness(harness);
      const flow = await fixture.createCommittedFlow({
        attachSlotCount: 0,
        attemptBudget: 1,
      });
      const released = await fixture.releaseProviderLease(flow);
      expect(released.result.status).toBe(
        ReviewInvocationLeaseResultStatus.Applied,
      );
      const originalLease =
        await fixture.prisma.reviewInvocationLeaseV2.findUniqueOrThrow({
          where: { leaseId: flow.leaseId },
        });
      expect(originalLease.state).toBe("released");
      await expect(
        fixture.prisma.reviewExecutionWorkSlotV2.findUniqueOrThrow({
          where: {
            executionId_workSlotId: {
              executionId: flow.executionId,
              workSlotId: flow.workSlotId,
            },
          },
        }),
      ).resolves.toMatchObject({
        state: "exhausted",
        attemptBudget: 1,
        nextAttemptOrdinal: 2,
        activeLeaseId: null,
        acceptedObservationRefId: null,
      });
      const before =
        await fixture.prisma.reviewExecutionProgressV1.findUniqueOrThrow({
          where: { executionId: flow.executionId },
        });
      expect(before).toMatchObject({
        requiredTotal: 1,
        requiredSatisfied: 0,
        requiredExhausted: 1,
        recoveredUnits: 0,
        snapshotJson: {
          phase: "reviewing",
          terminal: "none",
          counts: {
            completed: 0,
            exhausted: 1,
            requiredCompleted: 0,
            requiredExhausted: 1,
            recovered: 0,
          },
        },
      });
      expect((await fixture.lookup(flow)).result).toMatchObject({
        status: ReviewEvidenceLookupResultStatus.Shadow,
        observationId: flow.observationId,
        payloadHash: flow.payloadHash,
      });
      const adopted = await fixture.adoptCommittedObservation(flow);
      expect(adopted.response.result.status).toBe(
        ReviewExecutionMutationResultStatus.Applied,
      );
      await expectAdoptedExactlyOnce(fixture, flow);
      const after =
        await fixture.prisma.reviewExecutionProgressV1.findUniqueOrThrow({
          where: { executionId: flow.executionId },
        });
      expect(after).toMatchObject({
        generation: before.generation,
        sourceExecutionVersion: before.sourceExecutionVersion + 1n,
        desiredVersion: before.desiredVersion + 1n,
        requiredTotal: 1,
        requiredSatisfied: 1,
        requiredExhausted: 0,
        recoveredUnits: 0,
        snapshotJson: {
          phase: "reviewing",
          terminal: "none",
          counts: {
            completed: 1,
            exhausted: 0,
            requiredCompleted: 1,
            requiredExhausted: 0,
            recovered: 0,
          },
        },
      });
      expect(
        (await fixture.replayObservationAdoption(adopted.request)).result
          .status,
      ).toBe(ReviewExecutionMutationResultStatus.Restored);
      await expectAdoptedExactlyOnce(fixture, flow);
      await expect(
        fixture.prisma.reviewExecutionProgressV1.findUniqueOrThrow({
          where: { executionId: flow.executionId },
        }),
      ).resolves.toEqual(after);
      await expect(
        fixture.prisma.reviewInvocationLeaseV2.findUniqueOrThrow({
          where: { leaseId: flow.leaseId },
        }),
      ).resolves.toEqual(originalLease);
    }, 60_000);

    it("takes over expired outbox and publication claims with monotonic fencing", async () => {
      const fixture = requiredHarness(harness);
      const flow = await fixture.createCommittedFlow();
      await fixture.finalize(flow);
      await fixture.forceStaleOutboxClaim();

      await expect(
        fixture.processFinalizedOutbox({ takeoverEnabled: true }),
      ).resolves.toMatchObject({
        recoveredStale: 1,
        processed: 1,
        staleClaims: 0,
      });
      const abandoned = await fixture.forceStalePublicationClaim();
      await fixture.runWorkerUntilSettled();

      const claims = await fixture.prisma.reviewPublicationClaimTermV2.findMany(
        {
          where: { publicationAttemptId: abandoned.publicationAttemptId },
          orderBy: { fencingToken: "asc" },
          select: { claimId: true, fencingToken: true, state: true },
        },
      );
      expect(claims).toHaveLength(2);
      expect(claims[0]).toEqual({
        claimId: abandoned.claimId,
        fencingToken: abandoned.fencingToken,
        state: "expired",
      });
      expect(claims[1]!.fencingToken > abandoned.fencingToken).toBe(true);
      await expectTerminalSuccess(fixture, flow.executionId);
      await expectSnapshot(fixture, flow.executionId, true);
    }, 60_000);

    it("rejects every SCM mutation when the persisted current head moves", async () => {
      const fixture = requiredHarness(harness);
      const flow = await fixture.createCommittedFlow();
      await fixture.finalize(flow);
      await fixture.processFinalizedOutbox();
      await fixture.movePersistedCurrentRevision({
        headSha: "f".repeat(40),
        reviewRevisionHash: hash("moved-review-revision"),
      });

      await fixture.runWorkerUntilSettled();

      const publication =
        await fixture.prisma.reviewPublicationAttemptV2.findFirstOrThrow({
          where: { executionId: flow.executionId },
        });
      expect(publication.state).toBe("terminal");
      expect(publication.terminalOutcome).toBe("superseded_no_effect");
      expect(fixture.fakeGitHub.comments).toHaveLength(0);
      expect(fixture.fakeGitHub.checkRuns).toHaveLength(0);
      await expectSnapshot(fixture, flow.executionId, false);
    }, 60_000);

    it("fails closed on a live SCM revision race while persisted current revision stays unchanged", async () => {
      const fixture = requiredHarness(harness);
      const flow = await fixture.createCommittedFlow();
      await fixture.finalize(flow);
      await fixture.processFinalizedOutbox();
      const persistedBefore = await fixture.readPersistedCurrentRevision();
      fixture.setRevision({
        baseSha: persistedBefore.baseSha,
        mergeBaseSha: persistedBefore.mergeBaseSha,
        headSha: "f".repeat(40),
      });

      await fixture.runWorkerUntilSettled();

      await expect(
        fixture.prisma.reviewPublicationAttemptV2.findFirstOrThrow({
          where: { executionId: flow.executionId },
          select: { state: true, terminalOutcome: true },
        }),
      ).resolves.toEqual({
        state: "terminal",
        terminalOutcome: "superseded_no_effect",
      });
      await expect(fixture.readPersistedCurrentRevision()).resolves.toEqual(
        persistedBefore,
      );
      expect(fixture.fakeGitHub.comments).toHaveLength(0);
      expect(fixture.fakeGitHub.checkRuns).toHaveLength(0);
      await expectSnapshot(fixture, flow.executionId, false);
    }, 60_000);

    it("recovers a permanently dead-lettered finalized event and resumes the same process", async () => {
      const fixture = requiredHarness(harness);
      const flow = await fixture.createCommittedFlow();
      await fixture.finalize(flow);

      await fixture.deadLetterAndRecoverFinalizedEvent();
      await fixture.runWorkerUntilSettled();

      const event = await fixture.prisma.outboxEvent.findFirstOrThrow({
        where: {
          workspaceId: fixture.workspaceId,
          aggregateId: flow.executionId,
          type: reviewExecutionFinalizedEventType,
          version: reviewExecutionFinalizedEventVersion,
        },
      });
      expect(event.status).toBe("processed");
      await expectTerminalSuccess(fixture, flow.executionId);
      await expectSnapshot(fixture, flow.executionId, true);
    }, 60_000);

    it("publishes only the partial summary and never commits a reusable snapshot", async () => {
      const fixture = requiredHarness(harness);
      const flow = await fixture.createCommittedFlow({
        slotCount: 2,
        attachSlotCount: 1,
      });
      await fixture.finalize(flow, { allowPartial: true });
      await fixture.processFinalizedOutbox();
      await fixture.runWorkerUntilSettled();

      const artifact =
        await fixture.prisma.finalizedReviewProjectionArtifactV2.findUniqueOrThrow(
          { where: { executionId: flow.executionId } },
        );
      const process =
        await fixture.prisma.reviewCompletionProcess.findUniqueOrThrow({
          where: { executionId: flow.executionId },
        });
      expect(artifact.coverageState).toBe("partial");
      expect(process.state).toBe("blocked_partial");
      expect(fixture.fakeGitHub.comments).toHaveLength(1);
      expect(fixture.fakeGitHub.comments[0]?.body).toContain(
        "## Review incomplete - 0 preliminary findings preserved ⚠️",
      );
      expect(fixture.fakeGitHub.comments[0]?.body).toContain(
        "No preliminary findings were preserved",
      );
      expect(fixture.fakeGitHub.comments[0]?.body).toContain("Partial review");
      expect(fixture.fakeGitHub.checkRuns).toHaveLength(0);
      await expect(
        fixture.prisma.reviewPublicationAttemptV2.findFirstOrThrow({
          where: { executionId: flow.executionId },
          select: { state: true, terminalOutcome: true },
        }),
      ).resolves.toEqual({ state: "terminal", terminalOutcome: "succeeded" });
      await expectSnapshot(fixture, flow.executionId, false);
    }, 60_000);

    it("bounds and completes paginated marker reconciliation before creating one canonical summary", async () => {
      const fixture = requiredHarness(harness);
      fixture.fakeGitHub.seedForeignComments(100);
      const flow = await fixture.createCommittedFlow();
      await fixture.finalize(flow);
      await fixture.processFinalizedOutbox();
      await fixture.runWorkerUntilSettled();

      // Two pages each for the marker inventory before and after the write,
      // plus two for the sticky-summary lookup.
      expect(fixture.fakeGitHub.countCalls("GET", `/issues/42/comments`)).toBe(
        6,
      );
      expect(
        fixture.fakeGitHub.comments.filter(
          (comment) => comment.user.login === "reviewrouter-e2e[bot]",
        ),
      ).toHaveLength(1);
      await expectTerminalSuccess(fixture, flow.executionId);
    }, 60_000);

    it("rewrites the existing summary comment for a new revision instead of adding one", async () => {
      const fixture = requiredHarness(harness);
      const olderRun = fixture.fakeGitHub.seedAppComment(
        `Older run\n\n<!-- reviewrouter:summary:v2:${hash("older-revision")} -->`,
      );
      const newerRun = fixture.fakeGitHub.seedAppComment(
        `Newer run\n\n<!-- reviewrouter:summary:v2:${hash("newer-revision")} -->`,
      );
      const flow = await fixture.createCommittedFlow();
      await fixture.finalize(flow);
      await fixture.processFinalizedOutbox();
      await fixture.runWorkerUntilSettled();

      const appComments = fixture.fakeGitHub.comments.filter(
        (comment) => comment.user.login === "reviewrouter-e2e[bot]",
      );
      expect(appComments.map((comment) => comment.id)).toEqual([
        olderRun,
        newerRun,
      ]);
      expect(appComments[0]?.body).toContain("Older run");
      expect(appComments[1]?.body).toContain(
        `reviewrouter:summary:v2:${flow.reviewRevisionHash}`,
      );
      expect(appComments[1]?.body).not.toContain("Newer run");
      await expectTerminalSuccess(fixture, flow.executionId);
    }, 60_000);

    it("resets retained progress and installation cooldown before a new fixture publishes", async () => {
      const previous = requiredHarness(harness);
      const previousFlow = await previous.createCommittedFlow({
        slotCount: 3,
        attachSlotCount: 0,
      });
      await previous.setProgressFixture({
        executionId: previousFlow.executionId,
        completed: 1,
      });
      await previous.makeProgressDue();
      const repository =
        await previous.prisma.repositoryConnection.findUniqueOrThrow({
          where: { id: previous.repositoryConnectionId },
          select: { installation: { select: { githubInstallationId: true } } },
        });
      if (!repository.installation)
        throw new Error("review_v2_e2e_installation_missing");
      const githubInstallationId = repository.installation.githubInstallationId;
      const now = new Date();
      const cooldownUntil = new Date(now.getTime() + 60_000);
      const budget = {
        nextMutationAt: cooldownUntil,
        cooldownUntil,
        updatedAt: now,
      };
      await previous.prisma.reviewProgressInstallationBudgetV1.upsert({
        where: { githubInstallationId },
        create: { githubInstallationId, ...budget },
        update: budget,
      });
      await expect(
        previous.prisma.reviewExecutionProgressV1.count({
          where: { executionId: previousFlow.executionId },
        }),
      ).resolves.toBe(1);
      await expect(
        previous.prisma.reviewProgressPublicationV1.count({
          where: { workspaceId: previous.workspaceId },
        }),
      ).resolves.toBe(1);
      await previous.close();
      harness = null;
      await resetReviewActionV2E2EDatabase(databaseUrl!);

      const probe = createPrismaClient({
        databaseUrl: databaseUrl!,
        poolMax: 2,
      });
      try {
        await expect(
          probe.reviewExecutionProgressV1.count({
            where: { executionId: previousFlow.executionId },
          }),
        ).resolves.toBe(0);
        await expect(
          probe.reviewProgressPublicationV1.count({
            where: { workspaceId: previous.workspaceId },
          }),
        ).resolves.toBe(0);
        await expect(
          probe.reviewProgressInstallationBudgetV1.findUnique({
            where: { githubInstallationId },
          }),
        ).resolves.toBeNull();
      } finally {
        await probe.$disconnect();
      }

      harness = await createReviewActionV2E2EHarness(databaseUrl!);
      const current = requiredHarness(harness);
      const currentFlow = await current.createCommittedFlow({
        slotCount: 3,
        attachSlotCount: 0,
      });
      await current.setProgressFixture({
        executionId: currentFlow.executionId,
        completed: 1,
      });
      await current.makeProgressDue();
      await expect(current.publishProgress()).resolves.toEqual({
        claimed: 1,
        published: 1,
        deferred: 0,
        suppressed: 0,
        failed: 0,
      });
      expect(progressComments(current)).toHaveLength(1);
    }, 60_000);

    it.each([
      {
        half: "lower",
        insertedFraction: "100",
        lockedFraction: "400",
        seedAdvanceMs: 0,
      },
      {
        half: "upper",
        insertedFraction: "600",
        lockedFraction: "900",
        seedAdvanceMs: 1,
      },
    ])(
      "reserves a fresh installation budget in the $half half of a millisecond",
      async ({ insertedFraction, lockedFraction, seedAdvanceMs }) => {
        const fixture = requiredHarness(harness);
        const flow = await fixture.createCommittedFlow({
          slotCount: 3,
          attachSlotCount: 0,
        });
        await fixture.setProgressFixture({
          executionId: flow.executionId,
          completed: 1,
        });
        await fixture.makeProgressDue();
        const expectedLockedAt = new Date(
          Math.floor(Date.now() / 1_000) * 1_000 + 1_123,
        );
        const millisecond = expectedLockedAt.toISOString().slice(0, -1);
        const clock = {
          insertedAt: `${millisecond}${insertedFraction}Z`,
          lockedAt: `${millisecond}${lockedFraction}Z`,
        };
        const store = new PrismaReviewProgressPublicationStore(fixture.prisma);
        const publication = await store.claimNext({
          ownerIdHash: hash("review-v2-budget-precision"),
          now: expectedLockedAt,
          claimDurationMs: 25_000,
        });
        if (!publication || "deferred" in publication)
          throw new Error("review_v2_e2e_precision_claim_missing");
        expect(publication.executionId).toBe(flow.executionId);
        const githubInstallationId =
          publication.repository.githubInstallationId;
        const nextMutationAt = new Date(expectedLockedAt.getTime() + 1_000);

        await fixture.prisma.$transaction(
          async (transaction) => {
            // This case owns a fresh budget, independent of earlier setup work.
            await transaction.reviewProgressInstallationBudgetV1.deleteMany({
              where: { githubInstallationId },
            });
            await expect(
              transaction.reviewProgressInstallationBudgetV1.findUnique({
                where: { githubInstallationId },
              }),
            ).resolves.toBeNull();
            // PostgreSQL and Prisma, not a Date mock, establish this boundary.
            const [precision] = await transaction.$queryRaw<
              Array<{ roundedSeed: Date; decodedLock: Date }>
            >`
              SELECT
                (${clock.insertedAt}::timestamptz AT TIME ZONE 'UTC')::timestamp(3) AS "roundedSeed",
                ${clock.lockedAt}::timestamptz AS "decodedLock"
            `;
            if (!precision)
              throw new Error("review_v2_e2e_precision_control_missing");
            expect(precision.decodedLock).toEqual(expectedLockedAt);
            expect(precision.roundedSeed).toEqual(
              new Date(expectedLockedAt.getTime() + seedAdvanceMs),
            );
            expect(precision.roundedSeed > precision.decodedLock).toBe(
              seedAdvanceMs === 1,
            );

            const observed = { insertions: 0, lockedReads: 0 };
            const timed = withBudgetDatabaseClock(transaction, clock, observed);
            const input = {
              publication,
              now: expectedLockedAt,
              minimumIntervalMs: 1_000,
            };
            await expect(
              reserveInstallationBudgetMutation(timed, input),
            ).resolves.toEqual({ allowed: true });
            expect(observed).toEqual({ insertions: 1, lockedReads: 1 });
            await expect(
              transaction.reviewProgressInstallationBudgetV1.findUniqueOrThrow({
                where: { githubInstallationId },
                select: {
                  nextMutationAt: true,
                  cooldownUntil: true,
                  updatedAt: true,
                },
              }),
            ).resolves.toEqual({
              nextMutationAt,
              cooldownUntil: null,
              updatedAt: expectedLockedAt,
            });
            await expect(
              reserveInstallationBudgetMutation(timed, input),
            ).resolves.toEqual({ allowed: false, retryAt: nextMutationAt });
            expect(observed).toEqual({ insertions: 2, lockedReads: 2 });
          },
          { isolationLevel: "Serializable" },
        );
      },
      60_000,
    );

    it("repairs an older PATCH after a newer progress publication settles", async () => {
      const fixture = requiredHarness(harness);
      const flow = await fixture.createCommittedFlow({
        slotCount: 3,
        attachSlotCount: 0,
      });
      // Publish an initial real comment before exercising two competing PATCHes.
      await fixture.setProgressFixture({
        executionId: flow.executionId,
        completed: 1,
      });
      await fixture.makeProgressDue();
      await expect(fixture.publishProgress()).resolves.toMatchObject({
        published: 1,
      });
      expect(progressComments(fixture)[0]?.body).toContain("parts=1/3 ");
      const initial =
        await fixture.prisma.reviewProgressPublicationV1.findFirstOrThrow({
          where: { activeExecutionId: flow.executionId },
        });
      expect(initial.desiredVersion).toBe(initial.publishedVersion);
      expect(initial.publishedVersion).toBeGreaterThan(0n);

      // Capture a genuinely new pending version for the older PATCH.
      // Do not synthesize eligibility by mutating a settled version.
      await fixture.setProgressFixture({
        executionId: flow.executionId,
        completed: 2,
      });
      await fixture.makeProgressDue();
      const duePublication =
        await fixture.prisma.reviewProgressPublicationV1.findFirstOrThrow({
          where: { activeExecutionId: flow.executionId },
        });
      const dueProgress =
        await fixture.prisma.reviewExecutionProgressV1.findUniqueOrThrow({
          where: { executionId: flow.executionId },
        });
      expect(duePublication.desiredVersion).toBeGreaterThan(
        duePublication.publishedVersion,
      );
      expect(dueProgress.desiredVersion).toBe(duePublication.desiredVersion);
      expect(duePublication.nextPublishAt?.getTime()).toBeLessThanOrEqual(
        Date.now(),
      );
      expect(duePublication.claimUntil).toBeNull();
      // Match the production publisher's repository cohort, not all pending rows.
      const repository =
        await fixture.prisma.repositoryConnection.findUniqueOrThrow({
          where: { id: fixture.repositoryConnectionId },
          select: { fullName: true },
        });
      const repositoryName = repository.fullName.toLowerCase();
      const store = new PrismaReviewProgressPublicationStore(fixture.prisma, {
        allowedRepositoryFullNames: new Set([repositoryName]),
      });
      const claimAt = new Date();
      // Other due publications in this disposable fixture may take priority
      // over the older PATCH. Park them only for the claim and restore their
      // original deadlines immediately afterward.
      const competing =
        await fixture.prisma.reviewProgressPublicationV1.findMany({
          where: {
            repositoryConnectionId: fixture.repositoryConnectionId,
            activeExecutionId: { not: flow.executionId },
            nextPublishAt: { lte: claimAt },
          },
          select: {
            workspaceId: true,
            repositoryConnectionId: true,
            scmRepositoryIdentityId: true,
            pullRequestNumber: true,
            nextPublishAt: true,
            updatedAt: true,
          },
        });
      const parkedUntil = new Date(claimAt.getTime() + 120_000);
      await fixture.prisma.reviewProgressPublicationV1.updateMany({
        where: {
          repositoryConnectionId: fixture.repositoryConnectionId,
          activeExecutionId: { not: flow.executionId },
          nextPublishAt: { lte: claimAt },
        },
        data: { nextPublishAt: parkedUntil },
      });
      let stale: Awaited<ReturnType<typeof store.claimNext>>;
      try {
        stale = await store.claimNext({
          ownerIdHash: "a".repeat(64),
          now: claimAt,
          claimDurationMs: 60_000,
        });
      } finally {
        for (const row of competing) {
          await fixture.prisma.reviewProgressPublicationV1.updateMany({
            where: {
              workspaceId: row.workspaceId,
              repositoryConnectionId: row.repositoryConnectionId,
              scmRepositoryIdentityId: row.scmRepositoryIdentityId,
              pullRequestNumber: row.pullRequestNumber,
              nextPublishAt: parkedUntil,
            },
            data: {
              nextPublishAt: row.nextPublishAt,
              updatedAt: row.updatedAt,
            },
          });
        }
      }
      if (!stale || "deferred" in stale) {
        const deferred =
          await fixture.prisma.reviewProgressPublicationV1.findFirstOrThrow({
            where: { activeExecutionId: flow.executionId },
          });
        const dueCandidates = await fixture.prisma.$queryRaw<
          Array<{ activeExecutionId: string }>
        >`
          SELECT "activeExecutionId"
          FROM "ReviewProgressPublicationV1"
          WHERE "desiredVersion" > "publishedVersion"
            AND "nextPublishAt" <= ${claimAt}
            AND ("claimUntil" IS NULL OR "claimUntil" <= ${claimAt})
          ORDER BY "nextPublishAt", "updatedAt"
          LIMIT 3
        `;
        const expectedDue =
          deferred.desiredVersion > deferred.publishedVersion &&
          deferred.nextPublishAt !== null &&
          deferred.nextPublishAt <= claimAt &&
          (deferred.claimUntil === null || deferred.claimUntil <= claimAt);
        const expectedIdentity =
          dueProgress.generation === deferred.activeGeneration &&
          dueProgress.headSha === deferred.activeHeadSha &&
          dueProgress.planHash === deferred.activePlanHash &&
          dueProgress.desiredVersion === deferred.desiredVersion;
        throw new Error(
          `review_progress_e2e_stale_claim_missing:${JSON.stringify({
            lastErrorCode: deferred.lastErrorCode ?? "not_deferred",
            expectedDue,
            expectedIdentity,
            dueCandidateIsTarget:
              dueCandidates[0]?.activeExecutionId === flow.executionId,
            dueCandidateCount: dueCandidates.length,
          })}`,
        );
      }
      expect(stale.executionId).toBe(flow.executionId);
      expect(stale.commentId).not.toBeNull();
      expect(stale.desiredVersion).toBeGreaterThan(initial.desiredVersion);
      const staleBody = formatGithubProgressComment(
        parseSnapshot(stale.snapshot),
      );
      expect(staleBody).toContain("parts=2/3 ");
      // Leave the expired claim fence present for real worker takeover.
      await fixture.prisma.reviewProgressPublicationV1.updateMany({
        where: stale.scope,
        data: { claimUntil: new Date(Date.now() - 1_000) },
      });

      await fixture.setProgressFixture({
        executionId: flow.executionId,
        completed: 3,
      });
      const makeInstallationBudgetDue = async () => {
        const due = new Date(Date.now() - 1_000);
        await fixture.prisma.reviewProgressInstallationBudgetV1.updateMany({
          where: {
            githubInstallationId: stale.repository.githubInstallationId,
          },
          data: { nextMutationAt: due, cooldownUntil: null, updatedAt: due },
        });
      };
      await fixture.prisma.reviewProgressPublicationV1.updateMany({
        where: stale.scope,
        data: { nextPublishAt: new Date(Date.now() - 1_000) },
      });
      await makeInstallationBudgetDue();
      // The takeover must observe the expired old claim, not a fixture-cleared row.
      const expiredClaim =
        await fixture.prisma.reviewProgressPublicationV1.findFirstOrThrow({
          where: { activeExecutionId: flow.executionId },
          select: {
            claimId: true,
            claimOwnerIdHash: true,
            claimUntil: true,
          },
        });
      expect(expiredClaim.claimId).toBe(stale.claim.claimId);
      expect(expiredClaim.claimOwnerIdHash).toBe(stale.claim.ownerIdHash);
      expect(expiredClaim.claimUntil).not.toBeNull();
      expect(expiredClaim.claimUntil!.getTime()).toBeLessThanOrEqual(
        Date.now(),
      );
      await expect(fixture.publishProgress()).resolves.toMatchObject({
        published: 1,
      });
      const comment = progressComments(fixture)[0]!;
      const latestBody = comment.body;
      expect(latestBody).toContain("parts=3/3 ");
      const settled =
        await fixture.prisma.reviewProgressPublicationV1.findFirstOrThrow({
          where: { activeExecutionId: flow.executionId },
        });
      expect(settled.desiredVersion).toBe(settled.publishedVersion);
      expect(settled.desiredVersion).toBeGreaterThan(stale.desiredVersion);

      // Another worker may hold an unexpired claim when the older PATCH lands.
      // Model its live lease in the real PG row before the stale repair.
      const successorClaimId = "review-progress-successor";
      const successorOwnerHash = "b".repeat(64);
      const successorClaimUntil = new Date(Date.now() + 120_000);
      await fixture.prisma.reviewProgressPublicationV1.updateMany({
        where: stale.scope,
        data: {
          claimId: successorClaimId,
          claimOwnerIdHash: successorOwnerHash,
          claimUntil: successorClaimUntil,
        },
      });

      // Simulate the delayed old GitHub PATCH winning after the new write.
      comment.body = staleBody;
      await expect(
        store.complete({
          publication: stale,
          commentId: BigInt(comment.id),
          bodyHash: hash(staleBody),
          now: new Date(),
        }),
      ).resolves.toBe(false);
      const repair =
        await fixture.prisma.reviewProgressPublicationV1.findFirstOrThrow({
          where: { activeExecutionId: flow.executionId },
        });
      expect(repair.desiredVersion).toBe(settled.desiredVersion);
      expect(repair.publishedVersion).toBe(settled.publishedVersion - 1n);
      expect(repair.claimId).toBe(successorClaimId);
      expect(repair.claimOwnerIdHash).toBe(successorOwnerHash);
      expect(repair.claimUntil).toEqual(successorClaimUntil);
      expect(repair.nextPublishAt).not.toBeNull();
      expect(repair.nextPublishAt!.getTime()).toBeLessThanOrEqual(Date.now());

      // A stale PATCH rotates the repair marker without releasing the live
      // successor, so the successor must not settle a possibly stale body.
      const successor = {
        ...stale,
        desiredVersion: settled.desiredVersion,
        publishedVersion: settled.publishedVersion,
        lastErrorCode: settled.lastErrorCode,
        claim: {
          claimId: successorClaimId,
          ownerIdHash: successorOwnerHash,
          claimUntil: successorClaimUntil,
        },
      };
      expect(repair.lastErrorCode).toMatch(
        /^review_progress_repair_[0-9a-f]{32}$/u,
      );
      expect(repair.lastErrorCode).not.toBe(successor.lastErrorCode);
      await expect(
        store.complete({
          publication: successor,
          commentId: BigInt(comment.id),
          bodyHash: hash(latestBody),
          now: new Date(),
        }),
      ).resolves.toBe(false);
      const stillPending =
        await fixture.prisma.reviewProgressPublicationV1.findFirstOrThrow({
          where: { activeExecutionId: flow.executionId },
        });
      expect(stillPending.publishedVersion).toBeLessThan(
        stillPending.desiredVersion,
      );
      expect(stillPending.claimId).toBe(successorClaimId);

      // Release only this test's still-live successor to let another worker
      // claim the repair. A stale repair must never release it implicitly.
      const publication = fixture.prisma.reviewProgressPublicationV1;
      const released = await publication.updateMany({
        where: {
          ...stale.scope,
          claimId: successorClaimId,
          claimOwnerIdHash: successorOwnerHash,
        },
        data: {
          claimId: null,
          claimOwnerIdHash: null,
          claimUntil: null,
        },
      });
      expect(released.count).toBe(1);
      // Do not reset publication eligibility: only the stale completion may
      // schedule its durable repair. Release the installation budget alone.
      await makeInstallationBudgetDue();
      await expect(fixture.publishProgress()).resolves.toMatchObject({
        published: 1,
      });
      expect(progressComments(fixture)).toHaveLength(1);
      expect(progressComments(fixture)[0]?.body).toBe(latestBody);
    }, 60_000);

    it("publishes durable 108-file progress, recovers six retried units, and reconciles duplicate comments", async () => {
      const fixture = requiredHarness(harness);
      const flow = await fixture.createCommittedFlow({
        slotCount: 72,
        eligibleFileCount: 108,
        attachSlotCount: 0,
        pathSlotIndex: (pathIndex) =>
          pathIndex < 84 ? Math.floor(pathIndex / 2) : pathIndex - 42,
        workSlotId: (executionId, slotIndex) =>
          `${executionId}-slot-${String(slotIndex).padStart(3, "0")}`,
      });

      await fixture.setProgressFixture({
        executionId: flow.executionId,
        completed: 42,
        retrying: 6,
        retriedSlotIndexes: [66, 67, 68, 69, 70, 71],
      });
      await fixture.makeProgressDue();
      const initialPublication = await fixture.publishProgress();
      expect(initialPublication).toMatchObject({ published: 1 });
      const comments = progressComments(fixture);
      expect(comments).toHaveLength(1);
      expect(comments[0]?.body).toContain("parts=42/72 ");
      expect(comments[0]?.body).toContain("files=84/108 ");
      expect(comments[0]?.body).toContain("retrying=6 ");

      await fixture.setProgressFixture({
        executionId: flow.executionId,
        completed: 72,
        recovered: 6,
        retriedSlotIndexes: [66, 67, 68, 69, 70, 71],
      });
      await fixture.makeProgressDue();
      const recoveredPublication = await fixture.publishProgress();
      expect(recoveredPublication).toMatchObject({ published: 1 });
      expect(progressComments(fixture)).toHaveLength(1);
      expect(progressComments(fixture)[0]?.body).toContain("parts=72/72 ");
      expect(progressComments(fixture)[0]?.body).toContain("recovered=6 ");

      fixture.fakeGitHub.seedAppComment(progressComments(fixture)[0]!.body);
      fixture.fakeGitHub.seedAppComment(progressComments(fixture)[0]!.body);
      await fixture.prisma.reviewProgressPublicationV1.updateMany({
        where: { activeExecutionId: flow.executionId },
        data: { publishedVersion: { decrement: 1n } },
      });
      await fixture.makeProgressDue();
      await expect(fixture.publishProgress()).resolves.toMatchObject({
        deferred: 1,
      });
      await fixture.makeProgressDue();
      const result = await fixture.publishProgress();
      expect(
        result,
        JSON.stringify(await fixture.readProgressPublication(), (_, value) =>
          typeof value === "bigint" ? value.toString() : value,
        ),
      ).toMatchObject({ published: 1 });
      expect(progressComments(fixture)).toHaveLength(1);
    }, 60_000);

    it("renders complete with gaps below 100 percent after durable exhaustion", async () => {
      const fixture = requiredHarness(harness);
      const flow = await fixture.createCommittedFlow({
        slotCount: 4,
        eligibleFileCount: 8,
        attachSlotCount: 0,
      });
      await fixture.setProgressFixture({
        executionId: flow.executionId,
        completed: 3,
      });
      await fixture.terminalizeProgressSlot(flow.executionId, 3);
      // An individual settlement is insufficient without a durable terminal
      // attempt. Exercise the actual finalized-outbox and publication path.
      const terminalProgress = () =>
        fixture.prisma.reviewExecutionProgressV1.findUniqueOrThrow({
          where: { executionId: flow.executionId },
          select: { terminalOutcome: true, desiredVersion: true },
        });
      await expect(fixture.promoteProgress(flow.executionId)).resolves.toBe(0);
      await fixture.sweepProgressPromotion();
      await expect(terminalProgress()).resolves.toMatchObject({
        terminalOutcome: null,
      });
      const finalized = await fixture.finalize(flow, { allowPartial: true });
      expect(finalized.result.status).toBe(
        ReviewExecutionMutationResultStatus.Applied,
      );
      await fixture.processFinalizedOutbox();
      await fixture.runWorkerUntilSettled();
      // The normal worker harness does not enable progress publication, so
      // the settlement hint is lost like a worker restart loses it. Without a
      // posted comment nothing is stuck on GitHub, and the sweep must not post
      // one for a finished review (the operator's backlog expiry relies on it).
      await fixture.sweepProgressPromotion();
      await expect(terminalProgress()).resolves.toMatchObject({
        terminalOutcome: null,
      });
      await fixture.makeProgressDue();
      await expect(fixture.publishProgress()).resolves.toMatchObject({
        published: 1,
      });
      expect(progressComments(fixture)[0]?.body).toContain("phase=assembling ");
      // The comment now waits at the assembling step. The sweep alone must
      // promote the durably settled attempt, exactly once.
      await expect(fixture.sweepProgressPromotion()).resolves.toBeGreaterThan(
        0,
      );
      const promoted = await terminalProgress();
      expect(promoted.terminalOutcome).toBe("complete_with_gaps");
      await expect(fixture.sweepProgressPromotion()).resolves.toBe(0);
      await expect(fixture.promoteProgress(flow.executionId)).resolves.toBe(0);
      await expect(terminalProgress()).resolves.toEqual(promoted);
      await fixture.makeProgressDue();
      await expect(fixture.publishProgress()).resolves.toMatchObject({
        published: 1,
      });
      // A finished review removes its progress comment after writing the
      // final text; the summary carries the incomplete result.
      expect(progressComments(fixture)).toHaveLength(0);
      const body = retiredProgressBody(fixture);
      expect(body).toContain("terminal=complete_with_gaps ");
      expect(body).toContain("the review is not complete");
      expect(body).toContain("parts=3/4 unfinished=1 ");
      expect(body).not.toContain("parts=3/3 ");
    }, 60_000);

    it("ends the progress comment incomplete when the published review is incomplete with every part finished", async () => {
      // Production shape: native spans could not be verified, so the Action
      // claims partial coverage and its summary says "Review incomplete",
      // while every required part finished and the execution completed.
      const fixture = requiredHarness(harness);
      const flow = await fixture.createCommittedFlow({
        slotCount: 2,
        eligibleFileCount: 4,
        attachSlotCount: 0,
      });
      await fixture.setProgressFixture({
        executionId: flow.executionId,
        completed: 2,
      });
      const finalized = await fixture.finalize(flow, { allowPartial: true });
      expect(finalized.result.status).toBe(
        ReviewExecutionMutationResultStatus.Applied,
      );
      await fixture.processFinalizedOutbox();
      await fixture.runWorkerUntilSettled();
      await expect(
        fixture.prisma.reviewExecutionV2.findUniqueOrThrow({
          where: { executionId: flow.executionId },
          select: { state: true },
        }),
      ).resolves.toEqual({ state: "completed" });
      await fixture.makeProgressDue();
      await expect(fixture.publishProgress()).resolves.toMatchObject({
        published: 1,
      });
      await fixture.sweepProgressPromotion();
      await expect(
        fixture.prisma.reviewExecutionProgressV1.findUniqueOrThrow({
          where: { executionId: flow.executionId },
          select: { terminalOutcome: true },
        }),
      ).resolves.toEqual({ terminalOutcome: "complete_with_gaps" });
      await fixture.makeProgressDue();
      await expect(fixture.publishProgress()).resolves.toMatchObject({
        published: 1,
      });
      expect(progressComments(fixture)).toHaveLength(0);
      const body = retiredProgressBody(fixture);
      expect(body).toContain("terminal=complete_with_gaps ");
      expect(body).toContain("the review is not complete");
      expect(body).toContain("parts=2/2 unfinished=0 ");
    }, 60_000);

    it("finalizes exhausted work without regressing durable progress", async () => {
      const fixture = requiredHarness(harness);
      const flow = await fixture.createCommittedFlow({ attachSlotCount: 0 });

      await fixture.releaseProviderLease(flow);
      await fixture.terminalizeProgressSlot(flow.executionId, 0);
      const finalized = await fixture.finalize(flow, { allowPartial: true });

      expect(finalized.result.status).toBe(
        ReviewExecutionMutationResultStatus.Applied,
      );
      await expect(
        fixture.prisma.reviewExecutionProgressV1.findUniqueOrThrow({
          where: { executionId: flow.executionId },
          select: {
            phase: true,
            requiredExhausted: true,
            requiredCancelled: true,
            terminalOutcome: true,
          },
        }),
      ).resolves.toEqual({
        phase: "assembling",
        requiredExhausted: 1,
        requiredCancelled: 0,
        terminalOutcome: null,
      });
    }, 60_000);

    it("admits a successor over an exhausted active execution", async () => {
      const fixture = requiredHarness(harness);
      const authorization = await fixture.authorize();
      const exhausted = await fixture.createCommittedFlow({
        attachSlotCount: 0,
        authorization,
      });

      await fixture.releaseProviderLease(exhausted);
      await fixture.terminalizeProgressSlot(exhausted.executionId, 0);
      const successor = await fixture.createCommittedFlow({
        attachSlotCount: 0,
        authorization,
      });

      await expect(
        fixture.prisma.reviewExecutionV2.findUniqueOrThrow({
          where: { executionId: exhausted.executionId },
          select: { state: true },
        }),
      ).resolves.toEqual({ state: "superseded" });
      await expect(
        fixture.prisma.reviewExecutionWorkSlotV2.findMany({
          where: { executionId: exhausted.executionId },
          select: { state: true },
        }),
      ).resolves.toEqual([{ state: "exhausted" }]);
      await expect(
        fixture.prisma.reviewExecutionV2.findUniqueOrThrow({
          where: { executionId: successor.executionId },
          select: { state: true },
        }),
      ).resolves.toEqual({ state: "running" });
    }, 60_000);
  },
);

describeWithDatabase.sequential(
  "Review History joined production owners",
  () => {
    it("cleans a failed borrowed History construction without changing its workspace or pre-existing activation", async () => {
      const originalFetch = globalThis.fetch;
      await resetReviewActionV2E2EDatabase(databaseUrl!);
      const setup = createPrismaClient({
        databaseUrl: databaseUrl!,
        poolMax: 2,
      });
      const prefix = `review-v2-history-failure-${randomUUID()}`;
      const workspaceId = `${prefix}-borrowed`,
        foreignId = `${prefix}-foreign`,
        actorId = `${prefix}-actor`;
      const previousHistory = await setup.reviewHistoryCoverage.findUnique({
        where: { id: "capture_v1" },
      });
      const previousStatistics =
        await setup.reviewStatisticsCoverage.findUnique({
          where: { id: "capture_v1" },
        });
      try {
        await setup.workspace.createMany({
          data: [workspaceId, foreignId].map((id) => ({
            id,
            slug: id,
            name: id,
          })),
        });
        await setup.user.create({
          data: {
            id: actorId,
            memberships: { create: { workspaceId, role: "member" } },
          },
        });
        await (
          await createReviewHistoryFeature({ prisma: setup })
        ).activateCapture();
        await (
          await createReviewStatisticsFeature({ prisma: setup })
        ).activateCapture();
        const before = {
          control: await setup.reviewSafetyEmergencyControl.findUniqueOrThrow({
            where: { emergencyControlId: "global-review-v2" },
          }),
          history: await setup.reviewHistoryCoverage.findUniqueOrThrow({
            where: { id: "capture_v1" },
          }),
          statistics: await setup.reviewStatisticsCoverage.findUniqueOrThrow({
            where: { id: "capture_v1" },
          }),
        };
        // This existing worker option is parsed after the real source seed and
        // API composition. It exercises a natural factory failure, without a hook.
        await expect(
          createReviewActionV2E2EHarness(databaseUrl!, {
            historyProfile: true,
            fixtureScope: { prefix, workspaceId },
            environmentOverrides: {
              REVIEW_ROUTER_REVIEW_V2_COMPLETION_CLAIM_MS: "0",
            },
          }),
        ).rejects.toThrow("review_v2_completion_claim_ms_invalid");
        expect(globalThis.fetch).toBe(originalFetch);
        expect(
          await setup.workspace.count({
            where: { id: { in: [workspaceId, foreignId] } },
          }),
        ).toBe(2);
        expect(
          await setup.workspaceMember.count({
            where: { workspaceId, userId: actorId },
          }),
        ).toBe(1);
        expect(
          await setup.repositoryConnection.count({
            where: { id: `${prefix}-repository` },
          }),
        ).toBe(0);
        expect(
          await setup.scmRepositoryIdentity.count({
            where: { scmRepositoryIdentityId: `${prefix}-scm` },
          }),
        ).toBe(0);
        expect(
          await setup.gitHubInstallation.count({
            where: { id: `${prefix}-installation` },
          }),
        ).toBe(0);
        expect(
          await setup.reviewConfiguration.count({ where: { workspaceId } }),
        ).toBe(0);
        expect(
          await setup.workspaceProviderProfile.count({
            where: { workspaceId },
          }),
        ).toBe(0);
        expect(
          await setup.producerRelease.count({
            where: { producerReleaseId: `${prefix}-release` },
          }),
        ).toBe(0);
        expect(
          await setup.reviewProtocolLimitsV2.count({
            where: { protocolLimitsProfileId: `${prefix}-limits` },
          }),
        ).toBe(0);
        expect(
          await setup.reviewOperationalSloProfileV2.count({
            where: { operationalSloProfileId: `${prefix}-slo` },
          }),
        ).toBe(0);
        expect(
          await setup.reviewSafetyPolicy.count({
            where: { policyId: { startsWith: `${prefix}-policy-` } },
          }),
        ).toBe(0);
        expect(
          await setup.reviewSafetyEmergencyControl.findUniqueOrThrow({
            where: { emergencyControlId: "global-review-v2" },
          }),
        ).toEqual(before.control);
        expect(
          await setup.reviewHistoryCoverage.findUniqueOrThrow({
            where: { id: "capture_v1" },
          }),
        ).toEqual(before.history);
        expect(
          await setup.reviewStatisticsCoverage.findUniqueOrThrow({
            where: { id: "capture_v1" },
          }),
        ).toEqual(before.statistics);
        let remainingClients = 1n;
        for (let attempt = 0; attempt < 20; attempt += 1) {
          const sessions = await setup.$queryRaw<
            Array<{ count: bigint }>
          >`SELECT COUNT(*)::bigint AS count FROM pg_stat_activity WHERE datname = current_database() AND backend_type = 'client backend' AND pid <> pg_backend_pid()`;
          remainingClients = sessions[0]!.count;
          if (remainingClients === 0n) break;
          if (attempt < 19)
            await new Promise<void>((resolve) => setTimeout(resolve, 100));
        }
        expect(remainingClients).toBe(0n);
      } finally {
        if (!previousHistory)
          await setup.reviewHistoryCoverage.deleteMany({
            where: { id: "capture_v1" },
          });
        if (!previousStatistics)
          await setup.reviewStatisticsCoverage.deleteMany({
            where: { id: "capture_v1" },
          });
        await setup.user.deleteMany({ where: { id: actorId } });
        await setup.$disconnect();
        await resetReviewActionV2E2EDatabase(databaseUrl!);
      }
    }, 60_000);

    it("captures two manual runs of one SHA through dispatch, publication, the registered queue and authorized reads", async () => {
      const originalFetch = globalThis.fetch;
      await resetReviewActionV2E2EDatabase(databaseUrl!);
      const prefix = `review-v2-history-${randomUUID()}`;
      const workspaceId = `${prefix}-borrowed`;
      const foreignWorkspaceId = `${prefix}-unrelated`;
      const setup = createPrismaClient({
        databaseUrl: databaseUrl!,
        poolMax: 2,
      });
      const originalControl =
        await setup.reviewSafetyEmergencyControl.findUniqueOrThrow({
          where: { emergencyControlId: "global-review-v2" },
        });
      const originalCoverage = await setup.reviewHistoryCoverage.findUnique({
        where: { id: "capture_v1" },
      });
      const originalStatisticsCoverage =
        await setup.reviewStatisticsCoverage.findUnique({
          where: { id: "capture_v1" },
        });
      try {
        await setup.workspace.createMany({
          data: [workspaceId, foreignWorkspaceId].map((id) => ({
            id,
            slug: id,
            name: id,
          })),
        });
      } finally {
        await setup.$disconnect();
      }
      const fixture = await createReviewActionV2E2EHarness(databaseUrl!, {
        historyProfile: true,
        fixtureScope: { prefix, workspaceId },
      });
      const actorId = `${fixture.prefix}-history-reader`;
      try {
        expect(globalThis.fetch).toBe(originalFetch);
        await fixture.prisma.user.create({
          data: {
            id: actorId,
            memberships: {
              create: { workspaceId: fixture.workspaceId, role: "member" },
            },
          },
        });
        const history = fixture.history!;
        const list = () =>
          history.reader.listPullRequests({
            actorId,
            workspaceId: fixture.workspaceId,
            filters: { q: "", repositoryId: null, status: "all", days: null },
          });
        const first = await fixture.createHistoryReview("first");
        expect(globalThis.fetch).toBe(originalFetch);
        expect(await list()).toMatchObject({
          items: [
            {
              id: first.pullRequestId,
              status: "queued",
              pullRequestTitle: first.pullRequestTitle,
            },
          ],
          coverage: { state: "available" },
        });
        await fixture.replayHistoryReview(first);
        expect(fixture.fakeGitHub.dispatches).toHaveLength(1);
        expect(
          await fixture.prisma.reviewHistoryRun.count({
            where: { workspaceId: fixture.workspaceId },
          }),
        ).toBe(1);
        const firstFlow = await fixture.startHistoryReview(first);
        expect((await list()).items).toMatchObject([{ status: "running" }]);
        await expect(
          fixture.prisma.reviewExecutionV2.findUniqueOrThrow({
            where: { executionId: firstFlow.executionId },
            select: {
              historyRootRequestId: true,
              historyDispatchAttempt: true,
            },
          }),
        ).resolves.toEqual({
          historyRootRequestId: first.rootRequestId,
          historyDispatchAttempt: 1,
        });
        await fixture.publishHistoryReview(firstFlow);
        expect((await list()).items).toMatchObject([{ status: "publishing" }]);
        expect(fixture.fakeGitHub.comments).toHaveLength(0);
        expect(fixture.fakeGitHub.checkRuns).toHaveLength(0);
        await fixture.completeHistoryReview(firstFlow);
        await expectTerminalSuccess(fixture, firstFlow.executionId);
        expect((await list()).items).toMatchObject([{ status: "completed" }]);
        expect(fixture.fakeGitHub.comments[0]?.user.login).toBe(
          "reviewrouter-e2e[bot]",
        );
        expect(fixture.fakeGitHub.checkRuns).toHaveLength(1);
        const second = await fixture.createHistoryReview("second");
        expect(second.rootRequestId).not.toBe(first.rootRequestId);
        expect(second.headSha).toBe(first.headSha);
        expect(second.pullRequestId).toBe(first.pullRequestId);
        expect((await list()).items).toMatchObject([{ status: "queued" }]);
        const runs = () =>
          history.reader.listRuns({
            actorId,
            workspaceId: fixture.workspaceId,
            pullRequestId: first.pullRequestId,
          });
        expect((await runs()).items).toEqual([
          expect.objectContaining({
            id: second.rootRequestId,
            status: "queued",
          }),
          expect.objectContaining({
            id: first.rootRequestId,
            status: "completed",
          }),
        ]);
        await fixture.replayHistoryReview(first);
        expect((await list()).items).toMatchObject([{ status: "queued" }]);
        const secondFlow = await fixture.startHistoryReview(second);
        expect((await list()).items).toMatchObject([{ status: "running" }]);
        await fixture.publishHistoryReview(secondFlow);
        expect((await list()).items).toMatchObject([{ status: "publishing" }]);
        await fixture.completeHistoryReview(secondFlow);
        expect((await list()).items).toMatchObject([{ status: "completed" }]);
        expect((await runs()).items).toMatchObject([
          { id: second.rootRequestId, status: "completed" },
          { id: first.rootRequestId, status: "completed" },
        ]);
        expect(fixture.fakeGitHub.dispatches).toHaveLength(2);
        expect(
          await fixture.prisma.reviewHistoryRun.count({
            where: { workspaceId: fixture.workspaceId },
          }),
        ).toBe(2);
        expect(
          await fixture.prisma.reviewHistoryPullRequest.count({
            where: { workspaceId: fixture.workspaceId },
          }),
        ).toBe(1);
        const facts = await fixture.prisma.outboxEvent.findMany({
          where: {
            repositoryId: fixture.repositoryConnectionId,
            type: "review.history.changed",
          },
          select: { status: true, payload: true },
        });
        expect(facts.length).toBeGreaterThan(8);
        expect(facts.every((event) => event.status === "processed")).toBe(true);
        expect(globalThis.fetch).toBe(originalFetch);
        await expect(
          history.reader.listPullRequests({
            actorId: `${actorId}-outsider`,
            workspaceId: fixture.workspaceId,
            filters: { q: "", repositoryId: null, status: "all", days: null },
          }),
        ).rejects.toMatchObject({ code: "history_access_denied" });
        await fixture.cleanupHistoryFixtures();
        expect(
          await fixture.prisma.reviewHistoryRun.count({
            where: { workspaceId: fixture.workspaceId },
          }),
        ).toBe(0);
        expect(
          await fixture.prisma.workspace.count({
            where: { id: { in: [workspaceId, foreignWorkspaceId] } },
          }),
        ).toBe(2);
        expect(
          await fixture.prisma.workspaceMember.count({
            where: { workspaceId, userId: actorId },
          }),
        ).toBe(1);
        expect(
          await fixture.prisma.repositoryConnection.count({
            where: { id: fixture.repositoryConnectionId },
          }),
        ).toBe(0);
        expect(
          await fixture.prisma.reviewRunAuthorization.count({
            where: { repositoryConnectionId: fixture.repositoryConnectionId },
          }),
        ).toBe(0);
        expect(
          await fixture.prisma.reviewExecutionV2.count({
            where: { repositoryConnectionId: fixture.repositoryConnectionId },
          }),
        ).toBe(0);
        expect(
          await fixture.prisma.outboxEvent.count({
            where: { repositoryId: fixture.repositoryConnectionId },
          }),
        ).toBe(0);
        expect(
          await fixture.prisma.producerRelease.count({
            where: { producerReleaseId: fixture.producerReleaseId },
          }),
        ).toBe(0);
        expect(
          await fixture.prisma.reviewHistoryCoverage.findUnique({
            where: { id: "capture_v1" },
          }),
        ).toEqual(originalCoverage);
        expect(
          await fixture.prisma.reviewStatisticsCoverage.findUnique({
            where: { id: "capture_v1" },
          }),
        ).toEqual(originalStatisticsCoverage);
        expect(
          await fixture.prisma.reviewSafetyEmergencyControl.findUniqueOrThrow({
            where: { emergencyControlId: "global-review-v2" },
          }),
        ).toEqual(originalControl);
      } finally {
        await fixture.prisma.user.deleteMany({ where: { id: actorId } });
        await fixture.close();
        await resetReviewActionV2E2EDatabase(databaseUrl!);
      }
    }, 120_000);
  },
);

function progressComments(fixture: ReviewActionV2E2EHarness) {
  return fixture.fakeGitHub.comments.filter(
    (comment) =>
      comment.user.login === "reviewrouter-e2e[bot]" &&
      comment.body.includes("<!-- review-router-live-progress -->"),
  );
}

/** The final text of the last progress comment removed at the review's end. */
function retiredProgressBody(fixture: ReviewActionV2E2EHarness): string {
  return (
    fixture.fakeGitHub.deletedComments
      .filter((comment) =>
        comment.body.includes("<!-- review-router-live-progress -->"),
      )
      .at(-1)?.body ?? ""
  );
}

/** Select a real saved route; authorization must capture the capability itself. */
async function selectSavedDiscoveryGateway(
  fixture: ReviewActionV2E2EHarness,
): Promise<void> {
  const connection = await fixture.prisma.providerAccountConnection.create({
    data: {
      ownerWorkspaceId: fixture.workspaceId,
      gatewayAccountRef: `${fixture.prefix}-account`,
      profileRef: discoveryGatewayProfile,
      displayName: "Disposable discovery lifecycle",
      state: "active",
    },
  });
  const binding = await new PrismaProviderAccountRepository(
    fixture.prisma,
  ).compareAndSetBinding({
    workspaceId: fixture.workspaceId,
    connectionId: connection.id,
    expectedRevision: 0,
    state: "active",
  });
  const target = {
    scope: "repository" as const,
    workspaceId: fixture.workspaceId,
    repositoryId: fixture.repositoryConnectionId,
  };
  await saveReviewConfiguration(
    {
      target,
      expectedVersion: null,
      ...systemPolicyWriteFixture(
        parseReviewConfigurationStrict({
          ...workspacePolicyFixture,
          providers: [
            {
              kind: "codex",
              authMode: "codex_account_gateway",
              model: discoveryGatewayModel,
              reasoningEffort: "high",
              fastMode: false,
              agenticContext: true,
              gatewayBindingId: binding.id,
              gatewayProfileRef: connection.profileRef,
            },
          ],
        }),
        target,
      ),
    },
    {
      configurations: new PrismaReviewConfigurationRepository(
        fixture.prisma,
        undefined,
        false,
        undefined,
      ),
    },
  );
}

async function expectTerminalSuccess(
  fixture: ReviewActionV2E2EHarness,
  executionId: string,
): Promise<void> {
  await expect(
    fixture.prisma.reviewPublicationAttemptV2.findFirstOrThrow({
      where: { executionId },
      select: { state: true, terminalOutcome: true },
    }),
  ).resolves.toEqual({ state: "terminal", terminalOutcome: "succeeded" });
  await expect(
    fixture.prisma.reviewCompletionProcess.findUniqueOrThrow({
      where: { executionId },
      select: { state: true },
    }),
  ).resolves.toEqual({ state: "completed" });
}

async function expectSnapshot(
  fixture: ReviewActionV2E2EHarness,
  executionId: string,
  expected: boolean,
): Promise<void> {
  const count = await fixture.prisma.reviewSnapshot.count({
    where: { sourceExecutionId: executionId },
  });
  expect(count).toBe(expected ? 1 : 0);
}

async function expectAdoptedExactlyOnce(
  fixture: ReviewActionV2E2EHarness,
  flow: Readonly<{
    executionId: string;
    workSlotId: string;
    observationId: string;
    leaseId: string;
  }>,
): Promise<void> {
  const observations = await fixture.prisma.reviewEvidenceObservation.count({
    where: { sourceExecutionId: flow.executionId },
  });
  const providerLeases = await fixture.prisma.reviewInvocationLeaseV2.count({
    where: {
      executionId: flow.executionId,
      purpose: "provider_execution",
    },
  });
  const semanticAttempts = await fixture.prisma.reviewInvocationLeaseV2.count({
    where: { executionId: flow.executionId, attemptId: { not: null } },
  });
  const adoptionLeases = await fixture.prisma.reviewInvocationLeaseV2.count({
    where: {
      executionId: flow.executionId,
      purpose: "observation_adoption",
    },
  });
  const slot = await fixture.prisma.reviewExecutionWorkSlotV2.findUniqueOrThrow(
    {
      where: {
        executionId_workSlotId: {
          executionId: flow.executionId,
          workSlotId: flow.workSlotId,
        },
      },
      select: {
        state: true,
        nextAttemptOrdinal: true,
        acceptedObservationRefId: true,
      },
    },
  );
  expect({
    observations,
    providerLeases,
    semanticAttempts,
    adoptionLeases,
  }).toEqual({
    observations: 1,
    providerLeases: 1,
    semanticAttempts: 1,
    adoptionLeases: 1,
  });
  expect(slot).toMatchObject({
    state: "satisfied",
    nextAttemptOrdinal: 2,
  });
  await expect(
    fixture.prisma.reviewExecutionObservationRefV2.findFirstOrThrow({
      where: {
        observationRefId: slot.acceptedObservationRefId ?? "missing",
      },
      select: {
        observationId: true,
        attachmentKind: true,
        sourceLeaseId: true,
      },
    }),
  ).resolves.toEqual({
    observationId: flow.observationId,
    attachmentKind: "observation_adoption",
    sourceLeaseId: flow.leaseId,
  });
}

/** Keep real PostgreSQL/Prisma behavior; replace only the budget's SQL clocks. */
function withBudgetDatabaseClock(
  transaction: Prisma.TransactionClient,
  clock: Readonly<{ insertedAt: string; lockedAt: string }>,
  observed: { insertions: number; lockedReads: number },
): Prisma.TransactionClient {
  return new Proxy(transaction, {
    get(target, property, receiver) {
      if (property === "$executeRaw")
        return (
          query: TemplateStringsArray | Prisma.Sql,
          ...values: unknown[]
        ) => {
          if (
            "text" in query &&
            query.text.includes(
              'INSERT INTO "ReviewProgressInstallationBudgetV1"',
            )
          ) {
            if (
              values.length !== 0 ||
              query.text.split("clock_timestamp()").length !== 3
            )
              throw new Error("review_v2_e2e_budget_insert_clock_changed");
            observed.insertions += 1;
            return target.$executeRawUnsafe(
              query.text.replaceAll(
                "clock_timestamp()",
                "$" + (query.values.length + 1) + "::timestamptz",
              ),
              ...query.values,
              clock.insertedAt,
            );
          }
          return target.$executeRaw(query, ...values);
        };
      if (property === "$queryRaw")
        return <Result = unknown>(
          query: TemplateStringsArray | Prisma.Sql,
          ...values: unknown[]
        ) => {
          if (
            "text" in query &&
            query.text.trim() === 'SELECT clock_timestamp() AS "lockedAt"'
          ) {
            if (values.length !== 0)
              throw new Error("review_v2_e2e_budget_lock_clock_changed");
            observed.lockedReads += 1;
            return target.$queryRawUnsafe<Result>(
              query.text.replace(
                "clock_timestamp()",
                "$" + (query.values.length + 1) + "::timestamptz",
              ),
              ...query.values,
              clock.lockedAt,
            );
          }
          return target.$queryRaw<Result>(query, ...values);
        };
      return Reflect.get(target, property, receiver);
    },
  });
}

function requiredString(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("review_v2_e2e_string_expected");
  }
  return value;
}

function requiredHarness(
  value: ReviewActionV2E2EHarness | null,
): ReviewActionV2E2EHarness {
  if (!value) throw new Error("review_v2_e2e_harness_missing");
  return value;
}

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
