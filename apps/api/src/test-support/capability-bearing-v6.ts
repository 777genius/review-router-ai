import {
  findingPairPlanContract,
  findingPairPlanDescriptorDigest,
} from "@reviewrouter/shared";
import {
  canonicalJson,
  createReviewRunRuntimeSnapshotV6,
  getPrimaryReviewRunReviewer,
  getReviewRunGatewayAllocation,
  reviewAgentExecutionProviderKind,
  type ReviewRunRuntimeSnapshotV4,
} from "@reviewrouter/features-review-run-control";
import { findingPairRequestedRouteHash } from "../review-finding-pair-capability";

/** Private staged test input, not an authenticated projection or bearer. */
export function capabilityBearingV6(base: ReviewRunRuntimeSnapshotV4): string {
  const reviewer = getPrimaryReviewRunReviewer(base);
  const allocation = getReviewRunGatewayAllocation(
    base,
    reviewer.transport.allocationId,
  );
  return canonicalJson(
    createReviewRunRuntimeSnapshotV6(base, {
      extensionId: findingPairPlanContract.extensionId,
      version: 1,
      descriptorDigest: findingPairPlanDescriptorDigest,
      executor: findingPairPlanContract.executor,
      providerIndex: reviewer.providerIndex,
      providerKind: reviewAgentExecutionProviderKind(reviewer.agentProfile),
      providerVoteIdentityHash: reviewer.providerVoteIdentityHash,
      model: reviewer.requestedModel,
      modelTransport: "account_gateway",
      protocol: "openai-responses",
      routeIdentityHash: findingPairRequestedRouteHash(canonicalJson(base)),
      maxDispatches: 1,
      attemptBudget: 1,
      maxPairs: 1,
      maxPromptBytes: Math.min(1024, allocation.limits.requestBytes),
      maxResponseBytes: Math.min(1024, allocation.limits.outputBytes),
      maxOutputTokens: Math.min(128, allocation.limits.tokens),
      deadlineMs: 1000,
      promptVersion: findingPairPlanContract.promptVersion,
      policyDigest: "a".repeat(64),
      outputSchemaDigest: "b".repeat(64),
    }),
  );
}
