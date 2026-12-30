import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  ReviewProviderKind,
  type ReviewRunAuthorization,
} from "@reviewrouter/features-review-run-control";
import {
  relatedTargetContextExtensionV1,
  relatedTargetCodexContextExtensionV1,
  reviewActionV2PublishedSchemaDigest,
} from "@reviewrouter/protocol-review-action-v2";
import { isRelatedTargetReleaseAttested } from "./review-related-target-release-proof";
import type { RelatedTargetAuthorization } from "./review-related-target-capability";

const hash = (value: string) => value.repeat(64);
const agent = {
  profileRef: "ocr-approved",
  agentKind: "ocr",
  binarySha256: hash("a"),
  packageVersion: "1.2.3",
  modelTransports: ["account_gateway"],
  contextGateway: false,
  cancellation: true,
};
const reviewers = [0, 1].map((providerIndex) => ({
  reviewerId: `reviewer-${providerIndex}`,
  providerIndex,
  providerVoteIdentityHash: String(providerIndex).repeat(64),
  required: true,
  transport: { kind: "account_gateway", allocationId: "allocation-0" },
  requestedModel: `model-${providerIndex}`,
  reasoningEffort: "high",
  agenticContext: true,
  fastMode: false,
  agentProfile: agent,
  agentProfileDigest: hash("b"),
  concurrencyGroupId: "allocation-0",
  investigationGrant: null,
}));
const snapshot = {
  snapshotVersion: 4,
  configurationSource: "workspace",
  configurationVersion: 1,
  workspaceConfigurationVersion: 1,
  repositoryConfigurationVersion: null,
  effectivePolicyDigest: `sha256:${hash("c")}`,
  producer: {
    producerReleaseId: "producer",
    actionCommitSha: "d".repeat(40),
    runtimeCommitSha: "e".repeat(40),
  },
  configurationCanonicalJson: canonicalJson({
    schemaVersion: 3,
    providers: reviewers.map((row) => ({
      authMode: "codex_account_gateway",
      gatewayBindingId: "binding",
      gatewayProfileRef: "profile",
      model: row.requestedModel,
      reasoningEffort: "high",
      agenticContext: true,
      fastMode: false,
    })),
  }),
  deadline: "2126-10-29T00:00:00.000Z",
  primaryReviewerId: "reviewer-0",
  maxParallelReviewers: 2,
  inlineMinAgreement: 1,
  reviewers,
  allocations: [
    {
      allocationId: "allocation-0",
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
      expectedAuthorizationEpoch: 1,
      limits: {
        requests: 8,
        concurrency: 2,
        requestBytes: 16384,
        outputBytes: 16384,
        tokens: 500,
      },
    },
  ],
};
const authorization = {
  producerReleaseId: "producer",
  schemaDigest: reviewActionV2PublishedSchemaDigest,
  runtimeSnapshotCanonicalJson: canonicalJson(snapshot),
  providerVoteLanes: reviewers.map((row) => ({
    providerKind: ReviewProviderKind.Ocr,
    providerVoteIdentityHash: row.providerVoteIdentityHash,
  })),
} satisfies RelatedTargetAuthorization &
  Pick<ReviewRunAuthorization, "runtimeSnapshotCanonicalJson">;
const release = {
  producerReleaseId: "producer",
  state: "registered",
  schemaDigest: reviewActionV2PublishedSchemaDigest,
  actionCommitSha: "d".repeat(40),
  runtimeCommitSha: "e".repeat(40),
  relatedTargetProfile: {
    ...relatedTargetContextExtensionV1,
    binarySha256: hash("a"),
  },
  agentProfilesJson: canonicalJson([agent]),
};

describe("related-target release proof", () => {
  it("requires both independently qualified descriptors for a mixed V2 release", () => {
    const codex = {
      ...agent,
      profileRef: "codex-approved",
      agentKind: "codex",
      binarySha256: hash("f"),
      contextGateway: true,
    };
    const mixed = {
      ...snapshot,
      reviewers: [reviewers[0]!, { ...reviewers[1]!, agentProfile: codex }],
    };
    const mixedAuth = {
      ...authorization,
      runtimeSnapshotCanonicalJson: canonicalJson(mixed),
      providerVoteLanes: [
        authorization.providerVoteLanes[0]!,
        {
          providerKind: ReviewProviderKind.Codex,
          providerVoteIdentityHash: hash("1"),
        },
      ],
    };
    const profile = {
      version: 2,
      agents: [
        {
          agentKind: "codex",
          profileRef: codex.profileRef,
          binarySha256: codex.binarySha256,
          packageVersion: codex.packageVersion,
          capabilityContract: "codex-related-target.v1",
          capabilityDigest: hash("1"),
          manifestVersion: 3,
          manifestExtensionId: relatedTargetCodexContextExtensionV1.extensionId,
          manifestCanonicalizerDigest:
            relatedTargetCodexContextExtensionV1.canonicalizerDigest,
        },
        {
          agentKind: "ocr",
          profileRef: agent.profileRef,
          binarySha256: agent.binarySha256,
          packageVersion: agent.packageVersion,
          capabilityContract: "ocr-related-target.v1",
          capabilityDigest: hash("2"),
          manifestVersion: 2,
          manifestExtensionId: relatedTargetContextExtensionV1.extensionId,
          manifestCanonicalizerDigest:
            relatedTargetContextExtensionV1.canonicalizerDigest,
        },
      ],
    };
    const mixedRelease = {
      ...release,
      relatedTargetProfile: profile,
      agentProfilesJson: canonicalJson([codex, agent]),
    };
    expect(
      isRelatedTargetReleaseAttested(mixedRelease, mixedAuth, hash("0")),
    ).toBe(false);
    expect(
      isRelatedTargetReleaseAttested(mixedRelease, mixedAuth, hash("0"), {
        ocrCapabilityDigest: hash("2"),
      }),
    ).toBe(false);
    const qualified = {
      ocrCapabilityDigest: hash("2"),
      codexCapabilityDigest: hash("1"),
    };
    expect(
      isRelatedTargetReleaseAttested(
        mixedRelease,
        mixedAuth,
        hash("0"),
        qualified,
      ),
    ).toBe(true);
    expect(
      isRelatedTargetReleaseAttested(
        mixedRelease,
        mixedAuth,
        hash("1"),
        qualified,
      ),
    ).toBe(true);
    expect(
      isRelatedTargetReleaseAttested(mixedRelease, mixedAuth, hash("1"), {
        ...qualified,
        codexCapabilityDigest: hash("3"),
      }),
    ).toBe(false);
  });
  it("accepts each authorized OCR vote, but not an unrelated vote", () => {
    expect(
      isRelatedTargetReleaseAttested(release, authorization, hash("0")),
    ).toBe(true);
    expect(
      isRelatedTargetReleaseAttested(release, authorization, hash("1")),
    ).toBe(true);
    expect(
      isRelatedTargetReleaseAttested(release, authorization, hash("2")),
    ).toBe(false);
  });
  it("denies an unauthorized sibling vote or a changed profile for the entire run", () => {
    expect(
      isRelatedTargetReleaseAttested(
        release,
        {
          ...authorization,
          providerVoteLanes: [authorization.providerVoteLanes[0]!],
        },
        hash("0"),
      ),
    ).toBe(false);
    expect(
      isRelatedTargetReleaseAttested(
        {
          ...release,
          agentProfilesJson: canonicalJson([
            { ...agent, binarySha256: hash("f") },
          ]),
        },
        authorization,
        hash("0"),
      ),
    ).toBe(false);
    expect(
      isRelatedTargetReleaseAttested(
        { ...release, state: "revoked" },
        authorization,
        hash("0"),
      ),
    ).toBe(false);
  });
});
