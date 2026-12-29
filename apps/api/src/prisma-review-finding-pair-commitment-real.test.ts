import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  findingPairPlanDescriptorDigest,
  findingPairPlanContract,
  findingPairRequestPolicyDigestV1,
  findingPairResponseSchemaDigestV1,
  findingPairRoutePolicyDigestV1,
  extractReviewLifecycleClaimV1,
  lifecycleVerificationContract,
  lifecycleVerificationDescriptorDigest,
  reviewFindingPairLeasePlanV1Prefix,
  reviewFindingPairLeaseManifestV1Preimage,
  reviewFindingPairLeaseInvocationV1Preimage,
} from "@reviewrouter/shared";
import {
  normalizeProviderInvocationManifest,
  canonicalizeProviderInvocationManifest,
  serializeProviderInvocationManifestCanonicalWireJson,
  providerInvocationIdentityPreimage,
  ReviewTaskKind as EvidenceTaskKind,
  ProviderExecutionProfile,
} from "@reviewrouter/features-review-evidence";
import { providerInvocationManifestV1GoldenFixture } from "@reviewrouter/protocol-review-action-v2";
import {
  workspacePolicyFixture,
  workspaceProviderFixture,
} from "../../../packages/features/review-config/src/tests/current-policy-fixture";
import {
  lifecycleVerificationCapabilityHash,
  lifecycleVerificationOutputSchemaHash,
} from "./review-lifecycle-verification";
import { assertStagedV7LifecyclePlanWithinTransaction } from "./review-lifecycle-v7-plan-gate";
import { validateFindingPairLeaseManifestWithinTransaction } from "./review-finding-pair-lease-manifest";
import {
  canonicalReviewAssignmentManifestHashPreimage,
  canonicalReviewAssignmentManifestJson,
  canonicalReviewExecutionPlanHashPreimage,
  validateReviewAssignmentManifest,
  type ReviewWorkSlotPlan,
} from "@reviewrouter/features-review-executions";
import { prepareFindingPairRequest } from "./review-finding-pair-prepare-request";
import { readVerifiedFindingPairLiveSource } from "./review-finding-pair-live-source";
import { validateFindingPairFrozenPlan } from "./review-finding-pair-frozen-plan";
import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";
import {
  executionToDomain,
  stagedPairExecutionV3ToDomain,
} from "../../../packages/features/review-executions/src/infrastructure/prisma/prisma-review-execution-mappers";
import {
  findingPairCanonicalJson,
  canonicalJson,
  createReviewRunRuntimeSnapshotV6,
  createReviewRunRuntimeSnapshotV7,
  parseReviewRunRuntimeSnapshotV7,
  parseReviewRunRuntimeSnapshotV6,
  parseReviewRunRuntimeSnapshot,
  type FindingPairCommitmentV1,
} from "@reviewrouter/features-review-run-control";
import {
  findingPairFindingHash,
  findingPairTargetHash,
  PrismaReviewFindingPairCommitmentRepository,
} from "@reviewrouter/features-review-run-control/composition";
import { createReviewDispatchDatabaseFixture } from "./test-support/review-dispatch-database-fixture";
import {
  findingPairRequestedRouteHash,
  validateFindingPairFrozenCapability,
} from "./review-finding-pair-capability";

const url = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const db = url ? describe : describe.skip;
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
db.each([false, true])("pair V7=%s", (v7) => {
  const prefix = `pair-commitment-test-${randomUUID()}`;
  let fixture: Awaited<ReturnType<typeof createReviewDispatchDatabaseFixture>>;
  let legacyClaim: Awaited<
    ReturnType<
      Awaited<
        ReturnType<typeof createReviewDispatchDatabaseFixture>
      >["acquireClaim"]
    >
  >;
  let repository: PrismaReviewFindingPairCommitmentRepository;
  let authority: Parameters<
    PrismaReviewFindingPairCommitmentRepository["commit"]
  >[0];
  let commitment: FindingPairCommitmentV1;
  let secondPair: unknown;
  const observationId = `${prefix}-observation`;
  let capabilityHash: string;
  const lifecycleCapability = {
    extensionId: lifecycleVerificationContract.extensionId,
    descriptorDigest: lifecycleVerificationDescriptorDigest,
    executor: lifecycleVerificationContract.executor,
    modelTransport: "account_gateway",
    providerIndex: 0,
    providerKind: "codex",
    model: "model",
    maxDispatches: 2,
    maxPromptBytes: 8192,
    maxResponseBytes: 8192,
    maxOutputTokens: 4096,
    deadlineMs: 10000,
    attemptBudget: 1,
  };
  beforeAll(async () => {
    const deadline = new Date(Math.floor((Date.now() + 600_000) / 1000) * 1000);
    const agentProfile = {
      profileRef: "codex-approved",
      agentKind: "codex",
      binarySha256: "a".repeat(64),
      packageVersion: "1.2.3",
      modelTransports: ["account_gateway"],
      contextGateway: true,
      cancellation: true,
    };
    const allocation = {
      allocationId: "allocation",
      bindingId: "binding",
      connectionId: "connection",
      bindingRevision: 1,
      policySubject: "binding",
      policyRevision: 1,
      permittedAccountRef: "account",
      profileRef: "profile",
      invocationId: "invocation",
      attemptId: "attempt",
      operationId: "operation",
      limits: {
        requests: 8,
        concurrency: 1,
        requestBytes: 16384,
        outputBytes: 16384,
        tokens: v7 ? 4096 : 1024,
      },
    };
    const vote = digest(`${prefix}-vote`);
    const baseJson = canonicalJson({
      snapshotVersion: 4,
      configurationSource: "workspace",
      configurationVersion: 1,
      workspaceConfigurationVersion: 1,
      repositoryConfigurationVersion: null,
      effectivePolicyDigest: `sha256:${digest("policy")}`,
      producer: {
        producerReleaseId: `${prefix}-release`,
        actionCommitSha: "a".repeat(40),
        runtimeCommitSha: "b".repeat(40),
      },
      configurationCanonicalJson: canonicalJson(
        v7
          ? {
              ...workspacePolicyFixture,
              providers: [
                {
                  ...workspaceProviderFixture,
                  authMode: "codex_account_gateway",
                  model: "model",
                  gatewayBindingId: "binding",
                  gatewayProfileRef: "profile",
                },
              ],
            }
          : {
              schemaVersion: 3,
              providers: [
                {
                  authMode: "codex_account_gateway",
                  gatewayBindingId: "binding",
                  gatewayProfileRef: "profile",
                  model: "model",
                  reasoningEffort: "high",
                  agenticContext: true,
                  fastMode: false,
                },
              ],
            },
      ),
      ...(v7 ? { lifecycleVerificationCapability: lifecycleCapability } : {}),
      deadline: deadline.toISOString(),
      primaryReviewerId: "reviewer",
      maxParallelReviewers: 1,
      inlineMinAgreement: 1,
      reviewers: [
        {
          reviewerId: "reviewer",
          providerIndex: 0,
          providerVoteIdentityHash: vote,
          required: true,
          transport: {
            kind: "account_gateway",
            allocationId: allocation.allocationId,
          },
          requestedModel: "model",
          reasoningEffort: "high",
          agenticContext: true,
          fastMode: false,
          agentProfile,
          agentProfileDigest: digest("agent"),
          concurrencyGroupId: allocation.allocationId,
          investigationGrant: null,
        },
      ],
      allocations: [allocation],
    });
    const base = parseReviewRunRuntimeSnapshot(baseJson);
    if (!base || base.snapshotVersion !== 4)
      throw new Error("fixture_v4_invalid");
    const capability = {
      extensionId: findingPairPlanContract.extensionId,
      version: 1 as const,
      descriptorDigest:
        findingPairPlanDescriptorDigest as typeof findingPairPlanDescriptorDigest,
      executor: findingPairPlanContract.executor,
      providerIndex: 0,
      providerKind: "codex",
      providerVoteIdentityHash: vote,
      model: "model",
      modelTransport: "account_gateway" as const,
      protocol: "openai-responses" as const,
      routeIdentityHash: findingPairRequestedRouteHash(baseJson),
      maxDispatches: 1 as const,
      attemptBudget: 1 as const,
      maxPairs: 2,
      maxPromptBytes: 8192,
      maxResponseBytes: 8192,
      maxOutputTokens: 1024,
      deadlineMs: 10000,
      promptVersion: findingPairPlanContract.promptVersion,
      policyDigest: v7
        ? findingPairRequestPolicyDigestV1
        : digest("pair-policy"),
      outputSchemaDigest: v7
        ? findingPairResponseSchemaDigestV1
        : digest("pair-output"),
    };
    capabilityHash = digest(canonicalJson(capability));
    const profile = {
      extensionId: findingPairPlanContract.extensionId,
      descriptorDigest:
        findingPairPlanDescriptorDigest as typeof findingPairPlanDescriptorDigest,
      policyDigest: capability.policyDigest,
      outputSchemaDigest: capability.outputSchemaDigest,
      ...(v7
        ? {
            routePolicyVersion: 1 as const,
            routePolicyDigest:
              findingPairRoutePolicyDigestV1 as typeof findingPairRoutePolicyDigestV1,
          }
        : {}),
    };
    const v6 = canonicalJson(
      createReviewRunRuntimeSnapshotV6(base, capability),
    );
    fixture = await createReviewDispatchDatabaseFixture(url!, prefix, {
      skipInitialLease: true,
      deadlineAt: deadline,
      authorizationDeadlineAt: deadline,
      runtimeSnapshotCanonicalJson: v7
        ? canonicalJson(createReviewRunRuntimeSnapshotV7(v6, profile))
        : v6,
      findingPairProfile: profile,
      ...(v7
        ? {
            lifecycleVerificationProfile: {
              extensionId: lifecycleVerificationContract.extensionId,
              descriptorDigest: lifecycleVerificationDescriptorDigest,
            },
          }
        : {}),
    });
    const { prisma, scope, executionId } = fixture;
    await prisma.reviewExecutionWorkSlotV2.update({
      where: {
        executionId_workSlotId: { executionId, workSlotId: "discovery" },
      },
      data: { providerKind: "ocr" },
    });
    const discoveryClaim = await fixture.acquireClaim(0);
    await fixture.releaseClaim(discoveryClaim);
    const claim = await fixture.acquireClaim(1);
    legacyClaim = claim;
    const execution = await prisma.reviewExecutionV2.findUniqueOrThrow({
      where: { executionId },
    });
    const auth = await prisma.reviewRunAuthorization.findUniqueOrThrow({
      where: { authorizationId: claim.authorizationId },
    });
    const target = (number: number) => ({
      targetId: `${prefix}-target-${number}`,
      threadId: `${prefix}-thread-${number}`,
      fingerprint: `${prefix}-marker-${number}`,
      parentId: `${prefix}-parent-${number}`,
      parentCreatedAt: "2026-10-20T00:00:00.000Z",
      parentUpdatedAt: "2026-10-20T00:00:00.000Z",
      parentBodyHash: digest(
        v7
          ? "**Major - Broken handling**\n\nThe error is ignored."
          : `body-${number}`,
      ),
      claimHash: v7
        ? digest(
            `${lifecycleVerificationContract.executor}:claim\0${canonicalJson(extractReviewLifecycleClaimV1("**Major - Broken handling**\n\nThe error is ignored.", null))}`,
          )
        : digest(`claim-${number}`),
      commentStateHash: digest(`comment-${number}`),
      ledgerWatermark: "0",
      originalPath: "src/a.ts",
      currentPath: v7 ? "src/a.ts" : null,
      originalLine: 1,
      currentLine: null,
      severity: "major" as const,
      resolutionHistory: {
        historyCut: "2026-10-19T00:00:00.000Z",
        guardVersion: v7 ? "1" : "0",
        state: v7
          ? ("no_prior_since_creation" as const)
          : ("before_cut_unobserved" as const),
      },
    });
    const target1 = target(1);
    const target2 = target(2);
    const finding = {
      category: "security",
      normalizedFailureModeHash: digest("issue"),
      severity: "major",
      title: "Access",
      message: "Check the authorization role",
      evidence: [],
      path: "src/a.ts",
      startLine: 1,
      endLine: 1,
      placementConfidence: 0.75,
      suggestion: null,
    };
    const payload = {
      payloadVersion: 2,
      normalizedFindings: [finding],
      normalizedLifecycleRevalidations: [],
      safeUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    };
    const payloadHash = digest(findingPairCanonicalJson(payload));
    const inventoryHash = digest(`${prefix}-inventory`);
    await prisma.reviewExecutionWorkSlotV2.update({
      where: {
        executionId_workSlotId: { executionId, workSlotId: claim.workSlotId },
      },
      data: { taskKind: "finding_pair_verification" },
    });
    await prisma.reviewExecutionWorkSlotV2.update({
      where: {
        executionId_workSlotId: { executionId, workSlotId: "lifecycle-3" },
      },
      data: { taskKind: "pr_description" },
    });
    await prisma.reviewExecutionWorkSlotV2.update({
      where: {
        executionId_workSlotId: { executionId, workSlotId: "discovery" },
      },
      data: { providerKind: "ocr" },
    });
    const slots = await prisma.reviewExecutionWorkSlotV2.findMany({
      where: { executionId },
      orderBy: { planOrdinal: "asc" },
    });
    const discoverySlot = slots.find(
      (slot) => slot.workSlotId === "discovery",
    )!;
    const targets = [target1, target2];
    const manifest = validateReviewAssignmentManifest(
      {
        manifestVersion: 3,
        assignments: slots
          .map((slot) => ({
            workSlotId: slot.workSlotId,
            paths: slot.workSlotId === "discovery" ? ["src/a.ts"] : [],
          }))
          .sort((left, right) =>
            left.workSlotId < right.workSlotId
              ? -1
              : left.workSlotId > right.workSlotId
                ? 1
                : 0,
          ),
        eligiblePaths: ["src/a.ts"],
        uncoveredPaths: [],
        excludedPaths: [],
        lifecyclePlan: {
          version: 1,
          capabilityHash: v7
            ? lifecycleVerificationCapabilityHash(lifecycleCapability as never)
            : digest("capability"),
          descriptorDigest: v7
            ? lifecycleVerificationDescriptorDigest
            : `sha256:${digest("descriptor")}`,
          policyDigest: digest("policy"),
          inventoryHash,
          inventoryCount: 2,
          dispositionCounts: {
            eligible: 2,
            manual: 0,
            unsupported: 0,
            capped: 0,
            unavailable: 0,
            resolved: 0,
          },
          participantRoster: [
            { providerVoteIdentityHash: slots[1]!.providerVoteIdentityHash },
          ],
          targets,
          assignments: [
            {
              workSlotId: "lifecycle-2",
              packetHash: digest("packet"),
              targetIds: targets.map((item) => item.targetId),
              lifecycleTargetSetHash: digest(findingPairCanonicalJson(targets)),
              liveLifecycleStateHash: digest("live-state"),
            },
          ],
        },
        pairPlan: {
          version: 1,
          capabilityHash,
          descriptorDigest: findingPairPlanDescriptorDigest,
          policyDigest: capability.policyDigest,
          outputSchemaDigest: capability.outputSchemaDigest,
          inventoryHash,
          liveLifecycleStateHash: digest("live-state"),
          targets,
          assignment: {
            workSlotId: claim.workSlotId,
            targetIds: targets.map((item) => item.targetId),
          },
        },
      },
      slots.map((slot) => slot.workSlotId),
    );
    const assignmentManifestHash = digest(
      canonicalReviewAssignmentManifestHashPreimage(
        canonicalReviewAssignmentManifestJson(manifest),
      ),
    );
    const workSlots = slots.map((slot) => ({
      workSlotId: slot.workSlotId,
      taskKind: slot.taskKind,
      providerKind: slot.providerKind,
      providerVoteIdentityHash: slot.providerVoteIdentityHash,
      shardKey: slot.shardKey,
      required: slot.required,
      attemptBudget: slot.attemptBudget,
      retryPolicyVersion: slot.retryPolicyVersion,
    })) as unknown as readonly ReviewWorkSlotPlan[];
    const planHash = digest(
      canonicalReviewExecutionPlanHashPreimage({
        assignmentManifestHash,
        compatibilityKey: execution.compatibilityKey,
        reviewRevisionHash: execution.reviewRevisionHash,
        workSlots,
      }),
    );
    await prisma.reviewExecutionV2.update({
      where: { executionId },
      data: {
        assignmentManifestVersion: 3,
        assignmentManifestHash,
        assignmentManifestJson: manifest,
        planHash,
      },
    });
    expect(
      validateFindingPairFrozenPlan(
        await prisma.reviewExecutionV2.findUniqueOrThrow({
          where: { executionId },
        }),
        slots,
      ),
    ).toBe(true);
    const now = new Date();
    await prisma.reviewEvidenceObservation.create({
      data: {
        observationId,
        ...scope,
        manifestKey: discoveryClaim.preparedManifestKey,
        providerInvocationKey: discoveryClaim.providerInvocationKey,
        providerVoteIdentityHash: discoverySlot.providerVoteIdentityHash,
        manifestVersion: 1,
        providerKind: "ocr",
        requestedModel: "model",
        actualModel: "model",
        providerRuntimeVersion: "fixture",
        taskKindSet: ["finding_discovery"],
        producerReleaseId: auth.producerReleaseId,
        selectedProtocolVersion: auth.selectedProtocolVersion,
        trustedCapabilityProfile: "fixture",
        executionProfile: "prompt_only_envelope_v1",
        trustDomain: "trusted_managed",
        authorizationScopeHash: digest("scope"),
        sourceBaseSha: auth.baseSha,
        sourceMergeBaseSha: auth.mergeBaseSha,
        sourceHeadSha: auth.headSha,
        sourceReviewRevisionHash: auth.reviewRevisionHash,
        sourcePlanHash: planHash,
        sourceExecutionId: executionId,
        sourceWorkSlotId: "discovery",
        sourceAuthorizationId: auth.authorizationId,
        evidenceWriteSafetyDecisionHash: digest("safety"),
        sourceRunId: auth.sourceRunId,
        sourceRunAttempt: "1",
        attemptId: `${prefix}-attempt-0`,
        sourceLeaseId: discoveryClaim.leaseId,
        sourceFencingToken: discoveryClaim.fencingToken,
        payloadJson: payload,
        payloadHash,
        byteCount: Buffer.byteLength(findingPairCanonicalJson(payload)),
        findingCount: 1,
        qualityFlagsJson: [],
        transportAttemptCount: 1,
        createdAt: now,
        reuseExpiresAt: new Date(now.getTime() + 60_000),
        retainUntil: new Date(now.getTime() + 120_000),
      },
    });
    const refId = `${prefix}-ref`;
    await prisma.reviewExecutionObservationRefV2.create({
      data: {
        observationRefId: refId,
        executionId,
        workSlotId: "discovery",
        providerInvocationKey: discoveryClaim.providerInvocationKey,
        observationId,
        providerVoteIdentityHash: discoverySlot.providerVoteIdentityHash,
        attachmentKind: "fresh_lease",
        eligibilityPolicyVersion: "fixture",
        sourceExecutionId: executionId,
        sourceLeaseId: discoveryClaim.leaseId,
        sourceFencingToken: discoveryClaim.fencingToken,
        payloadHash,
        byteCount: Buffer.byteLength(findingPairCanonicalJson(payload)),
        findingCount: 1,
        attachedAt: now,
      },
    });
    await prisma.reviewExecutionWorkSlotV2.update({
      where: {
        executionId_workSlotId: { executionId, workSlotId: "discovery" },
      },
      data: {
        state: "satisfied",
        acceptedObservationRefId: refId,
        providerKind: "ocr",
      },
    });
    const pair = (target: typeof target1) => ({
      observationId,
      payloadHash,
      findingIndex: 0,
      findingHash: findingPairFindingHash(finding),
      targetId: target.targetId,
      fingerprint: target.fingerprint,
      targetStateHash: findingPairTargetHash(target),
    });
    commitment = {
      version: 1,
      executionId,
      workSlotId: claim.workSlotId,
      reviewRevisionHash: auth.reviewRevisionHash,
      headSha: auth.headSha,
      staticPlanHash: planHash,
      inventoryHash,
      pairs: [pair(target1)],
    };
    authority = {
      authorizationId: claim.authorizationId,
      workspaceId: scope.workspaceId,
      repositoryConnectionId: scope.repositoryConnectionId,
      leaseId: claim.leaseId,
      leaseCapabilityId: claim.leaseCapabilityId,
      ownerIdHash: claim.ownerIdHash,
      fencingToken: claim.fencingToken,
    };
    repository = new PrismaReviewFindingPairCommitmentRepository(prisma, {
      lockSelection: async () => true,
      validateFrozenPlan: validateFindingPairFrozenPlan,
      validateFrozenCapability: validateFindingPairFrozenCapability,
    });
    secondPair = pair(target2);
    if (v7) {
      const binding = canonicalJson({
        bindingVersion: 1,
        operationId: allocation.operationId,
        executionRef: "test-execution",
        accountRef: allocation.permittedAccountRef,
        authorizationEpoch: 1,
        deadline: deadline.toISOString(),
      });
      await prisma.reviewRunGatewayAllocationExecution.create({
        data: {
          authorizationId: authority.authorizationId,
          allocationId: allocation.allocationId,
          gatewayExecutionCanonicalJson: binding,
        },
      });
    }
  });
  afterAll(async () => {
    if (!fixture) return;
    await fixture.prisma.reviewExecutionObservationRefV2.deleteMany({
      where: { observationId },
    });
    await fixture.prisma.reviewEvidenceObservation.deleteMany({
      where: { observationId },
    });
    if (v7)
      await fixture.prisma.reviewRunGatewayAllocationExecution.updateMany({
        where: { authorizationId: authority.authorizationId },
        data: { cleanupCompletedAt: new Date() },
      });
    await fixture.dispose();
  });
  it.skipIf(!v7)(
    "prepares a V7 request from persisted evidence and rejects revoked lease",
    async () => {
      const storedAuthForLease =
        await fixture.prisma.reviewRunAuthorization.findUniqueOrThrow({
          where: { authorizationId: authority.authorizationId },
        });
      const storedExecutionForLease =
        await fixture.prisma.reviewExecutionV2.findUniqueOrThrow({
          where: { executionId: commitment.executionId },
        });
      const storedSlotsForLease =
        await fixture.prisma.reviewExecutionWorkSlotV2.findMany({
          where: { executionId: commitment.executionId },
          orderBy: { planOrdinal: "asc" },
        });
      expect(() =>
        executionToDomain(storedExecutionForLease, storedSlotsForLease),
      ).toThrow("review_execution_pair_v3_not_enabled");
      expect(() =>
        executionToDomain(
          storedExecutionForLease,
          storedSlotsForLease.filter(
            (slot) => slot.taskKind !== "finding_pair_verification",
          ),
        ),
      ).toThrow("review_execution_pair_v3_not_enabled");
      const mapped = stagedPairExecutionV3ToDomain(
        storedExecutionForLease,
        storedSlotsForLease,
      );
      expect(mapped.assignmentManifestVersion).toBe(3);
      expect(
        mapped.workSlots.find(
          (entry) => entry.workSlotId === commitment.workSlotId,
        )?.taskKind,
      ).toBe("finding_pair_verification");
      expect(() =>
        stagedPairExecutionV3ToDomain(
          { ...storedExecutionForLease, assignmentManifestVersion: 2 },
          storedSlotsForLease,
        ),
      ).toThrow("review_execution_pair_v3_required");
      expect(() =>
        stagedPairExecutionV3ToDomain(
          storedExecutionForLease,
          storedSlotsForLease.map((slot) =>
            slot.workSlotId === commitment.workSlotId
              ? { ...slot, required: true }
              : slot,
          ),
        ),
      ).toThrow("review_execution_pair_v3_invalid");
      expect(() =>
        stagedPairExecutionV3ToDomain(
          storedExecutionForLease,
          storedSlotsForLease.map((slot) =>
            slot.workSlotId === "discovery"
              ? { ...slot, taskKind: "code_review" as const }
              : slot,
          ),
        ),
      ).toThrow("review_execution_task_kind_not_supported");
      const v7ForLease = parseReviewRunRuntimeSnapshotV7(
        storedAuthForLease.runtimeSnapshotCanonicalJson!,
      );
      const v6ForLease = parseReviewRunRuntimeSnapshotV6(
        v7ForLease.baseSnapshotCanonicalJson,
      );
      const baseForLease = parseReviewRunRuntimeSnapshot(
        v6ForLease.baseSnapshotCanonicalJson,
      );
      const assignmentForLease = validateReviewAssignmentManifest(
        storedExecutionForLease.assignmentManifestJson,
        storedSlotsForLease.map((slot) => slot.workSlotId),
      );
      if (
        !baseForLease ||
        baseForLease.snapshotVersion !== 4 ||
        !v6ForLease.pairCapability ||
        assignmentForLease.manifestVersion !== 3 ||
        !assignmentForLease.pairPlan
      )
        throw new Error("v7_lease_fixture_invalid");
      const staticManifest = {
        version: 1,
        purpose: "finding_pair_verification",
        authorizationId: authority.authorizationId,
        producerReleaseId: storedAuthForLease.producerReleaseId,
        executionId: commitment.executionId,
        workSlotId: commitment.workSlotId,
        reviewerId: baseForLease.primaryReviewerId,
        allocationId: v6ForLease.allocationId,
        headSha: storedAuthForLease.headSha,
        reviewRevisionHash: storedAuthForLease.reviewRevisionHash,
        snapshotHash: digest(storedAuthForLease.runtimeSnapshotCanonicalJson!),
        staticPlanHash: storedExecutionForLease.planHash,
        assignmentManifestHash: storedExecutionForLease.assignmentManifestHash!,
        pairPlanHash: digest(
          `${reviewFindingPairLeasePlanV1Prefix}${canonicalJson(assignmentForLease.pairPlan)}`,
        ),
        capabilityHash: digest(canonicalJson(v6ForLease.pairCapability)),
        providerVoteIdentityHash:
          v6ForLease.pairCapability.providerVoteIdentityHash,
        routeIdentityHash: v6ForLease.pairCapability.routeIdentityHash,
        routePolicyDigest: v7ForLease.routePolicyDigest,
        policyDigest: v6ForLease.pairCapability.policyDigest,
        outputSchemaDigest: v6ForLease.pairCapability.outputSchemaDigest,
        normalization: "gateway-responses-v1",
        model: v6ForLease.pairCapability.model,
        requestBuilderVersion: 1,
        attemptOrdinal: 1,
      };
      const validateLeaseManifest = (candidate: unknown) =>
        fixture.prisma.$transaction((tx) =>
          validateFindingPairLeaseManifestWithinTransaction(tx, candidate),
        );
      const checked = await validateLeaseManifest(staticManifest);
      expect(checked.manifestKey).toBe(
        digest(reviewFindingPairLeaseManifestV1Preimage(staticManifest)),
      );
      expect(checked.providerInvocationKey).toBe(
        digest(
          reviewFindingPairLeaseInvocationV1Preimage(
            checked.manifestKey,
            staticManifest.providerVoteIdentityHash,
          ),
        ),
      );
      for (const changed of [
        { snapshotHash: "0".repeat(64) },
        { staticPlanHash: "0".repeat(64) },
        { assignmentManifestHash: "0".repeat(64) },
        { pairPlanHash: "0".repeat(64) },
        { capabilityHash: "0".repeat(64) },
        { providerVoteIdentityHash: "0".repeat(64) },
        { routeIdentityHash: "0".repeat(64) },
        { routePolicyDigest: "0".repeat(64) },
        { policyDigest: "0".repeat(64) },
        { outputSchemaDigest: "0".repeat(64) },
        { reviewerId: "foreign-reviewer" },
        { allocationId: "foreign-allocation" },
        { model: "foreign-model" },
        { normalization: "codex-subscription-v1" },
      ])
        await expect(
          validateLeaseManifest({ ...staticManifest, ...changed }),
        ).rejects.toThrow("finding_pair_lease_manifest_denied");
      await expect(fixture.repository.claim(legacyClaim)).rejects.toMatchObject(
        {
          code: "gateway_v6_dispatch_unavailable",
        },
      );
      await repository.commit(authority, commitment);
      const capture = await repository.readForRequestV7(authority, commitment);
      const sameTransactionCapture = await fixture.prisma.$transaction((tx) =>
        repository.readForRequestV7WithinTransaction(tx, authority, commitment),
      );
      expect(sameTransactionCapture).toEqual(capture);
      await expect(
        repository.readForRequestV7WithinTransaction(
          fixture.prisma as never,
          authority,
          commitment,
        ),
      ).rejects.toThrow("finding_pair_commitment_denied");
      const witness = capture.pairs[0]!.target;
      const body = "**Major - Broken handling**\n\nThe error is ignored.";
      const target = {
        targetId: witness.targetId,
        threadId: witness.threadId,
        markerFingerprint: witness.fingerprint,
        threadStateHash: witness.commentStateHash,
        isResolved: false,
        parentOwnedByIntegration: true,
        hasRelevantInteractionAfterParent: false,
        parentCreatedAt: new Date(String(witness.parentCreatedAt)),
        parentCommentId: witness.parentId,
        parentBodyHash: witness.parentBodyHash,
        lastRelevantChangeAt: new Date(String(witness.parentCreatedAt)),
      };
      const observation = {
        targetId: witness.targetId,
        body,
        diffHunk: null,
        parentUpdatedAt: witness.parentUpdatedAt,
        parentPath: "src/a.ts",
        parentLine: null,
        parentOriginalLine: 1,
        threadPath: "src/a.ts",
        threadLine: null,
        threadOriginalLine: 1,
      };
      const source = {
        provider: "github",
        resolveForReview: async () => ({
          status: "available",
          reviewedHeadSha: commitment.headSha,
          commandLedgerWatermark: 0n,
          targets: [target],
          observations: [observation],
        }),
      };
      const history = {
        read: async () => [
          {
            threadId: witness.threadId,
            version: 1,
            historyCut: {
              activatedAt: "2026-10-19T00:00:00.000Z",
              activationVersion: 1,
              writerDigest: "c".repeat(64),
            },
            confirmed: null,
            pending: [],
          },
        ],
      };
      const input = {
        repository,
        authority,
        commitment,
        source: source as never,
        history: history as never,
      };
      expect(
        await readVerifiedFindingPairLiveSource({
          source: source as never,
          history: history as never,
          scope: capture.route.scope,
          expectedHead: commitment.headSha,
          witness: witness as never,
          maxPromptBytes: capture.route.maxPromptBytes,
        }),
      ).not.toBeNull();
      const result = await prepareFindingPairRequest(input);
      expect(result).not.toBeNull();
      expect(result!.engineWireHash).toBe(
        digest(Buffer.from(result!.engineWireBytes).toString("utf8")),
      );
      expect(result!.upstreamWireHash).toBe(
        digest(Buffer.from(result!.upstreamWireBytes).toString("utf8")),
      );
      expect(capture.route.normalization).toBe("gateway-responses-v1");
      observation.body += " human edit";
      expect(await prepareFindingPairRequest(input)).toBeNull();
      observation.body = body;
      await fixture.prisma.reviewInvocationLeaseV2.update({
        where: { leaseId: legacyClaim.leaseId },
        data: { state: "released" },
      });
      expect(await prepareFindingPairRequest(input)).toBeNull();
      const execution =
        await fixture.prisma.reviewExecutionV2.findUniqueOrThrow({
          where: { executionId: commitment.executionId },
        });
      const frozen = execution.assignmentManifestJson as unknown as {
        lifecyclePlan: {
          assignments: {
            packetHash: string;
            lifecycleTargetSetHash: string;
            liveLifecycleStateHash: string;
          }[];
        };
      };
      const assignment = frozen.lifecyclePlan.assignments[0]!;
      const invocation = normalizeProviderInvocationManifest({
        ...providerInvocationManifestV1GoldenFixture.input,
        taskKindSet: [EvidenceTaskKind.LifecycleRevalidation],
        providerKind: "codex" as never,
        requestedModel: "model",
        providerPolicyVersion: lifecycleVerificationContract.policyVersion,
        providerCapabilityHash: lifecycleVerificationCapabilityHash(
          lifecycleCapability as never,
        ),
        outputSchemaHash: lifecycleVerificationOutputSchemaHash,
        executionProfile: ProviderExecutionProfile.PromptOnlyEnvelopeV1,
        contextManifestHash: assignment.packetHash,
        lifecycleTargetSetHash: assignment.lifecycleTargetSetHash,
        liveLifecycleStateHash: assignment.liveLifecycleStateHash,
      });
      const manifestKey = createHash("sha256")
        .update(canonicalizeProviderInvocationManifest(invocation))
        .digest("hex");
      const providerInvocationKey = createHash("sha256")
        .update(
          providerInvocationIdentityPreimage(
            manifestKey,
            digest(`${prefix}-vote`),
          ),
        )
        .digest("hex");
      // Staged repository fixture: the production execution mapper does not
      // yet admit pair slots, so this is not a scheduler/lease E2E assertion.
      const pairLease =
        await fixture.prisma.reviewInvocationLeaseV2.findUniqueOrThrow({
          where: { leaseId: legacyClaim.leaseId },
        });
      const { fencingToken: _oldFence, ...leaseData } = pairLease;
      const lifecycleLease =
        await fixture.prisma.reviewInvocationLeaseV2.create({
          data: {
            ...leaseData,
            leaseId: `${prefix}-lifecycle-seeded`,
            leaseCapabilityId: `${prefix}-lifecycle-cap`,
            attemptId: `${prefix}-lifecycle-attempt`,
            workSlotId: "lifecycle-2",
            state: "active",
            preparedManifestCanonicalJson:
              serializeProviderInvocationManifestCanonicalWireJson(invocation),
            preparedManifestKey: manifestKey,
            providerInvocationKey,
            acquireRequestIdHash: digest(`${prefix}-lifecycle-acquire`),
            acquireRequestHash: digest(`${prefix}-lifecycle-request`),
          },
        });
      await fixture.prisma.reviewExecutionWorkSlotV2.update({
        where: {
          executionId_workSlotId: {
            executionId: commitment.executionId,
            workSlotId: lifecycleLease.workSlotId,
          },
        },
        data: { state: "leased", activeLeaseId: lifecycleLease.leaseId },
      });
      const gate = (leaseId: string) =>
        fixture.prisma.$transaction((tx) =>
          assertStagedV7LifecyclePlanWithinTransaction(tx, {
            authorizationId: authority.authorizationId,
            executionId: commitment.executionId,
            workSlotId: lifecycleLease.workSlotId,
            leaseId,
          }),
        );
      await expect(gate(lifecycleLease.leaseId)).resolves.toBeUndefined();
      await fixture.prisma.$transaction(async (tx) => {
        await assertStagedV7LifecyclePlanWithinTransaction(tx, {
          authorizationId: authority.authorizationId,
          executionId: commitment.executionId,
          workSlotId: lifecycleLease.workSlotId,
          leaseId: lifecycleLease.leaseId,
        });
        const storedAuth = await tx.reviewRunAuthorization.findUniqueOrThrow({
          where: { authorizationId: authority.authorizationId },
        });
        const storedRelease = await tx.producerRelease.findUniqueOrThrow({
          where: { producerReleaseId: storedAuth.producerReleaseId },
        });
        const storedExecution = await tx.reviewExecutionV2.findUniqueOrThrow({
          where: { executionId: commitment.executionId },
        });
        const storedSlots = await tx.reviewExecutionWorkSlotV2.findMany({
          where: { executionId: commitment.executionId },
          orderBy: { planOrdinal: "asc" },
        });
        expect(
          validateFindingPairFrozenCapability(
            storedAuth,
            storedRelease,
            storedExecution,
            storedSlots,
          ),
        ).toBe(true);
        for (const field of [
          "capabilityHash",
          "policyDigest",
          "outputSchemaDigest",
        ] as const) {
          const changed = structuredClone(
            storedExecution.assignmentManifestJson,
          ) as { pairPlan: Record<string, unknown> };
          changed.pairPlan[field] = "0".repeat(64);
          expect(
            validateFindingPairFrozenCapability(
              storedAuth,
              storedRelease,
              {
                ...storedExecution,
                assignmentManifestJson:
                  changed as unknown as typeof storedExecution.assignmentManifestJson,
              },
              storedSlots,
            ),
          ).toBe(false);
        }
        expect(
          validateFindingPairFrozenCapability(
            storedAuth,
            { ...storedRelease, findingPairProfile: null },
            storedExecution,
            storedSlots,
          ),
        ).toBe(false);
        const v7Snapshot = parseReviewRunRuntimeSnapshotV7(
          storedAuth.runtimeSnapshotCanonicalJson!,
        );
        const v6Snapshot = parseReviewRunRuntimeSnapshotV6(
          v7Snapshot.baseSnapshotCanonicalJson,
        );
        const frozenBase = parseReviewRunRuntimeSnapshot(
          v6Snapshot.baseSnapshotCanonicalJson,
        );
        if (
          !frozenBase ||
          frozenBase.snapshotVersion !== 4 ||
          !v6Snapshot.pairCapability
        )
          throw new Error("missing_v7_capability");
        const smallerCapability = { ...v6Snapshot.pairCapability, maxPairs: 1 };
        const smallerV6 = canonicalJson(
          createReviewRunRuntimeSnapshotV6(frozenBase, smallerCapability),
        );
        const smallerV7 = canonicalJson(
          createReviewRunRuntimeSnapshotV7(
            smallerV6,
            storedRelease.findingPairProfile,
          ),
        );
        const changed = structuredClone(
          storedExecution.assignmentManifestJson,
        ) as { pairPlan: Record<string, unknown> };
        changed.pairPlan.capabilityHash = digest(
          canonicalJson(smallerCapability),
        );
        expect(
          validateFindingPairFrozenCapability(
            { ...storedAuth, runtimeSnapshotCanonicalJson: smallerV7 },
            storedRelease,
            {
              ...storedExecution,
              assignmentManifestJson:
                changed as unknown as typeof storedExecution.assignmentManifestJson,
            },
            storedSlots,
          ),
        ).toBe(false);
      });
      await expect(
        fixture.prisma.$transaction(async (tx) => {
          await tx.reviewInvocationLeaseV2.update({
            where: { leaseId: lifecycleLease.leaseId },
            data: { preparedManifestKey: "f".repeat(64) },
          });
          await expect(
            assertStagedV7LifecyclePlanWithinTransaction(tx, {
              authorizationId: authority.authorizationId,
              executionId: commitment.executionId,
              workSlotId: lifecycleLease.workSlotId,
              leaseId: lifecycleLease.leaseId,
            }),
          ).rejects.toThrow("lifecycle_v7_plan_denied");
          throw new Error("rollback_test_manifest_key");
        }),
      ).rejects.toThrow("rollback_test_manifest_key");
      await expect(
        fixture.prisma.$transaction(async (tx) => {
          await tx.reviewInvocationLeaseV2.update({
            where: { leaseId: lifecycleLease.leaseId },
            data: { providerInvocationKey: "f".repeat(64) },
          });
          await expect(
            assertStagedV7LifecyclePlanWithinTransaction(tx, {
              authorizationId: authority.authorizationId,
              executionId: commitment.executionId,
              workSlotId: lifecycleLease.workSlotId,
              leaseId: lifecycleLease.leaseId,
            }),
          ).rejects.toThrow("lifecycle_v7_plan_denied");
          throw new Error("rollback_test_invocation_key");
        }),
      ).rejects.toThrow("rollback_test_invocation_key");
      for (const changed of [
        { workspaceId: `${prefix}-foreign` },
        { repositoryConnectionId: `${prefix}-foreign` },
        { scmRepositoryIdentityId: `${prefix}-foreign` },
        { pullRequestNumber: 999 },
        { headSha: "0".repeat(40) },
        { reviewRevisionHash: "0".repeat(64) },
        { mutationEpoch: 2n },
      ]) {
        await expect(
          fixture.prisma.$transaction(async (tx) => {
            // Isolated superuser test only: exercise the application gate even
            // for impossible scope corruption normally stopped by DB FKs.
            await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
            await tx.reviewExecutionV2.update({
              where: { executionId: commitment.executionId },
              data: changed,
            });
            await expect(
              assertStagedV7LifecyclePlanWithinTransaction(tx, {
                authorizationId: authority.authorizationId,
                executionId: commitment.executionId,
                workSlotId: lifecycleLease.workSlotId,
                leaseId: lifecycleLease.leaseId,
              }),
            ).rejects.toThrow("lifecycle_v7_plan_denied");
            throw new Error("rollback_test_execution_binding");
          }),
        ).rejects.toThrow("rollback_test_execution_binding");
      }
      await expect(gate("missing-lease")).rejects.toThrow(
        "lifecycle_v7_plan_denied",
      );
      await fixture.prisma.reviewInvocationLeaseV2.update({
        where: { leaseId: lifecycleLease.leaseId },
        data: { state: "released" },
      });
      await expect(gate(lifecycleLease.leaseId)).rejects.toThrow(
        "lifecycle_v7_plan_denied",
      );
    },
  );
  it.skipIf(v7)("serializes commits and rejects stale authority", async () => {
    await expect(fixture.repository.claim(legacyClaim)).rejects.toMatchObject({
      code: "gateway_v6_dispatch_unavailable",
    });
    const auth = await fixture.prisma.reviewRunAuthorization.findUniqueOrThrow({
      where: { authorizationId: authority.authorizationId },
    });
    const release = await fixture.prisma.producerRelease.findUniqueOrThrow({
      where: { producerReleaseId: auth.producerReleaseId },
    });
    const frozenExecution =
      await fixture.prisma.reviewExecutionV2.findUniqueOrThrow({
        where: { executionId: fixture.executionId },
      });
    const frozenSlots = await fixture.prisma.reviewExecutionWorkSlotV2.findMany(
      {
        where: { executionId: fixture.executionId },
        orderBy: { planOrdinal: "asc" },
      },
    );
    expect(
      validateFindingPairFrozenCapability(
        auth,
        release,
        frozenExecution,
        frozenSlots,
      ),
    ).toBe(true);
    expect(
      validateFindingPairFrozenCapability(
        auth,
        { ...release, findingPairProfile: null },
        frozenExecution,
        frozenSlots,
      ),
    ).toBe(false);
    expect(
      validateFindingPairFrozenCapability(
        auth,
        {
          ...release,
          findingPairProfile: {
            ...(release.findingPairProfile as object),
            policyDigest: "f".repeat(64),
          },
        },
        frozenExecution,
        frozenSlots,
      ),
    ).toBe(false);
    await expect(
      fixture.prisma.producerRelease.update({
        where: { producerReleaseId: release.producerReleaseId },
        data: {
          findingPairProfile: {
            ...(release.findingPairProfile as object),
            policyDigest: "f".repeat(64),
          },
        },
      }),
    ).rejects.toThrow();
    // Disable the immutability trigger only inside a transaction that rolls back
    // to exercise the separate database type constraint on malformed JSON.
    await expect(
      fixture.prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          'ALTER TABLE "ProducerRelease" DISABLE TRIGGER "ProducerRelease_finding_pair_profile_immutable"',
        );
        await tx.$executeRaw`UPDATE "ProducerRelease" SET "findingPairProfile" = jsonb_set("findingPairProfile", '{policyDigest}', to_jsonb(1111111111111111111111111111111111111111111111111111111111111111::numeric)) WHERE "producerReleaseId" = ${release.producerReleaseId}`;
      }),
    ).rejects.toThrow();
    // An otherwise valid frozen plan with a Codex discovery observation must
    // not be accepted by the OCR-only source binding contract.
    const originalExecution =
      await fixture.prisma.reviewExecutionV2.findUniqueOrThrow({
        where: { executionId: fixture.executionId },
      });
    await fixture.prisma.reviewExecutionWorkSlotV2.update({
      where: {
        executionId_workSlotId: {
          executionId: fixture.executionId,
          workSlotId: "discovery",
        },
      },
      data: { providerKind: "codex" },
    });
    const codexSlots = await fixture.prisma.reviewExecutionWorkSlotV2.findMany({
      where: { executionId: fixture.executionId },
      orderBy: { planOrdinal: "asc" },
    });
    const codexPlanHash = digest(
      canonicalReviewExecutionPlanHashPreimage({
        assignmentManifestHash: originalExecution.assignmentManifestHash!,
        compatibilityKey: originalExecution.compatibilityKey,
        reviewRevisionHash: originalExecution.reviewRevisionHash,
        workSlots: codexSlots.map((slot) => ({
          workSlotId: slot.workSlotId,
          taskKind: slot.taskKind,
          providerKind: slot.providerKind,
          providerVoteIdentityHash: slot.providerVoteIdentityHash,
          shardKey: slot.shardKey,
          required: slot.required,
          attemptBudget: slot.attemptBudget,
          retryPolicyVersion: slot.retryPolicyVersion,
        })) as unknown as readonly ReviewWorkSlotPlan[],
      }),
    );
    await fixture.prisma.reviewExecutionV2.update({
      where: { executionId: fixture.executionId },
      data: { planHash: codexPlanHash },
    });
    await fixture.prisma.reviewEvidenceObservation.update({
      where: { observationId },
      data: { providerKind: "codex", sourcePlanHash: codexPlanHash },
    });
    try {
      expect(
        validateFindingPairFrozenPlan(
          await fixture.prisma.reviewExecutionV2.findUniqueOrThrow({
            where: { executionId: fixture.executionId },
          }),
          codexSlots,
        ),
      ).toBe(true);
      await expect(
        repository.commit(authority, {
          ...commitment,
          staticPlanHash: codexPlanHash,
        }),
      ).rejects.toThrow("finding_pair_commitment_invalid");
    } finally {
      await fixture.prisma.reviewExecutionWorkSlotV2.update({
        where: {
          executionId_workSlotId: {
            executionId: fixture.executionId,
            workSlotId: "discovery",
          },
        },
        data: { providerKind: "ocr" },
      });
      await fixture.prisma.reviewExecutionV2.update({
        where: { executionId: fixture.executionId },
        data: { planHash: originalExecution.planHash },
      });
      await fixture.prisma.reviewEvidenceObservation.update({
        where: { observationId },
        data: {
          providerKind: "ocr",
          sourcePlanHash: originalExecution.planHash,
        },
      });
    }
    // Each source provenance link must be enforced even when the frozen
    // manifest and its hashes remain valid. These are synthetic rows only.
    const originalObservation =
      await fixture.prisma.reviewEvidenceObservation.findUniqueOrThrow({
        where: { observationId },
      });
    const originalRef =
      await fixture.prisma.reviewExecutionObservationRefV2.findUniqueOrThrow({
        where: { observationRefId: `${prefix}-ref` },
      });
    expect(originalObservation.providerVoteIdentityHash).toBe(
      originalRef.providerVoteIdentityHash,
    );
    const rejected = (reason = "finding_pair_commitment_invalid") =>
      expect(repository.commit(authority, commitment)).rejects.toThrow(reason);
    try {
      await fixture.prisma.reviewEvidenceObservation.update({
        where: { observationId },
        data: {
          providerVoteIdentityHash: digest("wrong-observation-vote"),
        },
      });
      await rejected();
      await fixture.prisma.reviewEvidenceObservation.update({
        where: { observationId },
        data: {
          providerVoteIdentityHash:
            originalObservation.providerVoteIdentityHash,
        },
      });
      await fixture.prisma.reviewExecutionObservationRefV2.update({
        where: { observationRefId: originalRef.observationRefId },
        data: { providerVoteIdentityHash: digest("wrong-reference-vote") },
      });
      await rejected();
      await fixture.prisma.reviewExecutionObservationRefV2.update({
        where: { observationRefId: originalRef.observationRefId },
        data: {
          providerVoteIdentityHash: originalRef.providerVoteIdentityHash,
        },
      });
      await fixture.prisma.reviewExecutionObservationRefV2.update({
        where: { observationRefId: originalRef.observationRefId },
        data: {
          providerInvocationKey: digest("wrong-reference-invocation"),
        },
      });
      await rejected();
      await fixture.prisma.reviewExecutionObservationRefV2.update({
        where: { observationRefId: originalRef.observationRefId },
        data: { providerInvocationKey: originalRef.providerInvocationKey },
      });
      for (const { data, reason } of [
        {
          data: { sourceLeaseId: `${prefix}-wrong-source-lease` },
          reason: "finding_pair_commitment_denied",
        },
        {
          data: { sourceLeaseId: null },
          reason: "finding_pair_commitment_denied",
        },
        {
          data: {
            sourceFencingToken: originalRef.sourceFencingToken! + 1n,
          },
          reason: "finding_pair_commitment_invalid",
        },
        {
          data: { sourceFencingToken: null },
          reason: "finding_pair_commitment_invalid",
        },
      ]) {
        await fixture.prisma.reviewExecutionObservationRefV2.update({
          where: { observationRefId: originalRef.observationRefId },
          data,
        });
        await rejected(reason);
        await fixture.prisma.reviewExecutionObservationRefV2.update({
          where: { observationRefId: originalRef.observationRefId },
          data: {
            sourceLeaseId: originalRef.sourceLeaseId,
            sourceFencingToken: originalRef.sourceFencingToken,
          },
        });
      }
      // Fresh refs must be bound to an actually released discovery lease,
      // and attachment counts must reflect the actual persisted payload.
      const sourceLease =
        await fixture.prisma.reviewInvocationLeaseV2.findUniqueOrThrow({
          where: { leaseId: originalRef.sourceLeaseId! },
        });
      expect(sourceLease.state).toBe("released");
      for (const data of [
        { attemptId: `${prefix}-wrong-attempt` },
        { preparedManifestKey: digest("wrong-source-manifest") },
        { executionGeneration: sourceLease.executionGeneration + 1n },
        { state: "expired" as const },
      ]) {
        await fixture.prisma.reviewInvocationLeaseV2.update({
          where: { leaseId: sourceLease.leaseId },
          data,
        });
        try {
          await rejected();
        } finally {
          await fixture.prisma.reviewInvocationLeaseV2.update({
            where: { leaseId: sourceLease.leaseId },
            data: {
              attemptId: sourceLease.attemptId,
              preparedManifestKey: sourceLease.preparedManifestKey,
              executionGeneration: sourceLease.executionGeneration,
              state: sourceLease.state,
            },
          });
        }
      }
      for (const data of [
        { byteCount: originalRef.byteCount + 1 },
        { findingCount: originalRef.findingCount + 1 },
      ]) {
        await fixture.prisma.reviewExecutionObservationRefV2.update({
          where: { observationRefId: originalRef.observationRefId },
          data,
        });
        try {
          await rejected();
        } finally {
          await fixture.prisma.reviewExecutionObservationRefV2.update({
            where: { observationRefId: originalRef.observationRefId },
            data: {
              byteCount: originalRef.byteCount,
              findingCount: originalRef.findingCount,
            },
          });
        }
      }
      await fixture.prisma.reviewEvidenceObservation.update({
        where: { observationId },
        data: { sourcePlanHash: digest("wrong-source-plan") },
      });
      await rejected();
    } finally {
      await fixture.prisma.reviewEvidenceObservation.update({
        where: { observationId },
        data: {
          providerVoteIdentityHash:
            originalObservation.providerVoteIdentityHash,
          sourcePlanHash: originalObservation.sourcePlanHash,
        },
      });
      await fixture.prisma.reviewExecutionObservationRefV2.update({
        where: { observationRefId: originalRef.observationRefId },
        data: {
          providerVoteIdentityHash: originalRef.providerVoteIdentityHash,
          providerInvocationKey: originalRef.providerInvocationKey,
          sourceLeaseId: originalRef.sourceLeaseId,
          sourceFencingToken: originalRef.sourceFencingToken,
        },
      });
    }
    // A mismatched discovery slot vote must also fail after rehashing the
    // complete frozen plan; otherwise the plan-hash check alone masks a gap.
    await fixture.prisma.reviewExecutionWorkSlotV2.update({
      where: {
        executionId_workSlotId: {
          executionId: fixture.executionId,
          workSlotId: "discovery",
        },
      },
      data: { providerVoteIdentityHash: digest("wrong-slot-vote") },
    });
    const mismatchedSlots =
      await fixture.prisma.reviewExecutionWorkSlotV2.findMany({
        where: { executionId: fixture.executionId },
        orderBy: { planOrdinal: "asc" },
      });
    const mismatchedPlanHash = digest(
      canonicalReviewExecutionPlanHashPreimage({
        assignmentManifestHash: originalExecution.assignmentManifestHash!,
        compatibilityKey: originalExecution.compatibilityKey,
        reviewRevisionHash: originalExecution.reviewRevisionHash,
        workSlots: mismatchedSlots.map((slot) => ({
          workSlotId: slot.workSlotId,
          taskKind: slot.taskKind,
          providerKind: slot.providerKind,
          providerVoteIdentityHash: slot.providerVoteIdentityHash,
          shardKey: slot.shardKey,
          required: slot.required,
          attemptBudget: slot.attemptBudget,
          retryPolicyVersion: slot.retryPolicyVersion,
        })) as unknown as readonly ReviewWorkSlotPlan[],
      }),
    );
    await fixture.prisma.reviewExecutionV2.update({
      where: { executionId: fixture.executionId },
      data: { planHash: mismatchedPlanHash },
    });
    await fixture.prisma.reviewEvidenceObservation.update({
      where: { observationId },
      data: { sourcePlanHash: mismatchedPlanHash },
    });
    try {
      expect(
        validateFindingPairFrozenPlan(
          await fixture.prisma.reviewExecutionV2.findUniqueOrThrow({
            where: { executionId: fixture.executionId },
          }),
          mismatchedSlots,
        ),
      ).toBe(true);
      await expect(
        repository.commit(authority, {
          ...commitment,
          staticPlanHash: mismatchedPlanHash,
        }),
      ).rejects.toThrow("finding_pair_commitment_invalid");
    } finally {
      await fixture.prisma.reviewExecutionWorkSlotV2.update({
        where: {
          executionId_workSlotId: {
            executionId: fixture.executionId,
            workSlotId: "discovery",
          },
        },
        data: {
          providerVoteIdentityHash:
            originalObservation.providerVoteIdentityHash,
        },
      });
      await fixture.prisma.reviewExecutionV2.update({
        where: { executionId: fixture.executionId },
        data: { planHash: originalExecution.planHash },
      });
      await fixture.prisma.reviewEvidenceObservation.update({
        where: { observationId },
        data: { sourcePlanHash: originalObservation.sourcePlanHash },
      });
    }
    await expect(
      repository.readForRequest(authority, commitment),
    ).rejects.toThrow("finding_pair_commitment_denied");
    // The initial clock sample occurs before the source-lease lock wait.
    async function expectExpiryAfterSourceWait(
      operation: () => Promise<unknown>,
    ) {
      const pairLease =
        await fixture.prisma.reviewInvocationLeaseV2.findUniqueOrThrow({
          where: { leaseId: authority.leaseId },
        });
      const shortExpiry = new Date(Date.now() + 1500);
      await fixture.prisma.reviewInvocationLeaseV2.update({
        where: { leaseId: authority.leaseId },
        data: { expiresAt: shortExpiry },
      });
      let unlockSource!: () => void;
      let sourceLocked!: (pid: number) => void;
      const heldSource = new Promise<void>((resolve) => {
        unlockSource = resolve;
      });
      const sourceReady = new Promise<number>((resolve) => {
        sourceLocked = resolve;
      });
      const holder = fixture.prisma.$transaction(
        async (tx) => {
          const [backend] = await tx.$queryRaw<
            readonly { pid: number }[]
          >`SELECT pg_backend_pid() AS pid`;
          await tx.$queryRaw`SELECT "leaseId" FROM "ReviewInvocationLeaseV2" WHERE "leaseId" = ${originalRef.sourceLeaseId} FOR UPDATE`;
          sourceLocked(backend!.pid);
          await heldSource;
        },
        { timeout: 10000 },
      );
      const holderPid = await sourceReady;
      const pendingCapture = operation().then(
        () => null,
        (error: unknown) => error,
      );
      let blockedSource = false;
      try {
        for (let attempt = 0; attempt < 100; attempt++) {
          const [row] = await fixture.prisma.$queryRaw<
            readonly { blocked: boolean }[]
          >`SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND ${holderPid} = ANY(pg_blocking_pids(pid))
            AND query LIKE '%ReviewInvocationLeaseV2%FOR SHARE%'
        ) AS blocked`;
          if (row?.blocked) {
            blockedSource = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        if (Date.now() <= shortExpiry.getTime())
          await new Promise((resolve) =>
            setTimeout(resolve, shortExpiry.getTime() - Date.now() + 50),
          );
      } finally {
        unlockSource();
      }
      await holder;
      try {
        expect(blockedSource).toBe(true);
        const failure = await pendingCapture;
        expect(failure).toBeInstanceOf(Error);
        expect((failure as Error).message).toContain(
          "finding_pair_commitment_denied",
        );
      } finally {
        await fixture.prisma.reviewInvocationLeaseV2.update({
          where: { leaseId: authority.leaseId },
          data: { expiresAt: pairLease.expiresAt },
        });
      }
    }
    await expectExpiryAfterSourceWait(() =>
      repository.commit(authority, commitment),
    );
    expect(
      await fixture.prisma.reviewFindingPairCommitmentV1.count({
        where: { executionId: fixture.executionId },
      }),
    ).toBe(0);
    const versions = await Promise.all([
      repository.commit(authority, commitment),
      repository.commit(authority, commitment),
    ]);
    expect(versions.map((value) => value.status).sort()).toEqual([
      "created",
      "restored",
    ]);
    expect(
      await fixture.prisma.reviewFindingPairCommitmentV1.count({
        where: {
          executionId: fixture.executionId,
          workSlotId: commitment.workSlotId,
        },
      }),
    ).toBe(1);
    const first = versions[0]!;
    const captured = await repository.readForRequest(authority, commitment);
    expect(captured.commitmentHash).toBe(first.commitmentHash);
    expect(captured.pairs).toHaveLength(commitment.pairs.length);
    expect(captured.pairs[0]!.finding).toMatchObject({
      category: "security",
      title: "Access",
      message: "Check the authorization role",
    });
    expect(
      Object.isFrozen(Reflect.get(captured.pairs[0]!.finding, "evidence")),
    ).toBe(true);
    expect(
      Object.isFrozen(
        Reflect.get(captured.pairs[0]!.target, "resolutionHistory"),
      ),
    ).toBe(true);
    expect(() =>
      (Reflect.get(captured.pairs[0]!.finding, "evidence") as unknown[]).push(
        "tampered",
      ),
    ).toThrow();
    expect(() => {
      Reflect.set(
        Reflect.get(captured.pairs[0]!.target, "resolutionHistory") as object,
        "state",
        "tampered",
      );
    }).not.toThrow();
    expect(
      Reflect.get(
        Reflect.get(captured.pairs[0]!.target, "resolutionHistory") as object,
        "state",
      ),
    ).not.toBe("tampered");
    expect(captured.pairs[0]!.target).toMatchObject({
      targetId: commitment.pairs[0]!.targetId,
      fingerprint: commitment.pairs[0]!.fingerprint,
    });
    await fixture.prisma.reviewEvidenceObservation.update({
      where: { observationId },
      data: { sourcePlanHash: digest("capture-tampered") },
    });
    try {
      await expect(
        repository.readForRequest(authority, commitment),
      ).rejects.toThrow("finding_pair_commitment_invalid");
    } finally {
      await fixture.prisma.reviewEvidenceObservation.update({
        where: { observationId },
        data: { sourcePlanHash: originalObservation.sourcePlanHash },
      });
    }
    const manifestHash = originalExecution.assignmentManifestHash!;
    await fixture.prisma.reviewExecutionV2.update({
      where: { executionId: fixture.executionId },
      data: { assignmentManifestHash: digest("tampered") },
    });
    try {
      await expect(repository.commit(authority, commitment)).rejects.toThrow(
        "finding_pair_commitment_denied",
      );
    } finally {
      await fixture.prisma.reviewExecutionV2.update({
        where: { executionId: fixture.executionId },
        data: { assignmentManifestHash: manifestHash },
      });
    }
    expect(
      await repository.read(
        authority.authorizationId,
        fixture.executionId,
        first.commitment.workSlotId,
      ),
    ).toMatchObject({ commitmentHash: first.commitmentHash });
    await expect(
      repository.commit(authority, {
        ...first.commitment,
        pairs: [secondPair],
      }),
    ).rejects.toThrow("finding_pair_commitment_denied");
    await expect(
      repository.commit(
        { ...authority, fencingToken: authority.fencingToken + 1n },
        commitment,
      ),
    ).rejects.toThrow("finding_pair_commitment_denied");
    await expectExpiryAfterSourceWait(() =>
      repository.readForRequest(authority, commitment),
    );

    let allowCommit!: () => void;
    let reachedCommit!: () => void;
    let startedRevoke!: () => void;
    const gate = new Promise<void>((resolve) => {
      allowCommit = resolve;
    });
    const reached = new Promise<void>((resolve) => {
      reachedCommit = resolve;
    });
    const revokeStarted = new Promise<void>((resolve) => {
      startedRevoke = resolve;
    });
    const gatedRepository = new PrismaReviewFindingPairCommitmentRepository(
      fixture.prisma,
      {
        validateFrozenPlan: validateFindingPairFrozenPlan,
        validateFrozenCapability: validateFindingPairFrozenCapability,
        lockSelection: async () => {
          reachedCommit();
          await gate;
          return true;
        },
      },
    );
    const inFlightCommit = gatedRepository.commit(authority, commitment);
    await reached;
    let revokeFinished = false;
    let revokePid = 0;
    const revoke = fixture.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        readonly { pid: number }[]
      >`SELECT pg_backend_pid() AS pid`;
      revokePid = rows[0]!.pid;
      startedRevoke();
      await acquireCurrentScopeGuards(tx, [
        { scope: "global", mode: "exclusive" },
      ]);
      await tx.reviewRunAuthorization.update({
        where: { authorizationId: authority.authorizationId },
        data: { state: "revoked" },
      });
      revokeFinished = true;
    });
    await revokeStarted;
    try {
      let blocked = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const rows = await fixture.prisma.$queryRaw<
          readonly { waiting: boolean }[]
        >`
          SELECT (wait_event_type = 'Lock' AND wait_event = 'advisory') AS waiting
          FROM pg_stat_activity WHERE pid = ${revokePid}`;
        if (rows[0]?.waiting) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(blocked).toBe(true);
      expect(revokeFinished).toBe(false);
    } finally {
      allowCommit();
    }
    await expect(inFlightCommit).resolves.toMatchObject({
      status: "restored",
    });
    await revoke;
    await expect(repository.commit(authority, commitment)).rejects.toThrow(
      "finding_pair_commitment_denied",
    );
  });
});
