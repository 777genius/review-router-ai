// Generated from shared/src/review-gateway-checkout-v2.ts. Do not edit.
import {
  parseFindingPairCapabilityV1,
  type FindingPairCapabilityV1,
} from "./review-finding-pair-plan-contract";

/** Account-Gateway-specific checkout metadata only; never authority to
 * dispatch or proof that a reservation or actual execution exists. Hosted
 * and other model transports require their own versioned contract. */
export type ReviewGatewayCheckoutProjectionV1 = Readonly<{
  version: 1;
  snapshotVersion: 6;
  authorizationId: string;
  producerReleaseId: string;
  mutationEpoch: string;
  headSha: string;
  reviewRevisionHash: string;
  snapshotHash: string;
  deadline: string;
  primaryReviewerId: string;
  pairOwnerReviewerId: string;
  allocations: readonly Readonly<{
    allocationId: string;
    totalRequests: number;
    nonPairMaxRequests: number;
    pairMaxRequests: 0 | 1;
    concurrency: number;
    requestBytes: number;
    outputBytes: number;
    maxOutputTokens: number;
  }>[];
  reviewers: readonly Readonly<{
    reviewerId: string;
    providerIndex: number;
    providerVoteIdentityHash: string;
    providerKind: string;
    model: string;
    allocationId: string;
    routeIdentityHash: string;
  }>[];
  pairCapability: FindingPairCapabilityV1;
  pairCapabilityHash: string;
}>;
export type ReviewGatewayRuntimeConfigV2 = Readonly<{
  protocolVersion: 2;
  configVersion: number;
  runtimeEnv: Readonly<Record<string, string>>;
  gatewayProjection: ReviewGatewayCheckoutProjectionV1;
}>;
export type ReviewGatewayScmCheckoutV2 = Readonly<{
  protocolVersion: 2;
  repository: string;
  headSha: string;
  token: string;
  expiresAt: string;
  permissions: Readonly<{ contents: "read"; pullRequests: "read" }>;
  runtimeConfig: ReviewGatewayRuntimeConfigV2;
}>;
function fail(): never {
  throw new Error("review_gateway_checkout_v2_invalid");
}
function object(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null) ||
    Object.getOwnPropertySymbols(value).length ||
    Object.getOwnPropertyNames(value).length !== keys.length ||
    Object.values(Object.getOwnPropertyDescriptors(value)).some(
      (d) => !d.enumerable || !("value" in d),
    ) ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    return false;
  return true;
}
function hash(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}
function ref(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value)
  );
}
function boundedText(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= max &&
    value.trim() === value &&
    !/[\u0000-\u001f]/.test(value)
  );
}
function integer(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
  );
}
function array(value: unknown, max: number): value is unknown[] {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > max ||
    Object.getOwnPropertySymbols(value).length ||
    Object.getOwnPropertyNames(value).length !== value.length + 1
  )
    return false;
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !d.enumerable || !("value" in d)) return false;
  }
  return true;
}

/** SHA-256 of these exact UTF-8 bytes must equal pairCapabilityHash. Hashing
 * itself stays at the consumer boundary; parsing alone does not verify it. */
export function reviewGatewayPairCapabilityHashPreimage(
  value: unknown,
): string {
  const capability = parseFindingPairCapabilityV1(value);
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(capability).sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      ),
    ),
  );
}

/** The caller must verify hashes against server-owned canonical snapshots and
 * capability bytes, and compare all lanes against the admitted reviewer plan. */
export function parseReviewGatewayCheckoutProjectionV1(
  value: unknown,
): ReviewGatewayCheckoutProjectionV1 {
  if (
    !object(value, [
      "version",
      "snapshotVersion",
      "authorizationId",
      "producerReleaseId",
      "mutationEpoch",
      "headSha",
      "reviewRevisionHash",
      "snapshotHash",
      "deadline",
      "primaryReviewerId",
      "pairOwnerReviewerId",
      "allocations",
      "reviewers",
      "pairCapability",
      "pairCapabilityHash",
    ])
  )
    return fail();
  if (
    value.version !== 1 ||
    value.snapshotVersion !== 6 ||
    !boundedText(value.authorizationId, 255) ||
    !boundedText(value.producerReleaseId, 255) ||
    typeof value.mutationEpoch !== "string" ||
    !/^[1-9][0-9]{0,18}$/.test(value.mutationEpoch) ||
    BigInt(value.mutationEpoch) > 9223372036854775807n ||
    typeof value.headSha !== "string" ||
    !/^[a-f0-9]{40}$/.test(value.headSha) ||
    !hash(value.reviewRevisionHash) ||
    !hash(value.snapshotHash) ||
    !hash(value.pairCapabilityHash) ||
    typeof value.deadline !== "string" ||
    !Number.isFinite(Date.parse(value.deadline)) ||
    new Date(value.deadline).toISOString() !== value.deadline ||
    !ref(value.primaryReviewerId) ||
    !ref(value.pairOwnerReviewerId) ||
    value.pairOwnerReviewerId !== value.primaryReviewerId ||
    !array(value.allocations, 16) ||
    !array(value.reviewers, 16)
  )
    return fail();
  const allocations = value.allocations.map((a) => {
    if (
      !object(a, [
        "allocationId",
        "totalRequests",
        "nonPairMaxRequests",
        "pairMaxRequests",
        "concurrency",
        "requestBytes",
        "outputBytes",
        "maxOutputTokens",
      ]) ||
      !ref(a.allocationId) ||
      !integer(a.totalRequests, 1, 10000) ||
      !integer(a.concurrency, 1, 128) ||
      a.concurrency > a.totalRequests ||
      !integer(a.pairMaxRequests, 0, 1) ||
      !integer(a.nonPairMaxRequests, 0, 10000) ||
      a.nonPairMaxRequests + a.pairMaxRequests !== a.totalRequests ||
      !integer(a.requestBytes, 1, 16777216) ||
      !integer(a.outputBytes, 1, 67108864) ||
      !integer(a.maxOutputTokens, 1, 10000000)
    )
      return fail();
    return a;
  });
  const reviewers = value.reviewers.map((r) => {
    if (
      !object(r, [
        "reviewerId",
        "providerIndex",
        "providerVoteIdentityHash",
        "providerKind",
        "model",
        "allocationId",
        "routeIdentityHash",
      ]) ||
      !ref(r.reviewerId) ||
      !integer(r.providerIndex, 0, 15) ||
      !hash(r.providerVoteIdentityHash) ||
      !boundedText(r.providerKind, 64) ||
      !boundedText(r.model, 256) ||
      !ref(r.allocationId) ||
      !hash(r.routeIdentityHash)
    )
      return fail();
    return r;
  });
  if (
    new Set(allocations.map((a) => a.allocationId)).size !==
      allocations.length ||
    new Set(reviewers.map((r) => r.reviewerId)).size !== reviewers.length ||
    new Set(reviewers.map((r) => r.providerIndex)).size !== reviewers.length ||
    new Set(reviewers.map((r) => r.providerVoteIdentityHash)).size !==
      reviewers.length ||
    reviewers.some(
      (r) => !allocations.some((a) => a.allocationId === r.allocationId),
    ) ||
    allocations.some(
      (a) => !reviewers.some((r) => r.allocationId === a.allocationId),
    ) ||
    allocations.filter((a) => a.pairMaxRequests === 1).length !== 1 ||
    !reviewers.some((r) => r.reviewerId === value.primaryReviewerId)
  )
    return fail();
  const capability = parseFindingPairCapabilityV1(value.pairCapability);
  const owner = reviewers.find(
    (r) => r.reviewerId === value.pairOwnerReviewerId,
  );
  const allocation = allocations.find(
    (a) => a.allocationId === owner?.allocationId,
  );
  if (
    !owner ||
    !allocation ||
    allocation.pairMaxRequests !== 1 ||
    owner.providerIndex !== capability.providerIndex ||
    owner.providerKind !== capability.providerKind ||
    owner.providerVoteIdentityHash !== capability.providerVoteIdentityHash ||
    owner.model !== capability.model ||
    owner.routeIdentityHash !== capability.routeIdentityHash ||
    capability.modelTransport !== "account_gateway" ||
    capability.protocol !== "openai-responses" ||
    capability.maxPromptBytes > (allocation.requestBytes as number) ||
    capability.maxResponseBytes > (allocation.outputBytes as number) ||
    capability.maxOutputTokens > (allocation.maxOutputTokens as number)
  )
    return fail();
  return Object.freeze({
    ...value,
    allocations: Object.freeze(
      allocations.map((entry) => Object.freeze({ ...entry })),
    ),
    reviewers: Object.freeze(
      reviewers.map((entry) => Object.freeze({ ...entry })),
    ),
    pairCapability: capability,
  }) as ReviewGatewayCheckoutProjectionV1;
}

/** Strict distinct version: never silently extend v1 runtimeConfig. Shape
 * validation does not establish that runtimeEnv is secret-free: the future
 * server emitter must apply its own allowlist before issuing this payload.
 * HTTP callers must enforce their own total encoded response size limit. */
export function parseReviewGatewayRuntimeConfigV2(
  value: unknown,
): ReviewGatewayRuntimeConfigV2 {
  if (
    !object(value, [
      "protocolVersion",
      "configVersion",
      "runtimeEnv",
      "gatewayProjection",
    ]) ||
    value.protocolVersion !== 2 ||
    !integer(value.configVersion, 1, 2147483647) ||
    !value.runtimeEnv ||
    typeof value.runtimeEnv !== "object" ||
    Array.isArray(value.runtimeEnv) ||
    (Object.getPrototypeOf(value.runtimeEnv) !== Object.prototype &&
      Object.getPrototypeOf(value.runtimeEnv) !== null) ||
    Object.getOwnPropertySymbols(value.runtimeEnv).length
  )
    return fail();
  const descriptors = Object.getOwnPropertyDescriptors(value.runtimeEnv);
  if (
    Object.keys(descriptors).length > 256 ||
    Object.entries(descriptors).some(
      ([key, d]) =>
        !/^[A-Z][A-Z0-9_]{0,127}$/.test(key) ||
        !d.enumerable ||
        !("value" in d) ||
        typeof d.value !== "string" ||
        d.value.length > 65536,
    )
  )
    return fail();
  return Object.freeze({
    protocolVersion: 2,
    configVersion: value.configVersion,
    runtimeEnv: Object.freeze(
      Object.fromEntries(
        Object.entries(descriptors).map(([key, d]) => [key, d.value]),
      ),
    ),
    gatewayProjection: parseReviewGatewayCheckoutProjectionV1(
      value.gatewayProjection,
    ),
  }) as ReviewGatewayRuntimeConfigV2;
}

/** GitHub checkout wrapper; GitLab returns the runtimeConfig V2 directly. */
export function parseReviewGatewayScmCheckoutV2(
  value: unknown,
): ReviewGatewayScmCheckoutV2 {
  if (
    !object(value, [
      "protocolVersion",
      "repository",
      "headSha",
      "token",
      "expiresAt",
      "permissions",
      "runtimeConfig",
    ]) ||
    value.protocolVersion !== 2 ||
    typeof value.repository !== "string" ||
    value.repository.length > 201 ||
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value.repository) ||
    typeof value.token !== "string" ||
    !/^[A-Za-z0-9._~-]{1,16384}$/.test(value.token) ||
    typeof value.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(value.expiresAt)) ||
    new Date(value.expiresAt).toISOString() !== value.expiresAt ||
    !object(value.permissions, ["contents", "pullRequests"]) ||
    value.permissions.contents !== "read" ||
    value.permissions.pullRequests !== "read"
  )
    return fail();
  const runtime = parseReviewGatewayRuntimeConfigV2(value.runtimeConfig);
  if (value.headSha !== runtime.gatewayProjection.headSha) return fail();
  return Object.freeze({
    ...value,
    permissions: Object.freeze({ contents: "read", pullRequests: "read" }),
    runtimeConfig: runtime,
  }) as ReviewGatewayScmCheckoutV2;
}
