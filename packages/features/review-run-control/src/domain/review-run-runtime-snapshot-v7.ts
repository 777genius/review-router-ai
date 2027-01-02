import {
  findingPairRequestPolicyDigestV1,
  findingPairResponseSchemaDigestV1,
  findingPairRoutePolicyDigestV1,
  type FindingPairNormalizationV1,
} from "@reviewrouter/shared";
import { canonicalJson } from "./review-run-control-types";
import { parseProducerFindingPairProfile } from "./producer-release";
import {
  getReviewRunGatewayAllocation,
  parseReviewRunRuntimeSnapshot,
} from "./review-run-runtime-snapshot";
import { parseReviewRunRuntimeSnapshotV6 } from "./review-run-runtime-snapshot-v6";

/** Private, closed staging snapshot; no bearer, reservation or dispatch authority. */
export type ReviewRunRuntimeSnapshotV7 = Readonly<{
  snapshotVersion: 7;
  baseSnapshotCanonicalJson: string;
  routePolicyDigest: typeof findingPairRoutePolicyDigestV1;
  reviewerRoutes: readonly Readonly<{
    reviewerId: string;
    allocationId: string;
    profileRef: string;
    model: string;
    normalization: FindingPairNormalizationV1;
  }>[];
}>;
function fail(): never {
  throw new Error("gateway_v7_snapshot_invalid");
}

/** Profile must originate from the locked producer attestation, never a client. */
export function createReviewRunRuntimeSnapshotV7(
  baseSnapshotCanonicalJson: string,
  rawProfile: unknown,
): ReviewRunRuntimeSnapshotV7 {
  const v6 = parseReviewRunRuntimeSnapshotV6(baseSnapshotCanonicalJson);
  const profile = parseProducerFindingPairProfile(rawProfile);
  if (
    !v6.pairCapability ||
    profile.routePolicyVersion !== 1 ||
    profile.routePolicyDigest !== findingPairRoutePolicyDigestV1 ||
    profile.policyDigest !== findingPairRequestPolicyDigestV1 ||
    profile.outputSchemaDigest !== findingPairResponseSchemaDigestV1 ||
    v6.pairCapability.policyDigest !== profile.policyDigest ||
    v6.pairCapability.outputSchemaDigest !== profile.outputSchemaDigest
  )
    return fail();
  const base = parseReviewRunRuntimeSnapshot(v6.baseSnapshotCanonicalJson);
  if (!base || base.snapshotVersion !== 4) return fail();
  const config: unknown = JSON.parse(base.configurationCanonicalJson);
  if (
    !config ||
    typeof config !== "object" ||
    !Array.isArray(Reflect.get(config, "providers"))
  )
    return fail();
  const providers = Reflect.get(config, "providers") as unknown[];
  const reviewerRoutes = base.reviewers
    .map((reviewer) => {
      const allocation = getReviewRunGatewayAllocation(
        base,
        reviewer.transport.allocationId,
      );
      const provider = providers[reviewer.providerIndex];
      if (
        !provider ||
        typeof provider !== "object" ||
        Array.isArray(provider) ||
        reviewer.transport.kind !== "account_gateway" ||
        Reflect.get(provider, "authMode") !== "codex_account_gateway" ||
        Reflect.get(provider, "gatewayBindingId") !== allocation.bindingId ||
        Reflect.get(provider, "gatewayProfileRef") !== allocation.profileRef ||
        Reflect.get(provider, "model") !== reviewer.requestedModel
      )
        return fail();
      return Object.freeze({
        reviewerId: reviewer.reviewerId,
        allocationId: allocation.allocationId,
        profileRef: allocation.profileRef,
        model: reviewer.requestedModel,
        normalization: "gateway-responses-v1" as const,
      });
    })
    .sort((a, b) =>
      a.reviewerId < b.reviewerId ? -1 : a.reviewerId > b.reviewerId ? 1 : 0,
    );
  return Object.freeze({
    snapshotVersion: 7,
    baseSnapshotCanonicalJson,
    routePolicyDigest: findingPairRoutePolicyDigestV1,
    reviewerRoutes: Object.freeze(reviewerRoutes),
  });
}

/** Parsing validates structure, not the current producer/selection/session. */
export function parseReviewRunRuntimeSnapshotV7(
  value: string,
): ReviewRunRuntimeSnapshotV7 {
  if (new TextEncoder().encode(value).byteLength > 262144) return fail();
  const raw: unknown = JSON.parse(value);
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Reflect.get(raw, "snapshotVersion") !== 7 ||
    typeof Reflect.get(raw, "baseSnapshotCanonicalJson") !== "string"
  )
    return fail();
  const base = Reflect.get(raw, "baseSnapshotCanonicalJson") as string;
  const v6 = parseReviewRunRuntimeSnapshotV6(base);
  if (!v6.pairCapability) return fail();
  const expected = createReviewRunRuntimeSnapshotV7(base, {
    extensionId: v6.pairCapability.extensionId,
    descriptorDigest: v6.pairCapability.descriptorDigest,
    policyDigest: findingPairRequestPolicyDigestV1,
    outputSchemaDigest: findingPairResponseSchemaDigestV1,
    routePolicyVersion: 1,
    routePolicyDigest: findingPairRoutePolicyDigestV1,
  });
  if (canonicalJson(expected) !== value) return fail();
  return expected;
}
