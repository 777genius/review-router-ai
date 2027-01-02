import { canonicalJson } from "./review-run-control-types";
import {
  parseFindingPairCapabilityV1,
  type FindingPairCapabilityV1,
} from "@reviewrouter/shared";
import { reviewAgentExecutionProviderKind } from "./review-agent-profile";
import {
  getPrimaryReviewRunReviewer,
  getReviewRunGatewayAllocation,
  parseReviewRunRuntimeSnapshot,
  type ReviewRunRuntimeSnapshot,
  type ReviewRunRuntimeSnapshotV4,
} from "./review-run-runtime-snapshot";

/** Private admission only. Existing runtime/checkout parsers must reject it. */
export type ReviewRunRuntimeSnapshotV6 = Readonly<{
  snapshotVersion: 6;
  baseSnapshotCanonicalJson: string;
  allocationId: string;
  totalRequests: number;
  nonPairMaxRequests: number;
  pairMaxRequests: 1;
  pairCapability?: FindingPairCapabilityV1;
}>;

/** Staged admissions cannot issue a runtime bearer until V6 relay fencing exists. */
export function isStagedReviewRunSnapshot(
  value: string | null | undefined,
): boolean {
  if (value == null) return false;
  try {
    const raw: unknown = JSON.parse(value);
    return (
      !!raw &&
      typeof raw === "object" &&
      [6, 7].includes(Reflect.get(raw, "snapshotVersion"))
    );
  } catch {
    return true;
  }
}

export function createReviewRunRuntimeSnapshotV6(
  base: ReviewRunRuntimeSnapshotV4,
  rawCapability?: unknown,
): ReviewRunRuntimeSnapshotV6 {
  const canonical = canonicalJson(base);
  const verified = parseReviewRunRuntimeSnapshot(canonical);
  if (!verified || verified.snapshotVersion !== 4)
    throw new Error("gateway_v6_snapshot_invalid");
  const allocation = getReviewRunGatewayAllocation(
    verified,
    getPrimaryReviewRunReviewer(verified).transport.allocationId,
  );
  const reviewer = getPrimaryReviewRunReviewer(verified);
  if (
    allocation.limits.requests < 2 ||
    allocation.limits.requests > 10000 ||
    allocation.limits.concurrency > 128 ||
    allocation.limits.concurrency > allocation.limits.requests ||
    allocation.limits.requestBytes > 16777216 ||
    allocation.limits.outputBytes > 67108864 ||
    allocation.limits.tokens > 10000000
  )
    throw new Error("gateway_v6_snapshot_unavailable");
  const pairCapability =
    rawCapability === undefined
      ? undefined
      : parseFindingPairCapabilityV1(rawCapability);
  if (
    pairCapability &&
    (pairCapability.providerIndex !== reviewer.providerIndex ||
      pairCapability.providerKind !==
        reviewAgentExecutionProviderKind(reviewer.agentProfile) ||
      pairCapability.providerVoteIdentityHash !==
        reviewer.providerVoteIdentityHash ||
      pairCapability.model !== reviewer.requestedModel ||
      pairCapability.modelTransport !== "account_gateway" ||
      pairCapability.protocol !== "openai-responses" ||
      pairCapability.maxPromptBytes > allocation.limits.requestBytes ||
      pairCapability.maxResponseBytes > allocation.limits.outputBytes ||
      pairCapability.maxOutputTokens > allocation.limits.tokens)
  )
    throw new Error("gateway_v6_snapshot_invalid");
  return {
    snapshotVersion: 6,
    baseSnapshotCanonicalJson: canonical,
    allocationId: allocation.allocationId,
    totalRequests: allocation.limits.requests,
    nonPairMaxRequests: allocation.limits.requests - 1,
    pairMaxRequests: 1,
    ...(pairCapability ? { pairCapability } : {}),
  };
}

/** Only admission may unwrap this immutable V6 envelope to recheck original
 * configuration. The returned V4 view must never authorize a Gateway call. */
export function parseReviewRunAdmissionSnapshot(
  value: string | null | undefined,
): ReviewRunRuntimeSnapshot | null {
  if (value == null) return null;
  if (new TextEncoder().encode(value).byteLength > 262144)
    throw new Error("gateway_v6_snapshot_invalid");
  const raw: unknown = JSON.parse(value);
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Reflect.get(raw, "snapshotVersion") !== 6
  )
    return parseReviewRunRuntimeSnapshot(value);
  const original = Reflect.get(raw, "baseSnapshotCanonicalJson");
  if (typeof original !== "string")
    throw new Error("gateway_v6_snapshot_invalid");
  const base = parseReviewRunRuntimeSnapshot(original);
  if (!base || base.snapshotVersion !== 4)
    throw new Error("gateway_v6_snapshot_invalid");
  const expected = createReviewRunRuntimeSnapshotV6(
    base,
    Reflect.get(raw, "pairCapability"),
  );
  if (canonicalJson(expected) !== value) {
    // Read-only compatibility for previously persisted staged rows. They are
    // still denied runtime tokens; no capability may rely on the old name.
    if (expected.pairCapability) throw new Error("gateway_v6_snapshot_invalid");
    const { nonPairMaxRequests, ...other } = expected;
    if (
      canonicalJson({ ...other, discoveryMaxRequests: nonPairMaxRequests }) !==
      value
    )
      throw new Error("gateway_v6_snapshot_invalid");
  }
  return base;
}

/** Validates the entire canonical V6 envelope before returning private facts. */
export function parseReviewRunRuntimeSnapshotV6(
  value: string,
): ReviewRunRuntimeSnapshotV6 {
  const raw: unknown = JSON.parse(value);
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Reflect.get(raw, "snapshotVersion") !== 6
  )
    throw new Error("gateway_v6_snapshot_invalid");
  parseReviewRunAdmissionSnapshot(value);
  if (!Object.hasOwn(raw, "nonPairMaxRequests"))
    throw new Error("gateway_v6_snapshot_legacy");
  return raw as ReviewRunRuntimeSnapshotV6;
}
