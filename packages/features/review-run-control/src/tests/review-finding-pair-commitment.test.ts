import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  findingPairCanonicalJson,
  parseFindingPairCommitment,
  type PairBindingFactsV1,
} from "../domain/review-finding-pair-commitment";
import {
  assertFindingPairSourceBindings,
  findingPairCommitmentHash,
  findingPairFindingHash,
  findingPairTargetHash,
} from "../infrastructure/finding-pair-digest";

const h = (s: string) => createHash("sha256").update(s).digest("hex");
function fixture() {
  const finding = {
    category: "security",
    title: "Check access",
    message: "Require an owner for this change",
    evidence: ["role > 0"],
    placementConfidence: 0.75,
    suggestion: null,
    startLine: 1,
    endLine: 1,
    severity: "major",
    normalizedFailureModeHash: h("issue"),
    path: "src/a.ts",
  };
  const payload = {
    payloadVersion: 2,
    normalizedFindings: [finding],
    normalizedLifecycleRevalidations: [],
    safeUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
  };
  const target = {
    targetId: "target:1",
    fingerprint: "marker:1",
    commentStateHash: h("state"),
    originalPath: "src/a.ts",
    originalLine: 1,
  };
  const payloadHash = h(findingPairCanonicalJson(payload));
  const byteCount = new TextEncoder().encode(
    findingPairCanonicalJson(payload),
  ).byteLength;
  const commitment = {
    version: 1,
    executionId: "rr:exec:1",
    workSlotId: "pair:1",
    reviewRevisionHash: h("rev"),
    headSha: "a".repeat(40),
    staticPlanHash: h("plan"),
    inventoryHash: h("inventory"),
    pairs: [
      {
        observationId: "observation:1",
        payloadHash,
        findingIndex: 0,
        findingHash: findingPairFindingHash(finding),
        targetId: target.targetId,
        fingerprint: target.fingerprint,
        targetStateHash: findingPairTargetHash(target),
      },
    ],
  };
  const facts: PairBindingFactsV1 = {
    ...commitment,
    authorizationId: "auth:1",
    producerReleaseId: "release:1",
    mutationEpoch: 1n,
    executionGeneration: 1n,
    workspaceId: "workspace:1",
    repositoryConnectionId: "connection:1",
    scmRepositoryIdentityId: "repo:1",
    pullRequestNumber: 1,
    discoverySlots: [
      {
        executionId: commitment.executionId,
        workSlotId: "review:1",
        taskKind: "finding_discovery",
        providerKind: "ocr",
        providerVoteIdentityHash: h("vote"),
        state: "satisfied",
        acceptedObservationRefId: "ref:1",
      },
    ],
    sources: [
      {
        ref: {
          observationRefId: "ref:1",
          executionId: commitment.executionId,
          workSlotId: "review:1",
          observationId: "observation:1",
          providerVoteIdentityHash: h("vote"),
          providerInvocationKey: h("invocation"),
          attachmentKind: "fresh_lease",
          sourceExecutionId: commitment.executionId,
          sourceLeaseId: "source-lease:1",
          sourceFencingToken: 9n,
          byteCount,
          findingCount: 1,
          payloadHash,
        },
        observation: {
          observationId: "observation:1",
          providerKind: "ocr",
          providerVoteIdentityHash: h("vote"),
          providerInvocationKey: h("invocation"),
          workspaceId: "workspace:1",
          repositoryConnectionId: "connection:1",
          scmRepositoryIdentityId: "repo:1",
          pullRequestNumber: 1,
          sourceExecutionId: commitment.executionId,
          sourceWorkSlotId: "review:1",
          sourceAuthorizationId: "auth:1",
          sourceHeadSha: commitment.headSha,
          sourceReviewRevisionHash: commitment.reviewRevisionHash,
          sourcePlanHash: commitment.staticPlanHash,
          sourceLeaseId: "source-lease:1",
          sourceFencingToken: 9n,
          producerReleaseId: "release:1",
          attemptId: "attempt:1",
          manifestKey: h("manifest"),
          byteCount,
          findingCount: 1,
          taskKindSet: ["finding_discovery"],
          payloadHash,
          payloadJson: payload,
        },
        sourceLease: {
          leaseId: "source-lease:1",
          workspaceId: "workspace:1",
          repositoryConnectionId: "connection:1",
          scmRepositoryIdentityId: "repo:1",
          pullRequestNumber: 1,
          executionId: commitment.executionId,
          executionGeneration: 1n,
          workSlotId: "review:1",
          authorizationId: "auth:1",
          producerReleaseId: "release:1",
          reviewRevisionHash: commitment.reviewRevisionHash,
          mutationEpoch: 1n,
          providerVoteIdentityHash: h("vote"),
          providerInvocationKey: h("invocation"),
          fencingToken: 9n,
          attemptId: "attempt:1",
          preparedManifestKey: h("manifest"),
          state: "released",
          purpose: "provider_execution",
        },
      },
    ],
    targets: [target],
  };
  return { commitment, facts, finding, payload, target };
}

describe("finding pair commitment v1", () => {
  it("binds an accepted fresh observation and the exact frozen target", () => {
    const { commitment, facts } = fixture();
    expect(assertFindingPairSourceBindings(commitment, facts)).toEqual(
      commitment,
    );
    expect(findingPairCommitmentHash(commitment)).toMatch(/^[a-f0-9]{64}$/);
    expect(findingPairFindingHash({ b: 0.75, a: 1 })).toBe(
      findingPairFindingHash({ a: 1, b: 0.75 }),
    );
    expect(findingPairFindingHash({ a: 1 })).not.toBe(
      findingPairTargetHash({ a: 1 }),
    );
  });
  it("matches the public engine's finding digest vector", () => {
    expect(
      findingPairFindingHash({
        category: "security",
        placementConfidence: 0.75,
        title: "Access",
      }),
    ).toBe("41ae8e54294b3146ac69af6d3846fb4bf032e4d511dd94636e681198771d480a");
  });
  it("rejects unknown fields, invalid ids, hashes, indexes and empty or oversized lists", () => {
    const { commitment } = fixture();
    for (const invalid of [
      { ...commitment, extra: true },
      { ...commitment, headSha: "A".repeat(40) },
      { ...commitment, workSlotId: "bad id" },
      { ...commitment, pairs: [] },
      { ...commitment, pairs: Array(17).fill(commitment.pairs[0]) },
      {
        ...commitment,
        pairs: [{ ...commitment.pairs[0]!, findingIndex: 200 }],
      },
      { ...commitment, pairs: [{ ...commitment.pairs[0]!, extra: true }] },
    ])
      expect(() => parseFindingPairCommitment(invalid)).toThrow();
  });
  it("rejects duplicate target, duplicate source, and out-of-order pairs", () => {
    const { commitment } = fixture();
    const p = commitment.pairs[0]!;
    for (const pairs of [
      [p, p],
      [p, { ...p, observationId: "observation:2" }],
      [p, { ...p, targetId: "target:2" }],
      [{ ...p, targetId: "target:z", observationId: "observation:2" }, p],
    ])
      expect(() =>
        parseFindingPairCommitment({ ...commitment, pairs }),
      ).toThrow();
  });
  it("rejects non-JSON, cyclic, non-finite and negative-zero values", () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    const sparse = new Array(1);
    const disguisedSparse = new Array(1);
    Object.assign(disguisedSparse, { extra: true });
    for (const value of [
      undefined,
      NaN,
      Infinity,
      -0,
      new Date(),
      { a: undefined },
      cycle,
      sparse,
      disguisedSparse,
    ])
      expect(() => findingPairCanonicalJson(value)).toThrow();
    expect(() => findingPairFindingHash([1])).toThrow();
    expect(() => findingPairTargetHash(null)).toThrow();
  });
  it("rejects pending discovery, non-accepted refs and changed source metadata", () => {
    const { commitment, facts } = fixture();
    const source = facts.sources[0]!;
    const slot = facts.discoverySlots[0]!;
    for (const bad of [
      { ...facts, discoverySlots: [{ ...slot, state: "pending" }] },
      {
        ...facts,
        sources: [
          {
            ...source,
            sourceLease: { ...source.sourceLease, executionGeneration: 2n },
          },
        ],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            ref: { ...source.ref, providerInvocationKey: h("other") },
          },
        ],
      },
      {
        ...facts,
        sources: [{ ...source, ref: { ...source.ref, sourceLeaseId: null } }],
      },
      {
        ...facts,
        sources: [
          { ...source, ref: { ...source.ref, sourceFencingToken: 10n } },
        ],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            ref: { ...source.ref, byteCount: source.ref.byteCount + 1 },
          },
        ],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            sourceLease: { ...source.sourceLease, state: "active" },
          },
        ],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            sourceLease: { ...source.sourceLease, attemptId: "other" },
          },
        ],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            sourceLease: {
              ...source.sourceLease,
              preparedManifestKey: h("other"),
            },
          },
        ],
      },
      {
        ...facts,
        discoverySlots: [{ ...slot, providerVoteIdentityHash: h("other") }],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            ref: { ...source.ref, providerVoteIdentityHash: h("other") },
          },
        ],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            observation: {
              ...source.observation,
              providerVoteIdentityHash: h("other"),
            },
          },
        ],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            observation: { ...source.observation, sourcePlanHash: h("other") },
          },
        ],
      },
      { ...facts, discoverySlots: [{ ...slot, providerKind: "codex" }] },
      {
        ...facts,
        sources: [
          {
            ...source,
            observation: { ...source.observation, providerKind: "codex" },
          },
        ],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            observation: { ...source.observation, workspaceId: "other" },
          },
        ],
      },
      {
        ...facts,
        discoverySlots: [{ ...slot, acceptedObservationRefId: "other" }],
      },
      {
        ...facts,
        sources: [{ ...source, ref: { ...source.ref, executionId: "other" } }],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            ref: { ...source.ref, attachmentKind: "exact_revision_reuse" },
          },
        ],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            observation: {
              ...source.observation,
              sourceAuthorizationId: "other",
            },
          },
        ],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            observation: {
              ...source.observation,
              sourceHeadSha: "b".repeat(40),
            },
          },
        ],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            observation: {
              ...source.observation,
              sourceReviewRevisionHash: h("other"),
            },
          },
        ],
      },
      {
        ...facts,
        sources: [
          {
            ...source,
            observation: {
              ...source.observation,
              taskKindSet: ["lifecycle_revalidation"],
            },
          },
        ],
      },
    ])
      expect(() => assertFindingPairSourceBindings(commitment, bad)).toThrow();
  });
  it("rejects tampered payload, finding, target, revision, and ambiguous sources", () => {
    const { commitment, facts, payload, target } = fixture();
    const source = facts.sources[0]!;
    for (const bad of [
      { ...facts, headSha: "b".repeat(40) },
      { ...facts, sources: [] },
      { ...facts, sources: [source, source] },
      { ...facts, targets: [target, target] },
      { ...facts, targets: [{ ...target, originalLine: 2 }] },
      {
        ...facts,
        sources: [
          {
            ...source,
            observation: {
              ...source.observation,
              payloadJson: { ...payload, normalizedFindings: [] },
            },
          },
        ],
      },
    ])
      expect(() => assertFindingPairSourceBindings(commitment, bad)).toThrow();
    expect(() =>
      assertFindingPairSourceBindings(
        {
          ...commitment,
          pairs: [{ ...commitment.pairs[0]!, findingHash: h("different") }],
        },
        facts,
      ),
    ).toThrow();
  });
  it("rejects unsupported payload versions even when all stored hashes agree", () => {
    const { commitment, facts, payload } = fixture();
    const source = facts.sources[0]!;
    const changedPayload = { ...payload, payloadVersion: 1 };
    const payloadHash = h(findingPairCanonicalJson(changedPayload));
    const changedCommitment = {
      ...commitment,
      pairs: [{ ...commitment.pairs[0]!, payloadHash }],
    };
    const changedFacts = {
      ...facts,
      sources: [
        {
          ...source,
          ref: { ...source.ref, payloadHash },
          observation: {
            ...source.observation,
            payloadHash,
            payloadJson: changedPayload,
          },
        },
      ],
    };
    expect(() =>
      assertFindingPairSourceBindings(changedCommitment, changedFacts),
    ).toThrow();
  });
});
