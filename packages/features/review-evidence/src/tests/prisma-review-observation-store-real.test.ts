import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPrismaClient,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import { ReviewObservationAcceptPersistenceStatus } from "../application/ports/review-observation-ports";
import {
  normalizeQualityFlags,
  ReviewProviderKind,
  ReviewObservationQualityFlag,
} from "../domain/review-evidence-primitives";
import { PrismaReviewObservationStore } from "../infrastructure/prisma/prisma-review-observation-store";
import { hash, observation, payload } from "./fixtures";
import { prepareReviewObservationPayload } from "../domain/review-observation";

const databaseUrl = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase("Prisma review evidence observations", () => {
  let prisma: PrismaClient;
  let store: PrismaReviewObservationStore;
  const suffix = randomUUID();
  const workspaceId = `evidence-workspace-${suffix}`;
  const repositoryConnectionId = `evidence-repository-${suffix}`;
  const scmRepositoryIdentityId = `evidence-scm-${suffix}`;
  const producerReleaseId = `evidence-release-${suffix}`;
  const authorizationId = `evidence-authorization-${suffix}`;
  const protocolLimitsProfileId = `evidence-limits-${suffix}`;
  const operationalSloProfileId = `evidence-slo-${suffix}`;

  beforeAll(async () => {
    prisma = createPrismaClient({ databaseUrl: databaseUrl!, poolMax: 4 });
    store = new PrismaReviewObservationStore(prisma);
    await seedScope();
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.reviewEvidenceObservation.deleteMany({
      where: { workspaceId },
    });
    await prisma.reviewRunAuthorization.deleteMany({
      where: { workspaceId },
    });
    await prisma.producerRelease.deleteMany({
      where: { producerReleaseId },
    });
    await prisma.reviewProtocolLimitsV2.deleteMany({
      where: { protocolLimitsProfileId },
    });
    await prisma.reviewOperationalSloProfileV2.deleteMany({
      where: { operationalSloProfileId },
    });
    await prisma.$transaction(async (transaction) => {
      await transaction.scmRepositoryIdentity.updateMany({
        where: { scmRepositoryIdentityId },
        data: {
          currentWorkspaceId: null,
          currentRepositoryConnectionId: null,
          unboundAt: new Date(),
        },
      });
      await transaction.repositoryConnection.updateMany({
        where: { id: repositoryConnectionId },
        data: { scmRepositoryIdentityId: null },
      });
      await transaction.scmRepositoryIdentity.deleteMany({
        where: { scmRepositoryIdentityId },
      });
      await transaction.repositoryConnection.deleteMany({
        where: { id: repositoryConnectionId },
      });
      await transaction.workspace.deleteMany({ where: { id: workspaceId } });
    });
    await prisma.$disconnect();
  });

  it("restores identical acceptance and rejects conflicting attempt payload", async () => {
    const first = candidate("evidence-observation-1");
    await expect(store.acceptObservation(first)).resolves.toMatchObject({
      status: ReviewObservationAcceptPersistenceStatus.Accepted,
    });
    await expect(store.findById(first.observationId)).resolves.toMatchObject({
      observationId: first.observationId,
      payloadHash: first.payloadHash,
    });
    await expect(
      store.findById("evidence-observation-missing"),
    ).resolves.toBeNull();
    await expect(
      store.acceptObservation(
        candidate("evidence-observation-retry", { payloadHash: hash("e") }),
      ),
    ).resolves.toMatchObject({
      status: ReviewObservationAcceptPersistenceStatus.Idempotent,
      observation: { observationId: first.observationId },
    });
    await expect(
      store.acceptObservation(
        candidate("evidence-observation-conflict", { payloadHash: hash("f") }),
      ),
    ).resolves.toEqual({
      status: ReviewObservationAcceptPersistenceStatus.Conflict,
    });
  });

  it("queries only exact scope/trust/key and prunes deterministically", async () => {
    const current = candidate("evidence-observation-current", {
      attemptId: "attempt-current",
      createdAtMs: Date.UTC(2026, 6, 22, 13, 0, 0),
      reuseExpiresAtMs: Date.UTC(2026, 6, 29, 13, 0, 0),
      retainUntilMs: Date.UTC(2026, 7, 22, 13, 0, 0),
    });
    await store.acceptObservation(current);
    await expect(
      store.findCandidates({
        scope: current.scope,
        trustDomain: current.trustDomain,
        providerInvocationKey: current.providerInvocationKey,
        reusableAfterMs: current.createdAtMs,
        limit: 10,
      }),
    ).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ observationId: current.observationId }),
      ]),
    );

    await expect(
      store.pruneRetainedObservations({
        retainUntilOrBeforeMs: Date.UTC(2026, 8, 1),
        limit: 100,
      }),
    ).resolves.toBeGreaterThanOrEqual(2);
    await expect(
      prisma.reviewEvidenceObservation.count({ where: { workspaceId } }),
    ).resolves.toBe(0);
  });

  it("round-trips every supported observation quality flag", async () => {
    const qualityFlags = [
      ReviewObservationQualityFlag.ModelFallback,
      ReviewObservationQualityFlag.LowConfidence,
      ReviewObservationQualityFlag.ProviderWarning,
      ReviewObservationQualityFlag.ContextInspectionIncomplete,
      ReviewObservationQualityFlag.ReviewMainIncomplete,
      ReviewObservationQualityFlag.ReviewRoundIncomplete,
      ReviewObservationQualityFlag.ReviewPhaseIncomplete,
      ReviewObservationQualityFlag.ContextAttestationUnavailable,
      ReviewObservationQualityFlag.CrossRevisionReuseDisabled,
      ReviewObservationQualityFlag.UnverifiedNativeSpan,
      ReviewObservationQualityFlag.InvestigationVerifiedClean,
    ] as const;
    const current = candidate("evidence-observation-quality-flags", {
      attemptId: "attempt-quality-flags",
      qualityFlags,
    });
    const normalizedQualityFlags = normalizeQualityFlags(qualityFlags);

    await expect(store.acceptObservation(current)).resolves.toMatchObject({
      status: ReviewObservationAcceptPersistenceStatus.Accepted,
      observation: { qualityFlags: normalizedQualityFlags },
    });
    const restoredStore = new PrismaReviewObservationStore(prisma);
    await expect(
      restoredStore.findById(current.observationId),
    ).resolves.toMatchObject({
      qualityFlags: normalizedQualityFlags,
    });
  });

  it("round-trips a staged target hint and retains legacy JSON without it", async () => {
    const original = payload();
    const hinted = payload({
      normalizedFindings: [
        {
          ...original.normalizedFindings[0]!,
          relatedTargetId: "rrt_0123456789abcdef",
        },
      ],
    });
    const prepared = prepareReviewObservationPayload(hinted);
    const current = candidate(`hinted-${suffix}`, {
      attemptId: `hinted-attempt-${suffix}`,
      sourceExecutionId: `hinted-execution-${suffix}`,
      payload: hinted,
      payloadHash: createHash("sha256")
        .update(prepared.canonicalBytes)
        .digest("hex"),
    });
    expect((await store.acceptObservation(current)).status).toBe(
      ReviewObservationAcceptPersistenceStatus.Accepted,
    );
    const persisted = await prisma.reviewEvidenceObservation.findUniqueOrThrow({
      where: { observationId: current.observationId },
    });
    expect(persisted.payloadJson).toMatchObject({
      normalizedFindings: [{ relatedTargetId: "rrt_0123456789abcdef" }],
    });
    const restored = await store.findById(current.observationId);
    expect(restored?.payload.normalizedFindings[0]?.relatedTargetId).toBe(
      "rrt_0123456789abcdef",
    );
    expect(restored?.payloadHash).toBe(current.payloadHash);
    const old = candidate(`legacy-${suffix}`, {
      attemptId: `legacy-attempt-${suffix}`,
      sourceExecutionId: `legacy-execution-${suffix}`,
    });
    await store.acceptObservation(old);
    const oldRow = await prisma.reviewEvidenceObservation.findUniqueOrThrow({
      where: { observationId: old.observationId },
    });
    const findings = (
      oldRow.payloadJson as { normalizedFindings: Record<string, unknown>[] }
    ).normalizedFindings;
    expect(Object.hasOwn(findings[0]!, "relatedTargetId")).toBe(false);
    expect(
      Object.hasOwn(
        (await store.findById(old.observationId))!.payload
          .normalizedFindings[0]!,
        "relatedTargetId",
      ),
    ).toBe(false);
  });

  it("bounds original-source inventory by exact slot, execution, vote and live reuse window", async () => {
    const source = candidate(`unattached-${suffix}`, {
      sourceExecutionId: `source-${suffix}`,
      sourceWorkSlotId: "original-slot",
      attemptId: `source-attempt-${suffix}`,
    });
    await store.acceptObservation(source);
    for (const [name, changes] of [
      ["other-execution", { sourceExecutionId: "foreign-execution" }],
      ["other-slot", { sourceWorkSlotId: "foreign-slot" }],
      ["other-vote", { providerVoteIdentityHash: hash("f") }],
    ] as const)
      await store.acceptObservation(
        candidate(`${name}-${suffix}`, {
          ...source,
          ...changes,
          observationId: `${name}-${suffix}`,
          attemptId: `${name}-attempt-${suffix}`,
        }),
      );
    const query = {
      scope: source.scope,
      trustDomain: source.trustDomain,
      sourceExecutionId: source.sourceExecutionId,
      sourceWorkSlotId: source.sourceWorkSlotId,
      providerVoteIdentityHash: source.providerVoteIdentityHash,
      reusableAfterMs: source.createdAtMs,
    };
    expect(
      (await store.findSourceSlotCandidates(query)).map(
        (row) => row.observationId,
      ),
    ).toEqual([source.observationId]);
    expect(
      await store.findSourceSlotCandidates({
        ...query,
        reusableAfterMs: source.reuseExpiresAtMs,
      }),
    ).toEqual([]);
    expect(
      await store.findSourceSlotCandidates({
        ...query,
        scope: { ...source.scope, authorizationScopeHash: hash("b") },
      }),
    ).toEqual([]);
    for (let index = 0; index < 3; index += 1)
      await store.acceptObservation(
        candidate(`ambiguous-${index}-${suffix}`, {
          ...source,
          observationId: `ambiguous-${index}-${suffix}`,
          attemptId: `ambiguous-attempt-${index}-${suffix}`,
        }),
      );
    expect(await store.findSourceSlotCandidates(query)).toHaveLength(2);
  });

  it("keeps staged V2 observations invisible to legacy readers", async () => {
    const staged = candidate(`v2-${suffix}`, {
      attemptId: `v2-attempt-${suffix}`,
      sourceExecutionId: `v2-execution-${suffix}`,
      manifestVersion: 2,
    });
    await expect(store.acceptObservation(staged)).resolves.toMatchObject({
      status: ReviewObservationAcceptPersistenceStatus.Accepted,
    });
    expect(
      await prisma.reviewEvidenceObservation.findUnique({
        where: { observationId: staged.observationId },
      }),
    ).not.toBeNull();
    expect(await store.findById(staged.observationId)).toBeNull();
    expect(
      (
        await store.findCandidates({
          scope: staged.scope,
          trustDomain: staged.trustDomain,
          providerInvocationKey: staged.providerInvocationKey,
          reusableAfterMs: staged.createdAtMs,
          limit: 20,
        })
      ).map((item) => item.observationId),
    ).not.toContain(staged.observationId);
    expect(
      await store.findSourceSlotCandidates({
        scope: staged.scope,
        trustDomain: staged.trustDomain,
        sourceExecutionId: staged.sourceExecutionId,
        sourceWorkSlotId: staged.sourceWorkSlotId,
        providerVoteIdentityHash: staged.providerVoteIdentityHash,
        reusableAfterMs: staged.createdAtMs,
      }),
    ).toEqual([]);
  });

  it("keeps Codex V3 private and rejects mismatched version/provider pairs", async () => {
    const staged = candidate(`v3-${suffix}`, {
      attemptId: `v3-attempt-${suffix}`,
      sourceExecutionId: `v3-execution-${suffix}`,
      manifestVersion: 3,
      providerKind: ReviewProviderKind.Codex,
    });
    await store.acceptObservation(staged);
    expect(await store.findById(staged.observationId)).toBeNull();
    expect(await store.findV2ForVerification(staged.observationId)).toBeNull();
    expect(
      await store.findRelatedTargetForVerification(staged.observationId),
    ).toMatchObject({
      manifestVersion: 3,
      providerKind: ReviewProviderKind.Codex,
    });
    expect(
      await store.findSourceSlotCandidates({
        scope: staged.scope,
        trustDomain: staged.trustDomain,
        sourceExecutionId: staged.sourceExecutionId,
        sourceWorkSlotId: staged.sourceWorkSlotId,
        providerVoteIdentityHash: staged.providerVoteIdentityHash,
        reusableAfterMs: staged.createdAtMs,
      }),
    ).toEqual([]);
    expect(
      (
        await store.findCandidates({
          scope: staged.scope,
          trustDomain: staged.trustDomain,
          providerInvocationKey: staged.providerInvocationKey,
          reusableAfterMs: staged.createdAtMs,
          limit: 20,
        })
      ).map((item) => item.observationId),
    ).not.toContain(staged.observationId);
    const wrong = candidate(`v3-wrong-${suffix}`, {
      attemptId: `v3-wrong-attempt-${suffix}`,
      sourceExecutionId: `v3-wrong-execution-${suffix}`,
      manifestVersion: 3,
      providerKind: ReviewProviderKind.Ocr,
    });
    await store.acceptObservation(wrong);
    expect(
      await store.findRelatedTargetForVerification(wrong.observationId),
    ).toBeNull();
    expect(await store.findById(wrong.observationId)).toBeNull();
  });

  function candidate(
    observationId: string,
    overrides: Parameters<typeof observation>[0] = {},
  ) {
    return observation({
      observationId,
      scope: {
        workspaceId,
        repositoryConnectionId,
        scmRepositoryIdentityId,
        pullRequestNumber: 42,
        authorizationScopeHash: hash("a"),
      },
      sourceAuthorizationId: authorizationId,
      producerReleaseId,
      ...overrides,
    });
  }

  async function seedScope(): Promise<void> {
    const now = new Date("2026-07-22T12:00:00.000Z");
    await prisma.workspace.create({
      data: { id: workspaceId, slug: workspaceId, name: workspaceId },
    });
    await prisma.repositoryConnection.create({
      data: {
        id: repositoryConnectionId,
        workspaceId,
        provider: "github",
        sourceBaseUrl: "https://github.com",
        externalRepositoryId: `external-${suffix}`,
        owner: "reviewrouter-test",
        name: `evidence-${suffix}`,
        fullName: `reviewrouter-test/evidence-${suffix}`,
        defaultBranch: "main",
        visibility: "private",
        setupStatus: "not_configured",
      },
    });
    await prisma.$transaction(async (transaction) => {
      await transaction.scmRepositoryIdentity.create({
        data: {
          scmRepositoryIdentityId,
          provider: "github",
          normalizedSourceBaseUrl: "https://github.com",
          externalRepositoryId: `external-${suffix}`,
          currentWorkspaceId: workspaceId,
          currentRepositoryConnectionId: repositoryConnectionId,
          createdAt: now,
          boundAt: now,
        },
      });
      await transaction.repositoryConnection.update({
        where: { id: repositoryConnectionId },
        data: { scmRepositoryIdentityId },
      });
    });
    await prisma.reviewProtocolLimitsV2.create({
      data: {
        protocolLimitsProfileId,
        limitsDigest: hash("1"),
        maxWorkSlots: 100,
        maxAttemptsPerSlot: 3,
        maxObservationBytes: 500_000,
        maxObservationFindings: 100,
        maxProjectionBytes: 1_000_000,
        maxProjectionFindings: 200,
        maxPublicationOperations: 100,
        maxPublicationChunks: 100,
        maxPublicationBodyBytes: 500_000,
        maxRequestBatchSize: 50,
        maxLeaseDurationMs: 60_000,
        maxResultReportDurationMs: 120_000,
        maxReconciliationDurationMs: 3_600_000,
        registeredAt: now,
      },
    });
    await prisma.reviewOperationalSloProfileV2.create({
      data: {
        operationalSloProfileId,
        sloDigest: hash("2"),
        integrationEventDeliveryMs: 60_000,
        outboxClaimAgeMs: 60_000,
        missingCompletionProcessMs: 60_000,
        dueCompletionProcessMs: 60_000,
        publicationReconciliationMs: 60_000,
        v1DrainMs: 60_000,
        admissionMs: 60_000,
        pruningBacklogAgeMs: 60_000,
        ownerRefs: ["reviewrouter"],
        runbookRefs: ["runbook"],
        registeredAt: now,
      },
    });
    await prisma.producerRelease.create({
      data: {
        producerReleaseId,
        distributionKind: "hosted_composite",
        actionCommitSha: "a".repeat(40),
        runtimeCommitSha: "b".repeat(40),
        wrapperEntrypointDigest: hash("3"),
        runtimeEntrypointDigest: hash("4"),
        schemaDigest: hash("5"),
        capabilityProfile: "exact_revision_v2",
        protocolLimitsProfileId,
        operationalSloProfileId,
        state: "registered",
        registeredAt: now,
      },
    });
    await prisma.reviewRunAuthorization.create({
      data: {
        authorizationId,
        workspaceId,
        repositoryConnectionId,
        scmRepositoryIdentityId,
        pullRequestNumber: 42,
        sourceRunId: "run-1",
        sourceRunAttempt: "1",
        workflowIdentityHash: hash("0"),
        baseSha: "a".repeat(40),
        mergeBaseSha: "b".repeat(40),
        headSha: "c".repeat(40),
        reviewRevisionHash: hash("b"),
        trustDomain: "trusted_managed",
        producerReleaseId,
        selectedProtocolVersion: "review-action-v2",
        schemaDigest: hash("5"),
        protocolLimitsProfileId,
        operationalSloProfileId,
        mutationEpoch: 1n,
        providerVoteLanes: [],
        authorizationSafetyDecisionHash: hash("6"),
        protocolOfferHash: hash("7"),
        oidcReplayKeyHash: hash("8"),
        tokenSigningKeyId: "test-key",
        tokenIssuer: "reviewrouter-review-run-control",
        tokenAudience: "review_run",
        state: "active",
        expiresAt: new Date(now.getTime() + 30 * 60_000),
        maxExpiresAt: new Date(now.getTime() + 60 * 60_000),
        createdAt: now,
      },
    });
  }
});
