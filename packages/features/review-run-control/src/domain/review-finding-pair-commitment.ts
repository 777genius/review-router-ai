/** Versioned data only: this contract grants neither a lease nor model dispatch. */
export type FindingPairCommitmentV1 = Readonly<{
  version: 1;
  executionId: string;
  workSlotId: string;
  reviewRevisionHash: string;
  headSha: string;
  staticPlanHash: string;
  inventoryHash: string;
  pairs: readonly FindingPairV1[];
}>;
export type FindingPairV1 = Readonly<{
  observationId: string;
  payloadHash: string;
  findingIndex: number;
  findingHash: string;
  targetId: string;
  fingerprint: string;
  targetStateHash: string;
}>;

/** Supplied by a future transaction adapter from locked, authoritative rows.
 * This function does not authenticate the caller, acquire locks, persist a
 * commitment, or reserve a paid request. All of those remain mandatory. */
export type PairBindingFactsV1 = Readonly<{
  executionId: string;
  workSlotId: string;
  authorizationId: string;
  producerReleaseId: string;
  mutationEpoch: bigint;
  executionGeneration: bigint;
  workspaceId: string;
  repositoryConnectionId: string;
  scmRepositoryIdentityId: string;
  pullRequestNumber: number;
  reviewRevisionHash: string;
  headSha: string;
  staticPlanHash: string;
  inventoryHash: string;
  discoverySlots: readonly Readonly<{
    executionId: string;
    workSlotId: string;
    taskKind: string;
    providerKind: string;
    providerVoteIdentityHash: string;
    state: string;
    acceptedObservationRefId: string | null;
  }>[];
  sources: readonly Readonly<{
    ref: Readonly<{
      observationRefId: string;
      executionId: string;
      workSlotId: string;
      observationId: string;
      providerVoteIdentityHash: string;
      providerInvocationKey: string;
      attachmentKind: string;
      sourceExecutionId: string;
      sourceLeaseId: string | null;
      sourceFencingToken: bigint | null;
      payloadHash: string;
      byteCount: number;
      findingCount: number;
    }>;
    observation: Readonly<{
      observationId: string;
      providerKind: string;
      providerVoteIdentityHash: string;
      providerInvocationKey: string;
      workspaceId: string;
      repositoryConnectionId: string;
      scmRepositoryIdentityId: string;
      pullRequestNumber: number;
      sourceExecutionId: string;
      sourceWorkSlotId: string;
      sourceAuthorizationId: string;
      sourceHeadSha: string;
      sourceReviewRevisionHash: string;
      sourcePlanHash: string;
      sourceLeaseId: string;
      sourceFencingToken: bigint;
      producerReleaseId: string;
      attemptId: string;
      manifestKey: string;
      byteCount: number;
      findingCount: number;
      taskKindSet: readonly string[];
      payloadHash: string;
      payloadJson: unknown;
    }>;
    sourceLease: Readonly<{
      leaseId: string;
      workspaceId: string;
      repositoryConnectionId: string;
      scmRepositoryIdentityId: string;
      pullRequestNumber: number;
      executionId: string;
      executionGeneration: bigint;
      workSlotId: string;
      authorizationId: string;
      producerReleaseId: string;
      reviewRevisionHash: string;
      mutationEpoch: bigint;
      providerVoteIdentityHash: string;
      providerInvocationKey: string;
      fencingToken: bigint;
      attemptId: string | null;
      preparedManifestKey: string | null;
      state: string;
      purpose: string;
    }>;
  }>[];
  /** Targets must come from the immutable, already validated assignment plan. */
  targets: readonly Readonly<Record<string, unknown>>[];
}>;

const id = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u;
const hash = /^[a-f0-9]{64}$/u;
const head = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const pairKeys = [
  "observationId",
  "payloadHash",
  "findingIndex",
  "findingHash",
  "targetId",
  "fingerprint",
  "targetStateHash",
] as const;
const commitmentKeys = [
  "version",
  "executionId",
  "workSlotId",
  "reviewRevisionHash",
  "headSha",
  "staticPlanHash",
  "inventoryHash",
  "pairs",
] as const;
const MAX_BYTES = 64 * 1024;
const MAX_PAYLOAD_BYTES = 512 * 1024;

function fail(): never {
  throw new Error("finding_pair_commitment_invalid");
}
function record(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null) &&
    Object.getOwnPropertySymbols(value).length === 0 &&
    Object.values(Object.getOwnPropertyDescriptors(value)).every(
      (descriptor) => descriptor.enumerable && "value" in descriptor,
    )
  );
}
function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    fail();
}
function boundedText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 4096 &&
    !value.includes("\0")
  );
}
function comparePair(a: FindingPairV1, b: FindingPairV1): number {
  return a.targetId < b.targetId
    ? -1
    : a.targetId > b.targetId
      ? 1
      : a.observationId < b.observationId
        ? -1
        : a.observationId > b.observationId
          ? 1
          : a.findingIndex - b.findingIndex;
}
/** Matches review-evidence stable JSON. Reject non-JSON values and -0. */
export function findingPairCanonicalJson(value: unknown): string {
  const seen = new Set<object>();
  function encode(item: unknown, depth: number): string {
    if (depth > 64) return fail();
    if (item === null || typeof item === "boolean" || typeof item === "string")
      return JSON.stringify(item);
    if (typeof item === "number")
      return Number.isFinite(item) && !Object.is(item, -0)
        ? JSON.stringify(item)
        : fail();
    if (typeof item !== "object" || seen.has(item)) return fail();
    seen.add(item);
    try {
      if (Array.isArray(item)) {
        const keys = Object.keys(item);
        if (
          Object.getOwnPropertySymbols(item).length !== 0 ||
          Object.getOwnPropertyNames(item).length !== item.length + 1 ||
          keys.length !== item.length ||
          keys.some((key, index) => {
            const descriptor = Object.getOwnPropertyDescriptor(item, key);
            return (
              key !== String(index) ||
              !descriptor?.enumerable ||
              !("value" in descriptor)
            );
          })
        )
          return fail();
        return `[${item.map((entry) => encode(entry, depth + 1)).join(",")}]`;
      }
      if (!record(item)) return fail();
      const keys = Object.keys(item).sort((a, b) =>
        a < b ? -1 : a > b ? 1 : 0,
      );
      return `{${keys.map((key) => `${JSON.stringify(key)}:${encode(item[key], depth + 1)}`).join(",")}}`;
    } finally {
      seen.delete(item);
    }
  }
  return encode(value, 0);
}
function preimage(prefix: string, value: unknown, limit: number): string {
  const canonical = findingPairCanonicalJson(value);
  if (new TextEncoder().encode(canonical).byteLength > limit) fail();
  return prefix + canonical;
}
export function findingPairFindingPreimage(value: unknown): string {
  if (!record(value)) return fail();
  return preimage("rr.finding-pair-finding.v1\0", value, MAX_PAYLOAD_BYTES);
}
export function findingPairTargetPreimage(value: unknown): string {
  if (!record(value)) return fail();
  return preimage("rr.finding-pair-target.v1\0", value, MAX_BYTES);
}
export function parseFindingPairCommitment(
  value: unknown,
): FindingPairCommitmentV1 {
  if (!record(value)) return fail();
  if (
    new TextEncoder().encode(findingPairCanonicalJson(value)).byteLength >
    MAX_BYTES
  )
    fail();
  exact(value, commitmentKeys);
  if (
    value.version !== 1 ||
    typeof value.executionId !== "string" ||
    !id.test(value.executionId) ||
    typeof value.workSlotId !== "string" ||
    !id.test(value.workSlotId) ||
    typeof value.headSha !== "string" ||
    !head.test(value.headSha) ||
    [value.reviewRevisionHash, value.staticPlanHash, value.inventoryHash].some(
      (v) => typeof v !== "string" || !hash.test(v),
    ) ||
    !Array.isArray(value.pairs) ||
    value.pairs.length < 1 ||
    value.pairs.length > 16
  )
    fail();
  const pairs: FindingPairV1[] = [];
  const targets = new Set<string>();
  const findings = new Set<string>();
  for (const raw of value.pairs) {
    if (!record(raw)) fail();
    exact(raw, pairKeys);
    if (
      typeof raw.observationId !== "string" ||
      !id.test(raw.observationId) ||
      [raw.payloadHash, raw.findingHash, raw.targetStateHash].some(
        (v) => typeof v !== "string" || !hash.test(v),
      ) ||
      typeof raw.findingIndex !== "number" ||
      !Number.isSafeInteger(raw.findingIndex) ||
      raw.findingIndex < 0 ||
      raw.findingIndex > 199 ||
      !boundedText(raw.targetId) ||
      !boundedText(raw.fingerprint)
    )
      fail();
    const pair = raw as FindingPairV1;
    const key = `${pair.observationId}\0${pair.findingIndex}`;
    if (
      targets.has(pair.targetId) ||
      findings.has(key) ||
      (pairs.length && comparePair(pairs[pairs.length - 1]!, pair) >= 0)
    )
      fail();
    targets.add(pair.targetId);
    findings.add(key);
    pairs.push(Object.freeze({ ...pair }));
  }
  const result = Object.freeze({
    version: 1 as const,
    executionId: value.executionId,
    workSlotId: value.workSlotId,
    reviewRevisionHash: value.reviewRevisionHash as string,
    headSha: value.headSha,
    staticPlanHash: value.staticPlanHash as string,
    inventoryHash: value.inventoryHash as string,
    pairs: Object.freeze(pairs),
  });
  if (
    new TextEncoder().encode(findingPairCanonicalJson(result)).byteLength >
    MAX_BYTES
  )
    fail();
  return result;
}
export function findingPairCommitmentPreimage(value: unknown): string {
  return preimage(
    "rr.finding-pair-commitment.v1\0",
    parseFindingPairCommitment(value),
    MAX_BYTES,
  );
}

/** Verify already-loaded persistent facts. The adapter MUST load these under
 * the same current-execution/lease fence as persistence and dispatch. */
export function assertFindingPairSourceBindingsWithDigest(
  value: unknown,
  facts: PairBindingFactsV1,
  digestUtf8: (value: string) => string,
): FindingPairCommitmentV1 {
  const commitment = parseFindingPairCommitment(value);
  for (const field of [
    "executionId",
    "workSlotId",
    "reviewRevisionHash",
    "headSha",
    "staticPlanHash",
    "inventoryHash",
  ] as const)
    if (commitment[field] !== facts[field]) fail();
  if (
    facts.discoverySlots.some(
      (slot) =>
        slot.executionId !== facts.executionId ||
        slot.taskKind !== "finding_discovery" ||
        slot.state === "pending" ||
        slot.state === "leased",
    )
  )
    fail();
  for (const pair of commitment.pairs) {
    const sources = facts.sources.filter(
      (source) => source.ref.observationId === pair.observationId,
    );
    const targets = facts.targets.filter(
      (target) => target.targetId === pair.targetId,
    );
    if (sources.length !== 1 || targets.length !== 1) fail();
    const source = sources[0]!;
    const { ref, observation, sourceLease } = source;
    const slots = facts.discoverySlots.filter(
      (slot) => slot.workSlotId === ref.workSlotId,
    );
    if (
      slots.length !== 1 ||
      slots[0]!.state !== "satisfied" ||
      slots[0]!.providerKind !== "ocr" ||
      slots[0]!.providerVoteIdentityHash !== ref.providerVoteIdentityHash ||
      observation.providerVoteIdentityHash !== ref.providerVoteIdentityHash ||
      slots[0]!.acceptedObservationRefId !== ref.observationRefId ||
      ref.executionId !== facts.executionId ||
      ref.attachmentKind !== "fresh_lease" ||
      ref.sourceExecutionId !== facts.executionId ||
      ref.sourceLeaseId === null ||
      ref.sourceLeaseId !== observation.sourceLeaseId ||
      ref.sourceFencingToken === null ||
      ref.sourceFencingToken !== observation.sourceFencingToken ||
      ref.providerInvocationKey !== observation.providerInvocationKey ||
      ref.byteCount !== observation.byteCount ||
      ref.findingCount !== observation.findingCount ||
      ref.payloadHash !== pair.payloadHash ||
      observation.observationId !== pair.observationId ||
      observation.providerKind !== "ocr" ||
      observation.workspaceId !== facts.workspaceId ||
      observation.repositoryConnectionId !== facts.repositoryConnectionId ||
      observation.scmRepositoryIdentityId !== facts.scmRepositoryIdentityId ||
      observation.pullRequestNumber !== facts.pullRequestNumber ||
      observation.sourceExecutionId !== facts.executionId ||
      observation.sourceWorkSlotId !== ref.workSlotId ||
      observation.sourceAuthorizationId !== facts.authorizationId ||
      observation.sourceHeadSha !== facts.headSha ||
      observation.sourceReviewRevisionHash !== facts.reviewRevisionHash ||
      observation.sourcePlanHash !== facts.staticPlanHash ||
      observation.producerReleaseId !== facts.producerReleaseId ||
      sourceLease.leaseId !== ref.sourceLeaseId ||
      sourceLease.fencingToken !== ref.sourceFencingToken ||
      sourceLease.workspaceId !== facts.workspaceId ||
      sourceLease.repositoryConnectionId !== facts.repositoryConnectionId ||
      sourceLease.scmRepositoryIdentityId !== facts.scmRepositoryIdentityId ||
      sourceLease.pullRequestNumber !== facts.pullRequestNumber ||
      sourceLease.executionId !== facts.executionId ||
      sourceLease.executionGeneration !== facts.executionGeneration ||
      sourceLease.workSlotId !== ref.workSlotId ||
      sourceLease.authorizationId !== facts.authorizationId ||
      sourceLease.producerReleaseId !== facts.producerReleaseId ||
      sourceLease.reviewRevisionHash !== facts.reviewRevisionHash ||
      sourceLease.mutationEpoch !== facts.mutationEpoch ||
      sourceLease.providerVoteIdentityHash !== ref.providerVoteIdentityHash ||
      sourceLease.providerInvocationKey !== ref.providerInvocationKey ||
      sourceLease.attemptId !== observation.attemptId ||
      sourceLease.preparedManifestKey !== observation.manifestKey ||
      sourceLease.state !== "released" ||
      sourceLease.purpose !== "provider_execution" ||
      observation.payloadHash !== pair.payloadHash ||
      observation.taskKindSet.length !== 1 ||
      observation.taskKindSet[0] !== "finding_discovery"
    )
      fail();
    const payload = observation.payloadJson;
    if (
      !record(payload) ||
      payload.payloadVersion !== 2 ||
      !Array.isArray(payload.normalizedFindings) ||
      pair.findingIndex >= payload.normalizedFindings.length
    )
      fail();
    const canonicalPayload = findingPairCanonicalJson(payload);
    if (
      new TextEncoder().encode(canonicalPayload).byteLength >
        MAX_PAYLOAD_BYTES ||
      new TextEncoder().encode(canonicalPayload).byteLength !==
        observation.byteCount ||
      payload.normalizedFindings.length !== observation.findingCount ||
      digestUtf8(canonicalPayload) !== pair.payloadHash ||
      digestUtf8(
        findingPairFindingPreimage(
          payload.normalizedFindings[pair.findingIndex],
        ),
      ) !== pair.findingHash
    )
      fail();
    const target = targets[0]!;
    if (
      target.fingerprint !== pair.fingerprint ||
      digestUtf8(findingPairTargetPreimage(target)) !== pair.targetStateHash
    )
      fail();
  }
  return commitment;
}
