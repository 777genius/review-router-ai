import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildProviderInvocationIdentity,
  normalizeProviderInvocationManifest,
  providerInvocationManifestV2CanonicalizerDescriptor,
  prepareReviewObservationPayload,
  serializeProviderInvocationManifestCanonicalWireJson,
} from "@reviewrouter/features-review-evidence";
import {
  canonicalReviewAssignmentManifestHashPreimage,
  canonicalReviewAssignmentManifestJson,
  canonicalReviewExecutionPlanHashPreimage,
  ReviewObservationAttachmentKind,
  type ReviewExecutionSnapshot,
} from "@reviewrouter/features-review-executions";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import type { ReviewPublicationPermitIdentity } from "@reviewrouter/features-review-publishing/v2";
import { createRelatedTargetPublicationVerifier } from "./review-related-target-publication-verifier";

const hash = (input: string | Uint8Array) =>
  createHash("sha256").update(input).digest("hex");
const head = "a".repeat(40),
  revision = "b".repeat(64),
  vote = "c".repeat(64);
async function fixture() {
  const scope = {
    workspaceId: "w",
    repositoryConnectionId: "repo",
    scmRepositoryIdentityId: "scm",
    pullRequestNumber: 1,
  };
  const permit = {
    ...scope,
    executionId: "execution",
    generation: 1n,
    authorizationId: "auth",
    producerReleaseId: "release-1",
    reviewedHeadSha: head,
    reviewRevisionHash: revision,
    projectionHash: "f".repeat(64),
  } as ReviewPublicationPermitIdentity;
  const assignment = canonicalReviewAssignmentManifestJson({
    manifestVersion: 1,
    assignments: [{ workSlotId: "slot", paths: ["src/a.ts"] }],
    eligiblePaths: ["src/a.ts"],
    uncoveredPaths: [],
    excludedPaths: [],
  });
  const assignmentHash = hash(
    canonicalReviewAssignmentManifestHashPreimage(assignment),
  );
  const workSlot = {
    workSlotId: "slot",
    acceptedObservationRefId: "ref",
    taskKind: "finding_discovery",
    providerKind: "ocr",
    providerVoteIdentityHash: vote,
    shardKey: "shard",
    required: true,
    attemptBudget: 1,
    retryPolicyVersion: "v1",
  } as const;
  const compatibilityKey = "e".repeat(64);
  const planHash = hash(
    canonicalReviewExecutionPlanHashPreimage({
      assignmentManifestHash: assignmentHash,
      compatibilityKey,
      reviewRevisionHash: revision,
      workSlots: [workSlot] as never,
    }),
  );
  const context = canonicalJson({
    version: 1,
    reviewedHeadSha: head,
    reviewRevisionHash: revision,
    lifecycleStateHash: "d".repeat(64),
    targets: [],
  });
  const manifest = normalizeProviderInvocationManifest({
    ...providerInvocationManifestV2CanonicalizerDescriptor.goldenVector.input,
    producerReleaseId: permit.producerReleaseId,
    relatedTargetContextCanonicalJson: context,
    lifecycleTargetSetHash: hash(canonicalJson([])),
    liveLifecycleStateHash: "d".repeat(64),
  });
  const identity = await buildProviderInvocationIdentity(
    { digest: async (bytes) => hash(bytes) },
    { manifest, providerVoteIdentityHash: vote },
  );
  const sourceFindingId = `rr:finding:${hash("obs\0" + "0").slice(0, 40)}`;
  const preparedPayload = prepareReviewObservationPayload({
    payloadVersion: 2,
    normalizedFindings: [
      {
        category: "correctness",
        normalizedFailureModeHash: "a".repeat(64),
        severity: "major" as never,
        title: "Issue",
        message: "Evidence",
        evidence: [],
        path: "src/a.ts",
        startLine: 1,
        endLine: 1,
        placementConfidence: 1,
        suggestion: null,
        relatedTargetComparisons: [],
      },
    ],
    normalizedLifecycleRevalidations: [],
    safeUsage: { inputTokens: null, outputTokens: null, totalTokens: null },
  });
  const observation = {
    observationId: "obs",
    manifestVersion: 2,
    scope: { ...scope, authorizationScopeHash: manifest.scopeHash },
    sourceRevision: {
      baseSha: "1".repeat(40),
      mergeBaseSha: "2".repeat(40),
      headSha: head,
      reviewRevisionHash: revision,
    },
    selectedProtocolVersion: manifest.selectedProtocolVersion,
    requestedModel: manifest.requestedModel,
    providerKind: manifest.providerKind,
    executionProfile: manifest.executionProfile,
    sourcePlanHash: planHash,
    sourceExecutionId: "execution",
    sourceWorkSlotId: "slot",
    sourceAuthorizationId: "auth",
    sourceLeaseId: "lease",
    sourceFencingToken: "1",
    producerReleaseId: "release-1",
    attemptId: "attempt",
    manifestKey: identity.manifestKey,
    providerInvocationKey: identity.providerInvocationKey,
    providerVoteIdentityHash: vote,
    payloadHash: hash(preparedPayload.canonicalBytes),
    byteCount: preparedPayload.byteCount,
    findingCount: 1,
    payload: preparedPayload.payload,
  };
  const reference = {
    observationId: "obs",
    observationRefId: "ref",
    executionId: "execution",
    sourceExecutionId: "execution",
    workSlotId: "slot",
    sourceLeaseId: "lease",
    sourceFencingToken: 1n,
    providerInvocationKey: identity.providerInvocationKey,
    providerVoteIdentityHash: vote,
    payloadHash: hash(preparedPayload.canonicalBytes),
    byteCount: preparedPayload.byteCount,
    findingCount: 1,
    attachmentKind: ReviewObservationAttachmentKind.FreshLease,
  };
  const lease = {
    executionId: "execution",
    workSlotId: "slot",
    authorizationId: "auth",
    producerReleaseId: "release-1",
    executionGeneration: 1n,
    mutationEpoch: 1n,
    reviewRevisionHash: revision,
    purpose: "provider_execution",
    attemptId: "attempt",
    fencingToken: 1n,
    preparedManifestKey: identity.manifestKey,
    preparedManifestCanonicalJson:
      serializeProviderInvocationManifestCanonicalWireJson(manifest),
    providerInvocationKey: identity.providerInvocationKey,
    providerVoteIdentityHash: vote,
  };
  const projection = {
    authoritativeObservationIds: ["obs"],
    relatedTargetSourceLedger: [
      { observationId: "obs", findingIndex: 0, sourceFindingId, status: "new" },
    ],
    occurrences: [
      {
        lineageId: "new-lineage",
        state: "new",
        sourceFindingIds: [sourceFindingId],
        observationIds: ["obs"],
      },
    ],
    publishing: { inlineReviewChunks: [], lifecycle: [] },
  };
  const projectionJson = canonicalJson(projection);
  (permit as { projectionHash: string }).projectionHash = hash(projectionJson);
  const snapshot = {
    execution: {
      ...scope,
      executionId: "execution",
      generation: 1n,
      authorizationId: "auth",
      producerReleaseId: "release-1",
      mutationEpoch: 1n,
      revision: {
        baseSha: "1".repeat(40),
        mergeBaseSha: "2".repeat(40),
        headSha: head,
        reviewRevisionHash: revision,
      },
      assignmentManifestCanonicalJson: assignment,
      assignmentManifestHash: assignmentHash,
      compatibilityKey,
      planHash,
      workSlots: [workSlot],
    },
    observationRefs: [reference],
    artifact: {
      projectionHash: permit.projectionHash,
      projectionEnvelopeJson: projectionJson,
    },
  } as unknown as ReviewExecutionSnapshot;
  let scmHead = head;
  let eligibleCount = 0;
  let votePolicy = { voteIds: [vote], inlineMinAgreement: 1 };
  const verify = createRelatedTargetPublicationVerifier({
    readVotePolicy: async () => votePolicy,
    observations: {
      findRelatedTargetForVerification: async (id) =>
        id === "obs" ? (observation as never) : null,
      findById: async () => null,
    },
    executions: {
      findLease: async (id) => (id === "lease" ? (lease as never) : null),
    },
    sourceForProvider: () =>
      ({
        provider: "gitlab",
        resolveForReview: async () => ({
          status: "available",
          reviewedHeadSha: scmHead,
          targets: Array.from({ length: eligibleCount }, (_, i) => ({
            targetId: `target-${i}`,
            isResolved: false,
            parentOwnedByIntegration: true,
            hasRelevantInteractionAfterParent: false,
          })),
          observations: Array.from({ length: eligibleCount }, (_, i) => ({
            targetId: `target-${i}`,
            position: {
              newPath: "src/a.ts",
              oldPath: "src/a.ts",
              newLine: null,
              oldLine: 3,
              headSha: null,
            },
          })),
          commandLedgerWatermark: 0n,
        }),
      }) as never,
    history: { read: async () => [] },
  });
  return {
    verify,
    permit,
    snapshot,
    projection,
    reference,
    lease,
    observation,
    workSlot,
    setVotePolicy: (value: typeof votePolicy) => {
      votePolicy = value;
    },
    setEligibleCount: (value: number) => {
      eligibleCount = value;
    },
    setHead: (value: string) => {
      scmHead = value;
    },
    updateProjection: () => {
      const json = canonicalJson(projection);
      (permit as { projectionHash: string }).projectionHash = hash(json);
      (
        snapshot.artifact as {
          projectionHash: string;
          projectionEnvelopeJson: string;
        }
      ).projectionHash = hash(json);
      (
        snapshot.artifact as { projectionEnvelopeJson: string }
      ).projectionEnvelopeJson = json;
    },
  };
}
describe("related target publication verifier", () => {
  it("does not admit a Codex discovery slot before its attested contract exists", async () => {
    const f = await fixture();
    const check = () =>
      f.verify({ provider: "gitlab", permit: f.permit, snapshot: f.snapshot });
    expect(await check()).toBe(true);
    (f.workSlot as { providerKind: string }).providerKind = "codex";
    const execution = f.snapshot.execution;
    const revised = hash(
      canonicalReviewExecutionPlanHashPreimage({
        assignmentManifestHash: execution.assignmentManifestHash!,
        compatibilityKey: execution.compatibilityKey,
        reviewRevisionHash: execution.revision.reviewRevisionHash,
        workSlots: execution.workSlots,
      }),
    );
    (execution as { planHash: string }).planHash = revised;
    f.observation.sourcePlanHash = revised;
    expect(await check()).toBe(false);
  });
  it("rejects uncaptured votes and enforces captured quorum for new inline comments", async () => {
    const f = await fixture();
    const check = () =>
      f.verify({ provider: "gitlab", permit: f.permit, snapshot: f.snapshot });
    f.setVotePolicy({ voteIds: ["f".repeat(64)], inlineMinAgreement: 1 });
    expect(await check()).toBe(false);
    const fingerprint = "rrl_" + "1".repeat(32);
    f.projection.occurrences[0]!.lineageId = fingerprint;
    f.projection.publishing.inlineReviewChunks = [
      { comments: [{ marker: `reviewrouter:finding:v2:${fingerprint}` }] },
    ] as never;
    f.updateProjection();
    f.setVotePolicy({ voteIds: [vote, "f".repeat(64)], inlineMinAgreement: 2 });
    expect(await check()).toBe(false);
    f.setVotePolicy({ voteIds: [vote, "f".repeat(64)], inlineMinAgreement: 1 });
    expect(await check()).toBe(true);
  });
  it("rechecks accepted evidence, exact ledger and live SCM before a candidate effect", async () => {
    const f = await fixture();
    const check = () =>
      f.verify({ provider: "gitlab", permit: f.permit, snapshot: f.snapshot });
    expect(await check()).toBe(true);
    f.setHead("e".repeat(40));
    expect(await check()).toBe(false);
  });
  it("rejects missing or tampered ledger", async () => {
    const f = await fixture();
    const check = () =>
      f.verify({ provider: "gitlab", permit: f.permit, snapshot: f.snapshot });
    f.projection.relatedTargetSourceLedger[0]!.sourceFindingId = "wrong";
    f.updateProjection();
    expect(await check()).toBe(false);
    f.projection.relatedTargetSourceLedger = [];
    f.updateProjection();
    expect(await check()).toBe(false);
  });
  it("fails closed when the current SCM has more than eight eligible targets", async () => {
    const f = await fixture();
    f.setEligibleCount(9);
    expect(
      await f.verify({
        provider: "gitlab",
        permit: f.permit,
        snapshot: f.snapshot,
      }),
    ).toBe(false);
  });
  it("rejects missing source and a modified lease", async () => {
    const f = await fixture();
    const check = () =>
      f.verify({ provider: "gitlab", permit: f.permit, snapshot: f.snapshot });
    f.lease.preparedManifestKey = "wrong";
    expect(await check()).toBe(false);
    f.reference.observationId = "missing";
    expect(await check()).toBe(false);
  });
});
