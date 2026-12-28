import { canonicalJson } from "./review-run-control-types";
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
      Reflect.get(raw, "snapshotVersion") === 6
    );
  } catch {
    return true;
  }
}

export function createReviewRunRuntimeSnapshotV6(
  base: ReviewRunRuntimeSnapshotV4,
): ReviewRunRuntimeSnapshotV6 {
  const canonical = canonicalJson(base);
  const verified = parseReviewRunRuntimeSnapshot(canonical);
  if (!verified || verified.snapshotVersion !== 4)
    throw new Error("gateway_v6_snapshot_invalid");
  const allocation = getReviewRunGatewayAllocation(
    verified,
    getPrimaryReviewRunReviewer(verified).transport.allocationId,
  );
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
  return {
    snapshotVersion: 6,
    baseSnapshotCanonicalJson: canonical,
    allocationId: allocation.allocationId,
    totalRequests: allocation.limits.requests,
    nonPairMaxRequests: allocation.limits.requests - 1,
    pairMaxRequests: 1,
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
  const expected = createReviewRunRuntimeSnapshotV6(base);
  if (canonicalJson(expected) !== value) {
    // Read-only compatibility for previously persisted staged rows. They are
    // still denied runtime tokens; no capability may rely on the old name.
    const { nonPairMaxRequests, ...other } = expected;
    if (canonicalJson({ ...other, discoveryMaxRequests: nonPairMaxRequests }) !== value)
      throw new Error("gateway_v6_snapshot_invalid");
  }
  return base;
}
