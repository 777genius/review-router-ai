import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  extractReviewLifecycleClaimV1,
  lifecycleVerificationContract,
} from "@reviewrouter/shared";
import {
  buildProviderInvocationIdentity,
  normalizeProviderInvocationManifest,
  prepareReviewObservationPayload,
  providerInvocationManifestV2CanonicalizerDescriptor,
  providerInvocationManifestV3CanonicalizerDescriptor,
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

const sha = (v: string | Uint8Array) =>
  createHash("sha256").update(v).digest("hex");
async function multiFixture(includeDifferent = false, mixed = false) {
  const scope = {
    workspaceId: "w",
    repositoryConnectionId: "r",
    scmRepositoryIdentityId: "s",
    pullRequestNumber: 1,
  };
  const head = "a".repeat(40),
    revision = "b".repeat(64),
    targetId = "rrt_0123456789abcdef",
    fingerprint = "c".repeat(24);
  const votes = [
      "1".repeat(64),
      "2".repeat(64),
      ...(includeDifferent ? ["3".repeat(64)] : []),
    ],
    created = "2026-01-02T00:00:00.000Z",
    cut = "2026-01-01T00:00:00.000Z";
  const body = `**Major - Broken handling**\n\nThe error is ignored.\n\n<!-- review-router-finding:${fingerprint} -->`;
  const claim = extractReviewLifecycleClaimV1(body, null);
  const witness = {
    targetId,
    threadId: "thread",
    fingerprint,
    parentId: "parent",
    parentCreatedAt: created,
    parentUpdatedAt: created,
    parentBodyHash: sha(body),
    claimHash: sha(
      `${lifecycleVerificationContract.executor}:claim\0${canonicalJson(claim)}`,
    ),
    commentStateHash: sha("comments"),
    ledgerWatermark: "0",
    originalPath: "src/a.ts",
    currentPath: "src/a.ts",
    originalLine: 1,
    currentLine: null,
    severity: "major",
    resolutionHistory: {
      historyCut: cut,
      guardVersion: "1",
      state: "no_prior_since_creation",
    },
  };
  const context = canonicalJson({
    version: 1,
    reviewedHeadSha: head,
    reviewRevisionHash: revision,
    lifecycleStateHash: sha("live"),
    targets: [witness],
  });
  const assignment = canonicalReviewAssignmentManifestJson({
    manifestVersion: 1,
    assignments: votes.map((_vote, i) => ({
      workSlotId: `slot-${i + 1}`,
      paths: ["src/a.ts"],
    })),
    eligiblePaths: ["src/a.ts"],
    uncoveredPaths: [],
    excludedPaths: [],
  });
  const assignmentHash = sha(
      canonicalReviewAssignmentManifestHashPreimage(assignment),
    ),
    compatibilityKey = "e".repeat(64);
  const slots = votes.map((vote, i) => ({
    workSlotId: `slot-${i + 1}`,
    acceptedObservationRefId: `ref-${i + 1}`,
    taskKind: "finding_discovery",
    providerKind: mixed && i === 1 ? "codex" : "ocr",
    providerVoteIdentityHash: vote,
    shardKey: `shard-${i + 1}`,
    required: true,
    attemptBudget: 1,
    retryPolicyVersion: "v1",
  }));
  const planHash = sha(
    canonicalReviewExecutionPlanHashPreimage({
      assignmentManifestHash: assignmentHash,
      compatibilityKey,
      reviewRevisionHash: revision,
      workSlots: slots as never,
    }),
  );
  const manifest = normalizeProviderInvocationManifest({
    ...providerInvocationManifestV2CanonicalizerDescriptor.goldenVector.input,
    producerReleaseId: "release-1",
    relatedTargetContextCanonicalJson: context,
    lifecycleTargetSetHash: sha(canonicalJson([witness])),
    liveLifecycleStateHash: sha("live"),
  });
  const payload = prepareReviewObservationPayload({
    payloadVersion: 2,
    normalizedFindings: [
      {
        category: "correctness",
        normalizedFailureModeHash: "d".repeat(64),
        severity: "major" as never,
        title: "Broken handling",
        message: "The error is ignored.",
        evidence: [],
        path: "src/a.ts",
        startLine: 1,
        endLine: 1,
        placementConfidence: 1,
        suggestion: null,
        relatedTargetComparisons: [{ targetId, verdict: "same" }],
      },
    ],
    normalizedLifecycleRevalidations: [],
    safeUsage: { inputTokens: null, outputTokens: null, totalTokens: null },
  });
  const observations = new Map<string, unknown>(),
    leases = new Map<string, unknown>();
  const refs = [] as unknown[],
    ledger = [] as Array<{
      observationId: string;
      findingIndex: number;
      sourceFindingId: string;
      status: string;
      targetId: string;
      lineageId: string;
    }>;
  for (const [i, vote] of votes.entries()) {
    const laneManifest =
      mixed && i === 1
        ? normalizeProviderInvocationManifest({
            ...providerInvocationManifestV3CanonicalizerDescriptor.goldenVector
              .input,
            producerReleaseId: "release-1",
            relatedTargetContextCanonicalJson: context,
            lifecycleTargetSetHash: sha(canonicalJson([witness])),
            liveLifecycleStateHash: sha("live"),
          })
        : manifest;
    const lanePayload =
      i === 2
        ? prepareReviewObservationPayload({
            ...payload.payload,
            normalizedFindings: payload.payload.normalizedFindings.map(
              (finding) => ({
                ...finding,
                relatedTargetComparisons: [
                  { targetId, verdict: "different" as const },
                ],
              }),
            ),
          })
        : payload;
    const n = i + 1,
      id = `obs-${n}`,
      leaseId = `lease-${n}`,
      slotId = `slot-${n}`,
      identity = await buildProviderInvocationIdentity(
        { digest: async (bytes) => sha(bytes) },
        { manifest: laneManifest, providerVoteIdentityHash: vote },
      );
    const common = {
      observationId: id,
      providerInvocationKey: identity.providerInvocationKey,
      providerVoteIdentityHash: vote,
      payloadHash: sha(lanePayload.canonicalBytes),
      byteCount: lanePayload.byteCount,
      findingCount: 1,
    };
    observations.set(id, {
      ...common,
      manifestVersion: laneManifest.manifestVersion,
      scope: { ...scope, authorizationScopeHash: laneManifest.scopeHash },
      sourceRevision: {
        baseSha: "1".repeat(40),
        mergeBaseSha: "2".repeat(40),
        headSha: head,
        reviewRevisionHash: revision,
      },
      sourcePlanHash: planHash,
      sourceExecutionId: "execution",
      sourceWorkSlotId: slotId,
      sourceAuthorizationId: "auth",
      sourceLeaseId: leaseId,
      sourceFencingToken: "1",
      producerReleaseId: "release-1",
      attemptId: `attempt-${n}`,
      manifestKey: identity.manifestKey,
      selectedProtocolVersion: laneManifest.selectedProtocolVersion,
      requestedModel: laneManifest.requestedModel,
      providerKind: laneManifest.providerKind,
      executionProfile: laneManifest.executionProfile,
      payload: lanePayload.payload,
    });
    refs.push({
      ...common,
      observationRefId: `ref-${n}`,
      executionId: "execution",
      sourceExecutionId: "execution",
      workSlotId: slotId,
      sourceLeaseId: leaseId,
      sourceFencingToken: 1n,
      attachmentKind: ReviewObservationAttachmentKind.FreshLease,
    });
    leases.set(leaseId, {
      executionId: "execution",
      workSlotId: slotId,
      authorizationId: "auth",
      producerReleaseId: "release-1",
      executionGeneration: 1n,
      mutationEpoch: 1n,
      reviewRevisionHash: revision,
      purpose: "provider_execution",
      attemptId: `attempt-${n}`,
      fencingToken: 1n,
      preparedManifestKey: identity.manifestKey,
      preparedManifestCanonicalJson:
        serializeProviderInvocationManifestCanonicalWireJson(laneManifest),
      providerInvocationKey: identity.providerInvocationKey,
      providerVoteIdentityHash: vote,
    });
    ledger.push({
      observationId: id,
      findingIndex: 0,
      sourceFindingId: `rr:finding:${sha(`${id}\0${0}`).slice(0, 40)}`,
      status: "same",
      targetId,
      lineageId: fingerprint,
    });
  }
  const projection = {
    authoritativeObservationIds: ["obs-1", "obs-2"],
    relatedTargetSourceLedger: ledger,
    occurrences: [
      {
        lineageId: fingerprint,
        state: "reconfirmed",
        sourceFindingIds: ledger.map((x) => x.sourceFindingId),
        observationIds: ["obs-1", "obs-2"],
      },
    ],
    publishing: { inlineReviewChunks: [], lifecycle: [] },
  };
  const projectionJson = canonicalJson(projection),
    projectionHash = sha(projectionJson);
  const permit = {
    ...scope,
    executionId: "execution",
    generation: 1n,
    authorizationId: "auth",
    producerReleaseId: "release-1",
    reviewedHeadSha: head,
    reviewRevisionHash: revision,
    projectionHash,
  } as ReviewPublicationPermitIdentity;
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
      workSlots: slots,
    },
    observationRefs: refs,
    artifact: { projectionHash, projectionEnvelopeJson: projectionJson },
  } as unknown as ReviewExecutionSnapshot;
  const target = {
    targetId,
    threadId: "thread",
    markerFingerprint: fingerprint,
    threadStateHash: witness.commentStateHash,
    isResolved: false,
    parentOwnedByIntegration: true,
    hasRelevantInteractionAfterParent: false,
    parentCreatedAt: new Date(created),
    parentCommentId: "parent",
    parentBodyHash: witness.parentBodyHash,
    lastRelevantChangeAt: new Date(created),
  };
  const sourceObservation = {
    targetId,
    body,
    parentUpdatedAt: created,
    position: {
      oldPath: "src/a.ts",
      newPath: "src/a.ts",
      oldLine: 1,
      newLine: null,
      headSha: head,
    },
  };
  const history = {
    read: async () => [
      {
        threadId: "thread",
        version: 1,
        historyCut: {
          activatedAt: cut,
          activationVersion: 1,
          writerDigest: "f".repeat(64),
        },
        confirmed: null,
        pending: [],
      },
    ],
  };
  let minimum = 2,
    edited = false;
  const verifier = createRelatedTargetPublicationVerifier({
    observations: {
      findRelatedTargetForVerification: async (id) =>
        (observations.get(id) ?? null) as never,
      findById: async () => null,
    },
    executions: { findLease: async (id) => (leases.get(id) ?? null) as never },
    readVotePolicy: async () => ({
      voteIds: votes,
      inlineMinAgreement: minimum,
    }),
    sourceForProvider: () =>
      ({
        provider: "gitlab",
        resolveForReview: async () => ({
          status: "available",
          reviewedHeadSha: head,
          commandLedgerWatermark: 0n,
          targets: [{ ...target, hasRelevantInteractionAfterParent: edited }],
          observations: [sourceObservation],
        }),
      }) as never,
    history,
  });
  return {
    verify: () => verifier({ provider: "gitlab", permit, snapshot }),
    projection,
    permit,
    snapshot,
    observations,
    leases,
    setMinimum: (n: number) => {
      minimum = n;
    },
    setEdited: (v: boolean) => {
      edited = v;
    },
    update: () => {
      const value = canonicalJson(projection);
      (permit as { projectionHash: string }).projectionHash = sha(value);
      (
        snapshot.artifact as {
          projectionHash: string;
          projectionEnvelopeJson: string;
        }
      ).projectionHash = sha(value);
      (
        snapshot.artifact as { projectionEnvelopeJson: string }
      ).projectionEnvelopeJson = value;
    },
  };
}
describe("multi-lane related target effect verification", () => {
  it("requires matching persisted OCR V2 and Codex V3 when an attested mixed policy is provided", async () => {
    const f = await multiFixture(false, true);
    expect(await f.verify()).toBe(true);
    const codex = f.observations.get("obs-2") as { providerKind: string };
    codex.providerKind = "ocr";
    expect(await f.verify()).toBe(false);
    codex.providerKind = "codex";
    const lease = f.leases.get("lease-2") as {
      preparedManifestCanonicalJson: string;
    };
    lease.preparedManifestCanonicalJson =
      lease.preparedManifestCanonicalJson.replace(
        '"manifestVersion":3',
        '"manifestVersion":2',
      );
    expect(await f.verify()).toBe(false);
  });
  it("accepts the canonical two-vote envelope produced by the real engine", async () => {
    const vector = JSON.parse(
      readFileSync(
        new URL(
          "./test-fixtures/r01-engine-projection-v1.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as { canonicalJson: string; projectionHash: string };
    const f = await multiFixture();
    expect(sha(vector.canonicalJson)).toBe(vector.projectionHash);
    (f.permit as { projectionHash: string }).projectionHash =
      vector.projectionHash;
    (
      f.snapshot.artifact as {
        projectionHash: string;
        projectionEnvelopeJson: string;
      }
    ).projectionHash = vector.projectionHash;
    (
      f.snapshot.artifact as { projectionEnvelopeJson: string }
    ).projectionEnvelopeJson = vector.canonicalJson;
    expect(await f.verify()).toBe(true);
  });
  it("accepts an engine envelope combining a recurring issue and a distinct new finding", async () => {
    const vector = JSON.parse(
      readFileSync(
        new URL(
          "./test-fixtures/r01-engine-projection-v1-three.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as { canonicalJson: string; projectionHash: string };
    const f = await multiFixture(true);
    f.setMinimum(1);
    expect(sha(vector.canonicalJson)).toBe(vector.projectionHash);
    (f.permit as { projectionHash: string }).projectionHash =
      vector.projectionHash;
    (
      f.snapshot.artifact as {
        projectionHash: string;
        projectionEnvelopeJson: string;
      }
    ).projectionHash = vector.projectionHash;
    (
      f.snapshot.artifact as { projectionEnvelopeJson: string }
    ).projectionEnvelopeJson = vector.canonicalJson;
    expect(await f.verify()).toBe(true);
  });
  it("combines two distinct votes into one existing thread and rejects a fresh human edit", async () => {
    const f = await multiFixture();
    expect(await f.verify()).toBe(true);
    f.setEdited(true);
    expect(await f.verify()).toBe(false);
  });
  it("rejects split occurrences for one target", async () => {
    const f = await multiFixture();
    const first = f.projection.occurrences[0]!;
    f.projection.occurrences = [
      {
        ...first,
        sourceFindingIds: [first.sourceFindingIds[0]!],
        observationIds: ["obs-1"],
      },
      {
        ...first,
        sourceFindingIds: [first.sourceFindingIds[1]!],
        observationIds: ["obs-2"],
      },
    ];
    f.update();
    expect(await f.verify()).toBe(false);
  });
});
