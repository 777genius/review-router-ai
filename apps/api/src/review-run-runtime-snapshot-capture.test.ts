import { createHash } from "node:crypto";
import {
  providerApiAuthModes,
  providerApiDescriptors,
  reviewerPlanDescriptorDigest,
  reviewerPlanV1DescriptorDigest,
  reviewModelDispatchContract,
  reviewModelDispatchDescriptorDigest,
  reviewModelDispatchCapacity128Contract,
  reviewModelDispatchCapacity128DescriptorDigest,
  reviewModelDispatchNativeRetryContract,
  reviewModelDispatchNativeRetryDescriptorDigest,
  reviewModelTransportForAuthMode,
  lifecycleVerificationDescriptorDigestV2,
  type ReviewModelDispatchProfileV2,
} from "@reviewrouter/shared";
import {
  canonicalReviewSkillsJson,
  createCapturedReviewSkills,
} from "@reviewrouter/shared/review-skills-contract";
import { lifecycleVerificationDescriptorDigest } from "@reviewrouter/shared";
import { contextToolsDescriptorDigest } from "@reviewrouter/features-review-context-tools";
import { describe, expect, it, vi } from "vitest";
import type {
  NativeGatewayRelayPolicyObservation,
  NativeGatewayRelayPolicySource,
} from "./native-gateway-relay-policy";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  canonicalJson,
  parseReviewConfigurationStrict,
} from "@reviewrouter/features-review-config";
import {
  buildReviewRunReviewerPlan,
  parseReviewAgentProfiles,
  parseReviewRunRuntimeSnapshot,
  ManageReviewRunAuthorizations,
  ReviewProviderKind,
  ReviewRunAuthorizationUseCaseStatus,
  ReviewTrustDomain,
  type VerifiedScmRunIdentity,
  type ReviewRunAuthorization,
} from "@reviewrouter/features-review-run-control";
import { createReviewRunControlTestKit } from "../../../packages/features/review-run-control/src/testing/review-run-control-test-kit";
import { provisionV2AuthorizationContext } from "../../../packages/features/review-run-control/src/tests/fixtures";
import { storedPolicyForConfiguration } from "../../../packages/features/review-config/src/tests/current-policy-fixture";
import {
  assertRelayProfilesApprovedForRuns,
  readServerApprovedReviewRunGatewayPolicy,
  readServerReviewAgentProfileRef,
  readServerReviewRunGatewayRequestCaps,
  ProductionReviewRunRuntimeSnapshot,
} from "./review-run-runtime-snapshot";

// Capture-level contract for the explicit agentProfileRef admission lane:
// (1) an invalid or transport-disabled explicit ref denies with
//     agent_profile_unavailable and NEVER falls back to the process-wide
//     REVIEW_ROUTER_AGENT_PROFILE ("codex-default" here);
// (2) an explicit OCR selection saved beside agenticContext=false denies with
//     agent_profile_uncompatible before any gateway binding work.

const workspaceId = "workspace1";
const repositoryConnectionId = "repository1";
const bindingId = "binding-0001";
const gatewayProfileRef = "mimo-responses-v1";

const identity: VerifiedScmRunIdentity = {
  workspaceId,
  repositoryConnectionId,
  scmRepositoryIdentityId: "identity1",
  pullRequestNumber: 1,
  sourceRunId: "run1",
  sourceRunAttempt: "1",
  headSha: "a".repeat(40),
  baseSha: "b".repeat(40),
  mergeBaseSha: "b".repeat(40),
  reviewRevisionHash: "d".repeat(64),
  workflowIdentityHash: "c".repeat(64),
  trustDomain: ReviewTrustDomain.TrustedManaged,
};

const codexDefaultProfile = {
  profileRef: "codex-default",
  agentKind: "codex" as const,
  binarySha256: "a".repeat(64),
  packageVersion: "1.0.0",
  modelTransports: ["account_gateway", "provider_api"],
  contextGateway: true as const,
  cancellation: true as const,
};

const directCodexProfile = {
  ...codexDefaultProfile,
  reviewSkillsVersion: 1 as const,
};

const providerApiOnlyProfile = {
  profileRef: "provider-api-only",
  agentKind: "codex" as const,
  binarySha256: "b".repeat(64),
  packageVersion: "1.0.0",
  modelTransports: ["provider_api"],
  contextGateway: true as const,
  cancellation: true as const,
};

const ocrProfile = {
  profileRef: "approved-ocr",
  agentKind: "ocr" as const,
  binarySha256: "c".repeat(64),
  packageVersion: "1.0.0",
  modelTransports: ["account_gateway"],
  contextGateway: false as const,
  cancellation: true as const,
};

const agentProfiles = parseReviewAgentProfiles([
  codexDefaultProfile,
  providerApiOnlyProfile,
  ocrProfile,
]);

function gatewayPolicyJson(options: {
  readonly agentProfileRef?: string;
  readonly agenticContext?: boolean;
}): string {
  return canonicalJson(
    parseReviewConfigurationStrict({
      schemaVersion: 3,
      providers: [
        {
          kind: "codex",
          authMode: "codex_account_gateway",
          model: "mimo-v2-pro",
          reasoningEffort: "high",
          agenticContext: options.agenticContext ?? true,
          fastMode: false,
          requiredHealthy: true,
          gatewayBindingId: bindingId,
          gatewayProfileRef,
          ...(options.agentProfileRef !== undefined
            ? { agentProfileRef: options.agentProfileRef }
            : {}),
        },
      ],
      execution: {
        providerLimit: 1,
        providerMaxParallel: 1,
        inlineMinAgreement: 1,
      },
      blockingPolicy: { failOnSeverity: "critical" },
      limits: { inlineMaxComments: 10, targetTokensPerBatch: 4000 },
      reviewLanguage: null,
      investigationRollout: {
        recordingEnabled: false,
        shadowEnabled: false,
        contextCriticEnabled: false,
        verifiedCleanEnabled: false,
        crossRevisionReplayEnabled: false,
        productionEffectsEnabled: false,
      },
    }),
  );
}

type PolicyRow = {
  readonly version: number;
  readonly schemaVersion: number;
  readonly policyJson: string | null;
};

function fakeRuntimeReader(input: {
  readonly workspace: PolicyRow | null;
  readonly repository?: PolicyRow | null;
  readonly profileRows?: readonly unknown[];
}) {
  return {
    $queryRaw: async () => {
      throw new Error("unexpected_runtime_snapshot_raw_query");
    },
    workspaceProviderProfile: {
      findMany: async () => input.profileRows ?? [],
    },
    reviewConfiguration: {
      findUnique: async (args: {
        where: { workspaceId_targetKey: { targetKey: string } };
      }) => {
        const row =
          args.where.workspaceId_targetKey.targetKey === "workspace:default"
            ? input.workspace
            : (input.repository ?? null);
        return row ? { versions: [row] } : null;
      },
    },
    workspaceAccountBinding: {
      findUnique: async () => ({
        id: bindingId,
        workspaceId,
        connectionId: "connection1",
        state: "active",
        revision: 1,
        policyRevision: 1,
        pendingFenceOperationId: null,
        pendingFencePolicySubject: null,
        pendingFencePolicyRevision: null,
        fenceAckOperationId: null,
        fenceAckPolicyRevision: null,
        workspace: { personalOwnerUserId: null, deletionState: "active" },
        connection: {
          id: "connection1",
          ownerWorkspaceId: workspaceId,
          ownerUserId: null,
          gatewayAccountRef: "account-1",
          gatewayOperationRef: null,
          profileRef: gatewayProfileRef,
          displayName: "test binding",
          state: "active",
          metadataRevision: 1,
          authorizationEpochMirror: null,
          pendingSourceOperationId: null,
          ownerWorkspace: null,
          ownerUser: null,
        },
      }),
    },
  } as unknown as Pick<
    PrismaClient,
    | "$queryRaw"
    | "reviewConfiguration"
    | "workspaceProviderProfile"
    | "workspaceAccountBinding"
  >;
}

function snapshotSource(
  outputBytes = 196608,
  agentProfileRef: string | null = "codex-default",
  requests = 2,
) {
  return new ProductionReviewRunRuntimeSnapshot(
    {} as PrismaClient,
    {
      profiles: [
        {
          profileRef: gatewayProfileRef,
          limits: {
            requests,
            concurrency: 1,
            requestBytes: 4096,
            outputBytes,
            tokens: 128,
          },
        },
      ],
    },
    undefined,
    false,
    agentProfileRef ?? undefined,
  );
}

function captureInput(options?: {
  readonly modelTransport?: "account_gateway";
}) {
  return {
    identity,
    deadline: new Date("2126-10-19T12:00:00.000Z"),
    modelTransport: options?.modelTransport ?? ("account_gateway" as const),
    producerRelease: {
      producerReleaseId: "release-1",
      actionCommitSha: "a".repeat(40),
      runtimeCommitSha: "b".repeat(40),
      agentProfiles,
    },
  };
}

/** The stored documents and profiles that materialize this configuration. */
function readerFor(
  policyJson: string,
  scope = { workspaceId, repositoryConnectionId },
) {
  const stored = storedPolicyForConfiguration(
    parseReviewConfigurationStrict(JSON.parse(policyJson)),
    {
      workspaceId: scope.workspaceId,
      repositoryId: scope.repositoryConnectionId,
    },
  );
  return fakeRuntimeReader({
    workspace: stored.workspaceHead,
    repository: stored.repositoryHead,
    profileRows: stored.profileRows,
  });
}

const unifiedDispatchProfile: ReviewModelDispatchProfileV2 = {
  extensionId: reviewModelDispatchContract.extensionId,
  descriptorDigest: reviewModelDispatchDescriptorDigest,
  policyVersion: reviewModelDispatchContract.policyVersion,
  transports: [
    "account_gateway",
    "runner_local_responses",
    "runner_local_anthropic",
    "hosted_pool",
  ],
  wireProtocols: ["openai-responses", "codex-responses", "anthropic-messages"],
  defaultAgentProfileRefs: {
    account_gateway: "ocr-unified",
    runner_local_responses: "ocr-unified",
    runner_local_anthropic: "ocr-unified",
    hosted_pool: "ocr-unified",
  },
  limits: {
    maxRequests: 32,
    maxConcurrentRequests: 1,
    maxRequestBytes: 16777216,
    maxResponseBytes: 8388608,
    maxOutputTokens: 32768,
  },
};

describe("multi-reviewer immutable capture", () => {
  function multiConfiguration(count = 2) {
    const original = parseReviewConfigurationStrict(
      JSON.parse(gatewayPolicyJson({})),
    );
    return parseReviewConfigurationStrict({
      ...original,
      providers: Array.from({ length: count }, (_, index) => ({
        ...original.providers[0],
        model: `mimo-model-${index}`,
        reasoningEffort: index % 2 ? "low" : "high",
        fastMode: index % 2 === 1,
      })),
      execution: {
        ...original.execution,
        providerLimit: count,
        providerMaxParallel: Math.min(2, count),
      },
    });
  }
  function multiInput() {
    const original = captureInput();
    return {
      ...original,
      providerVoteLanes: [
        {
          providerKind: ReviewProviderKind.Codex,
          providerVoteIdentityHash: "a".repeat(64),
        },
      ],
      producerRelease: {
        ...original.producerRelease,
        reviewerPlanProfile: {
          planVersion: 2 as const,
          descriptorDigest: reviewerPlanDescriptorDigest,
        },
      },
    };
  }
  it("binds V4 lifecycle V2 to the primary reviewer dispatch without a singular capability", async () => {
    const input = {
      ...multiInput(),
      providerVoteLanes: [
        {
          providerKind: ReviewProviderKind.Ocr,
          providerVoteIdentityHash: "b".repeat(64),
        },
      ],
    };
    const source = new ProductionReviewRunRuntimeSnapshot(
      {} as PrismaClient,
      {
        profiles: [
          {
            profileRef: gatewayProfileRef,
            limits: {
              requests: 9,
              concurrency: 1,
              requestBytes: 64000,
              outputBytes: 20000,
              tokens: 2048,
            },
          },
        ],
      },
      undefined,
      false,
      "codex-default",
      false,
      {
        profiles: [
          {
            profile: {
              profileId: gatewayProfileRef,
              protocol: "openai-responses",
              authKinds: ["oauth"],
              modelIds: ["mimo-v2-pro"],
            },
            outputTokens: 2048,
          },
        ],
        ingressBytes: 32000,
        requestTimeoutMs: 30000,
      },
    );
    const captured = await source.capture(
      {
        ...input,
        producerRelease: {
          ...input.producerRelease,
          relatedTargetProfile: {
            extensionId: "related-target-context.v1",
            canonicalizerDigest: "f".repeat(64),
            binarySha256: ocrProfile.binarySha256,
          },
          modelDispatchProfile: {
            ...unifiedDispatchProfile,
            defaultAgentProfileRefs: {
              ...unifiedDispatchProfile.defaultAgentProfileRefs,
              account_gateway: ocrProfile.profileRef,
            },
          },
          lifecycleVerificationProfile: {
            extensionId: "lifecycle-verification.v1",
            descriptorDigest: lifecycleVerificationDescriptorDigest,
          },
        },
      },
      readerFor(gatewayPolicyJson({ agentProfileRef: ocrProfile.profileRef })),
    );
    expect(captured).toMatchObject({
      snapshotVersion: 4,
      lifecycleVerificationCapability: {
        extensionId: "lifecycle-verification.v2",
      },
    });
    if (
      !captured ||
      "captureDenied" in captured ||
      captured.snapshotVersion !== 4
    )
      throw new Error("v4_required");
    expect(captured).not.toHaveProperty("modelDispatchCapability");
    const primary =
      captured.modelDispatchCapabilities![captured.primaryReviewerId]!;
    expect(captured.lifecycleVerificationCapability).toMatchObject({
      routeIdentityHash: primary.routeIdentityHash,
      providerIndex: primary.providerIndex,
      model: primary.model,
    });
    const { assertLifecycleVerificationWorkSlots } =
      await import("./review-lifecycle-verification");
    const { ReviewExecutionProviderKind, ReviewTaskKind } =
      await import("@reviewrouter/features-review-executions");
    const vote = captured.reviewers[0]!.providerVoteIdentityHash;
    expect(() =>
      assertLifecycleVerificationWorkSlots(
        {
          runtimeSnapshotCanonicalJson: canonicalJson(captured),
          providerVoteLanes: [
            {
              providerKind: ReviewProviderKind.Ocr,
              providerVoteIdentityHash: vote,
            },
          ],
        },
        [
          {
            workSlotId: "lifecycle",
            taskKind: ReviewTaskKind.LifecycleRevalidation,
            providerKind: ReviewExecutionProviderKind.Ocr,
            providerVoteIdentityHash: vote,
            attemptBudget: 1,
            required: false,
          },
        ],
      ),
    ).not.toThrow();
    const { createGitLabReviewRunGatewayRuntimeConfig } =
      await import("./review-run-gateway-checkout");
    const {
      relatedTargetContextExtensionV1,
      reviewActionV2PublishedSchemaDigest,
    } = await import("@reviewrouter/protocol-review-action-v2");
    const { lifecycleVerificationContract } =
      await import("@reviewrouter/shared");
    const {
      ReviewRunAuthorizationTokenResolutionStatus,
      reviewRunV4ModelDispatchCapabilitiesRuntimeEnvKey,
    } = await import("@reviewrouter/features-review-run-control");
    const authorization = {
      ...identity,
      authorizationId: "capture-checkout-auth",
      version: 1,
      maxExpiresAt: new Date(captured.deadline),
      runtimeSnapshotCanonicalJson: canonicalJson(captured),
    } as ReviewRunAuthorization;
    const checkout = createGitLabReviewRunGatewayRuntimeConfig({
      authorizations: {
        resolveReviewRunAuthorizationToken: async () => ({
          status: ReviewRunAuthorizationTokenResolutionStatus.Valid,
          authorization,
        }),
      },
      bindings: {
        read: async () => ({ status: "live", binding: null }),
        attach: async () => ({ status: "denied" }),
      },
      confirmAuthority: async () => true,
      resolveRepository: async () => ({
        projectId: "456",
        repositoryConnectionId,
        scmRepositoryIdentityId: identity.scmRepositoryIdentityId,
      }),
      readRelatedTargetRequirement: async () => true,
      readRelatedTargetCapability: async () => ({
        ...relatedTargetContextExtensionV1,
        schemaDigest: reviewActionV2PublishedSchemaDigest,
        producerReleaseId: captured.producer.producerReleaseId,
        binarySha256: ocrProfile.binarySha256,
      }),
      readSelectedModelSettings: async () => ({
        authorizationEpoch: 1,
        settings: {
          model: primary.model,
          reasoning: { allowed: ["high"], default: "high" },
        },
      }),
      maxInFlight: 4,
      timeoutMs: 30000,
    });
    const issued = await checkout.issue(
      "fixture-parent-token",
      new AbortController().signal,
    );
    expect(
      JSON.parse(
        issued.runtimeEnv[
          lifecycleVerificationContract.capabilityRuntimeEnvKey
        ]!,
      ),
    ).toEqual(captured.lifecycleVerificationCapability);
    expect(
      JSON.parse(
        issued.runtimeEnv[reviewRunV4ModelDispatchCapabilitiesRuntimeEnvKey]!,
      ),
    ).toEqual(captured.modelDispatchCapabilities);
    expect(parseReviewRunRuntimeSnapshot(canonicalJson(captured))).toEqual(
      captured,
    );
    expect(() =>
      parseReviewRunRuntimeSnapshot(
        canonicalJson({
          ...captured,
          lifecycleVerificationCapability: {
            ...captured.lifecycleVerificationCapability!,
            routeIdentityHash: "0".repeat(64),
          },
        }),
      ),
    ).toThrow();
    expect(() =>
      parseReviewRunRuntimeSnapshot(
        canonicalJson({ ...captured, modelDispatchCapability: primary }),
      ),
    ).toThrow();
  });

  it.each([false, true])(
    "binds multi-reviewer lifecycle to the exact primary lane (mixed=%s)",
    async (mixed) => {
      const base = multiConfiguration(2);
      const configuration = parseReviewConfigurationStrict({
        ...base,
        providers: base.providers.map((provider, index) => ({
          ...provider,
          agentProfileRef:
            mixed && index === 1
              ? codexDefaultProfile.profileRef
              : ocrProfile.profileRef,
        })),
      });
      const source = new ProductionReviewRunRuntimeSnapshot(
        {} as PrismaClient,
        {
          profiles: [
            {
              profileRef: gatewayProfileRef,
              limits: {
                requests: 9,
                concurrency: 2,
                requestBytes: 64000,
                outputBytes: 20000,
                tokens: 2048,
              },
            },
          ],
        },
        undefined,
        false,
        "codex-default",
        false,
        {
          profiles: [
            {
              profile: {
                profileId: gatewayProfileRef,
                protocol: "openai-responses",
                authKinds: ["oauth"],
                modelIds: ["mimo-model-0", "mimo-model-1"],
              },
              outputTokens: 2048,
            },
          ],
          ingressBytes: 32000,
          requestTimeoutMs: 30000,
        },
      );
      const input = multiInput();
      const captured = await source.capture(
        {
          ...input,
          providerVoteLanes: [
            {
              providerKind: ReviewProviderKind.Ocr,
              providerVoteIdentityHash: "b".repeat(64),
            },
            ...(mixed
              ? [
                  {
                    providerKind: ReviewProviderKind.Codex,
                    providerVoteIdentityHash: "a".repeat(64),
                  },
                ]
              : []),
          ],
          producerRelease: {
            ...input.producerRelease,
            relatedTargetProfile: {
              extensionId: "related-target-context.v1",
              canonicalizerDigest: "f".repeat(64),
              binarySha256: ocrProfile.binarySha256,
            },
            modelDispatchProfile: {
              ...unifiedDispatchProfile,
              defaultAgentProfileRefs: {
                ...unifiedDispatchProfile.defaultAgentProfileRefs,
                account_gateway: ocrProfile.profileRef,
              },
            },
            lifecycleVerificationProfile: {
              extensionId: "lifecycle-verification.v1",
              descriptorDigest: lifecycleVerificationDescriptorDigest,
            },
          },
        },
        readerFor(canonicalJson(configuration)),
      );
      expect(captured).toMatchObject({
        snapshotVersion: 4,
        reviewers: [
          { agentProfile: { agentKind: "ocr" } },
          { agentProfile: { agentKind: mixed ? "codex" : "ocr" } },
        ],
        lifecycleVerificationCapability: {
          extensionId: "lifecycle-verification.v2",
        },
      });
      if (
        !captured ||
        "captureDenied" in captured ||
        captured.snapshotVersion !== 4
      )
        throw new Error("v4_required");
      const primary =
        captured.modelDispatchCapabilities![captured.primaryReviewerId]!;
      const other =
        captured.modelDispatchCapabilities![captured.reviewers[1]!.reviewerId]!;
      expect(captured.lifecycleVerificationCapability).toMatchObject({
        routeIdentityHash: primary.routeIdentityHash,
      });
      expect(() =>
        parseReviewRunRuntimeSnapshot(
          canonicalJson({
            ...captured,
            lifecycleVerificationCapability: {
              ...captured.lifecycleVerificationCapability!,
              routeIdentityHash: other.routeIdentityHash,
            },
          }),
        ),
      ).toThrow();
      expect(parseReviewRunRuntimeSnapshot(canonicalJson(captured))).toEqual(
        captured,
      );
      // Public V3 remains single-provider; only internal V4 validation sees a multi-provider configuration.
      const {
        reviewers,
        allocations,
        primaryReviewerId,
        maxParallelReviewers,
        inlineMinAgreement,
        modelDispatchCapabilities,
        lifecycleVerificationCapability,
        ...common
      } = captured;
      const { allocationId, ...gateway } = allocations[0]!;
      void primaryReviewerId;
      void maxParallelReviewers;
      void inlineMinAgreement;
      void modelDispatchCapabilities;
      void lifecycleVerificationCapability;
      void allocationId;
      expect(() =>
        parseReviewRunRuntimeSnapshot(
          canonicalJson({
            ...common,
            snapshotVersion: 3,
            agent: reviewers[0]!.agentProfile,
            agentProfileDigest: reviewers[0]!.agentProfileDigest,
            gateway: { ...gateway, providerIndex: 0 },
            modelDispatchCapability: primary,
          }),
        ),
      ).toThrow();
    },
  );

  it("captures one reviewer as V4 only for a related-target release", async () => {
    const base = multiInput();
    const input = {
      ...base,
      providerVoteLanes: [
        {
          providerKind: ReviewProviderKind.Ocr,
          providerVoteIdentityHash: "b".repeat(64),
        },
      ],
    };
    const reader = readerFor(
      gatewayPolicyJson({ agentProfileRef: ocrProfile.profileRef }),
    );
    const legacy = await snapshotSource().capture(input, reader);
    expect(legacy).toMatchObject({ snapshotVersion: 3 });
    const relatedTargetProfile = {
      extensionId: "related-target-context.v1" as const,
      canonicalizerDigest: "f".repeat(64),
      binarySha256: ocrProfile.binarySha256,
    };
    const modelDispatchProfile = {
      ...unifiedDispatchProfile,
      defaultAgentProfileRefs: {
        ...unifiedDispatchProfile.defaultAgentProfileRefs,
        account_gateway: ocrProfile.profileRef,
      },
    };
    const source = snapshotSource();
    const captured = await source.capture(
      {
        ...input,
        producerRelease: {
          ...input.producerRelease,
          relatedTargetProfile,
          modelDispatchProfile,
        },
      },
      reader,
    );
    expect(captured).toMatchObject({
      snapshotVersion: 4,
      reviewers: [{ providerIndex: 0, agentProfile: { agentKind: "ocr" } }],
      maxParallelReviewers: 1,
    });
    if (
      !captured ||
      "captureDenied" in captured ||
      captured.snapshotVersion !== 4
    )
      throw new Error("r01_v4_capture_required");
    const [reviewer] = captured.reviewers;
    expect(
      captured.modelDispatchCapabilities?.[reviewer!.reviewerId],
    ).toMatchObject({
      providerIndex: 0,
      model: reviewer!.requestedModel,
      transport: "account_gateway",
    });
    const release = {
      ...input.producerRelease,
      state: "registered",
      agentProfilesJson: canonicalJson(agentProfiles),
      relatedTargetProfile,
      modelDispatchProfile,
    };
    const liveReader = {
      ...reader,
      producerRelease: { findUnique: async () => release },
    } as unknown as NonNullable<Parameters<typeof source.isLive>[1]>;
    expect(
      await source.isLive(
        { snapshot: captured, identity, now: new Date() },
        liveReader,
      ),
    ).toBe(true);
    const tampered = structuredClone(captured);
    const cap = tampered.modelDispatchCapabilities![reviewer!.reviewerId]!;
    const changed = {
      ...tampered,
      modelDispatchCapabilities: {
        ...tampered.modelDispatchCapabilities,
        [reviewer!.reviewerId]: { ...cap, routeIdentityHash: "0".repeat(64) },
      },
    };
    expect(
      await source.isLive(
        { snapshot: changed, identity, now: new Date() },
        liveReader,
      ),
    ).toBe(false);
  });
  it("captures a distinct attested dispatch route for every R01 reviewer", async () => {
    const input = multiInput();
    const result = await snapshotSource().capture(
      {
        ...input,
        providerVoteLanes: [
          {
            providerKind: ReviewProviderKind.Ocr,
            providerVoteIdentityHash: "b".repeat(64),
          },
        ],
        producerRelease: {
          ...input.producerRelease,
          agentProfiles: parseReviewAgentProfiles([
            codexDefaultProfile,
            providerApiOnlyProfile,
            { ...ocrProfile, reviewSkillsVersion: 1 },
          ]),
          relatedTargetProfile: {
            extensionId: "related-target-context.v1",
            canonicalizerDigest: "f".repeat(64),
            binarySha256: ocrProfile.binarySha256,
          },
          modelDispatchProfile: {
            ...unifiedDispatchProfile,
            defaultAgentProfileRefs: {
              ...unifiedDispatchProfile.defaultAgentProfileRefs,
              account_gateway: ocrProfile.profileRef,
            },
          },
        },
      },
      readerFor(canonicalJson(multiConfiguration())),
    );
    if (!result || "captureDenied" in result || result.snapshotVersion !== 4)
      throw new Error("r01_v4_capture_required");
    const map = result.modelDispatchCapabilities;
    expect(map && Object.keys(map).sort()).toEqual(
      result.reviewers.map((row) => row.reviewerId).sort(),
    );
    expect(
      new Set(Object.values(map!).map((cap) => cap.routeIdentityHash)).size,
    ).toBe(2);
    for (const reviewer of result.reviewers)
      expect(map![reviewer.reviewerId]).toMatchObject({
        providerIndex: reviewer.providerIndex,
        model: reviewer.requestedModel,
        transport: "account_gateway",
      });
  });
  it("captures two exact models/settings under one shared finite allocation", async () => {
    const config = multiConfiguration();
    const result = await snapshotSource().capture(
      multiInput(),
      readerFor(canonicalJson(config)),
    );
    if (!result || "captureDenied" in result || result.snapshotVersion !== 4)
      throw new Error("v4_capture_required");
    expect(result.reviewers.map((row) => row.requestedModel)).toEqual([
      "mimo-model-0",
      "mimo-model-1",
    ]);
    expect(result.reviewers.map((row) => row.reasoningEffort)).toEqual([
      "high",
      "low",
    ]);
    expect(result.reviewers.map((row) => row.fastMode)).toEqual([false, true]);
    expect(new Set(result.reviewers.map((row) => row.reviewerId)).size).toBe(2);
    expect(
      new Set(result.reviewers.map((row) => row.providerVoteIdentityHash)).size,
    ).toBe(2);
    expect(result.allocations).toHaveLength(1);
    expect(result.allocations[0]!.limits.requests).toBe(2);
    expect(result.reviewers.every((row) => row.required)).toBe(true);

    const qualified = multiInput();
    const selectedRows = parseReviewConfigurationStrict({
      ...config,
      providers: [
        {
          ...config.providers[0],
          agentProfileRef: "codex-default",
          agenticContext: false,
        },
        config.providers[1],
      ],
    });
    const selected = await snapshotSource().capture(
      {
        ...qualified,
        providerVoteLanes: [
          ...qualified.providerVoteLanes,
          {
            providerKind: ReviewProviderKind.Ocr,
            providerVoteIdentityHash: "b".repeat(64),
          },
        ],
        producerRelease: {
          ...qualified.producerRelease,
          modelDispatchProfile: {
            ...unifiedDispatchProfile,
            descriptorDigest: reviewModelDispatchNativeRetryDescriptorDigest,
            policyVersion: reviewModelDispatchNativeRetryContract.policyVersion,
            limits: { ...unifiedDispatchProfile.limits, maxRequests: 128 },
          },
          agentProfiles: parseReviewAgentProfiles([
            codexDefaultProfile,
            ocrProfile,
            {
              ...ocrProfile,
              profileRef: "ocr-unified",
              reviewSkillsVersion: 1,
            },
          ]),
        },
      },
      readerFor(canonicalJson(selectedRows)),
    );
    expect(selected).toMatchObject({
      snapshotVersion: 4,
      reviewers: [
        {
          providerIndex: 0,
          agenticContext: false,
          agentProfile: { agentKind: "codex", profileRef: "codex-default" },
          requestedModel: "mimo-model-0",
        },
        {
          providerIndex: 1,
          agenticContext: true,
          agentProfile: { agentKind: "ocr", profileRef: "ocr-unified" },
          requestedModel: "mimo-model-1",
          reasoningEffort: "low",
          fastMode: true,
        },
      ],
      allocations: [{ limits: { requests: 2 } }],
    });
    expect(selected).not.toHaveProperty("modelDispatchCapability");
    expect(
      await snapshotSource().capture(
        { ...multiInput(), producerRelease: captureInput().producerRelease },
        readerFor(canonicalJson(config)),
      ),
    ).toBeNull();
  });
  // Production regression: reviewer 2 used a connected NVIDIA profile missing
  // from the server-approved policy. Capture returned null, admission reported
  // admission_facts_changed and the route replaced it with an opaque 500.
  it("denies a reviewer whose Gateway profile the server policy does not approve", async () => {
    const config = multiConfiguration();
    const unapproved = parseReviewConfigurationStrict({
      ...config,
      providers: [
        config.providers[0],
        {
          ...config.providers[1],
          gatewayProfileRef: "nvidia-build-chat-apikey-v1",
        },
      ],
    });
    await expect(
      snapshotSource().capture(
        multiInput(),
        readerFor(canonicalJson(unapproved)),
      ),
    ).resolves.toEqual({ captureDenied: "gateway_profile_unapproved" });
    const single = parseReviewConfigurationStrict({
      ...JSON.parse(gatewayPolicyJson({})),
      providers: [
        {
          ...JSON.parse(gatewayPolicyJson({})).providers[0],
          gatewayProfileRef: "nvidia-build-chat-apikey-v1",
        },
      ],
    });
    await expect(
      snapshotSource().capture(
        captureInput(),
        readerFor(canonicalJson(single)),
      ),
    ).resolves.toEqual({ captureDenied: "gateway_profile_unapproved" });
  });
  // An approved profile that is not the one of the saved connection used to
  // return null, which the authorize route turned into an opaque 500.
  it("denies a reviewer whose saved profile is not its connection's profile", async () => {
    const limits = {
      requests: 2,
      concurrency: 1,
      requestBytes: 4096,
      outputBytes: 196608,
      tokens: 128,
    };
    const source = new ProductionReviewRunRuntimeSnapshot(
      {} as PrismaClient,
      {
        profiles: [
          { profileRef: gatewayProfileRef, limits },
          { profileRef: "nvidia-build-chat-apikey-v1", limits },
        ],
      },
      undefined,
      false,
      "codex-default",
    );
    const saved = JSON.parse(gatewayPolicyJson({}));
    const mismatched = parseReviewConfigurationStrict({
      ...saved,
      providers: [
        {
          ...saved.providers[0],
          gatewayProfileRef: "nvidia-build-chat-apikey-v1",
        },
      ],
    });
    await expect(
      source.capture(captureInput(), readerFor(canonicalJson(mismatched))),
    ).resolves.toEqual({ captureDenied: "gateway_profile_unapproved" });
  });
  it("refuses at startup a relay profile the run policy does not approve", () => {
    const limits = {
      requests: 2,
      concurrency: 1,
      requestBytes: 4096,
      outputBytes: 196608,
      tokens: 128,
    };
    const runPolicy = {
      profiles: [{ profileRef: gatewayProfileRef, limits }],
    };
    expect(() =>
      assertRelayProfilesApprovedForRuns(
        [gatewayProfileRef, "nvidia-build-chat-apikey-v1", "glm-coding-v1"],
        runPolicy,
      ),
    ).toThrow(
      "review_run_gateway_relay_profile_unapproved:glm-coding-v1,nvidia-build-chat-apikey-v1",
    );
    expect(() =>
      assertRelayProfilesApprovedForRuns([gatewayProfileRef], runPolicy),
    ).not.toThrow();
    // Without a run policy no Gateway run is authorized at all; the relay may
    // still serve dashboard probes, so this is not a startup error.
    expect(() =>
      assertRelayProfilesApprovedForRuns([gatewayProfileRef], undefined),
    ).not.toThrow();
  });
  it("captures an ordered fallback only for a producer that runs reviewer plan v2", async () => {
    const parallel = multiConfiguration();
    const fallback = parseReviewConfigurationStrict({
      ...parallel,
      providerMode: "fallback",
      execution: { ...parallel.execution, providerMaxParallel: 1 },
    });
    const captured = await snapshotSource().capture(
      multiInput(),
      readerFor(canonicalJson(fallback)),
    );
    if (
      !captured ||
      "captureDenied" in captured ||
      captured.snapshotVersion !== 4
    )
      throw new Error("v4_capture_required");
    expect(captured.providerMode).toBe("fallback");
    expect(captured.maxParallelReviewers).toBe(1);
    expect(buildReviewRunReviewerPlan(captured)).toMatchObject({
      planVersion: 2,
      providerMode: "fallback",
    });
    // A parallel roster keeps its exact version 1 plan.
    const parallelCapture = await snapshotSource().capture(
      multiInput(),
      readerFor(canonicalJson(parallel)),
    );
    expect(parallelCapture).not.toHaveProperty("providerMode");
    // A version 1 producer, or one without any plan profile, is refused.
    for (const reviewerPlanProfile of [
      {
        planVersion: 1 as const,
        descriptorDigest: reviewerPlanV1DescriptorDigest,
      },
      undefined,
    ]) {
      const input = multiInput();
      const { reviewerPlanProfile: _profile, ...release } =
        input.producerRelease;
      void _profile;
      expect(
        await snapshotSource().capture(
          {
            ...input,
            producerRelease: {
              ...release,
              ...(reviewerPlanProfile ? { reviewerPlanProfile } : {}),
            },
          },
          readerFor(canonicalJson(fallback)),
        ),
      ).toEqual({ captureDenied: "reviewer_fallback_unsupported" });
    }
  });
  it("accepts sixteen while rejecting a Default and explicit equivalent engine identity", async () => {
    const maximum = await snapshotSource().capture(
      multiInput(),
      readerFor(canonicalJson(multiConfiguration(16))),
    );
    expect(
      maximum &&
        !("captureDenied" in maximum) &&
        maximum.snapshotVersion === 4 &&
        maximum.reviewers.length,
    ).toBe(16);
    const original = parseReviewConfigurationStrict(
      JSON.parse(gatewayPolicyJson({})),
    );
    const duplicate = {
      ...original,
      providers: [
        original.providers[0],
        { ...original.providers[0], agentProfileRef: "codex-default" },
      ],
      execution: {
        ...original.execution,
        providerLimit: 2,
        providerMaxParallel: 2,
      },
    };
    expect(
      await snapshotSource().capture(
        multiInput(),
        readerFor(canonicalJson(duplicate)),
      ),
    ).toBeNull();
  });
  it("captures shared tools for an eligible OCR beside Codex while preserving singleton incompatibility", async () => {
    const config = multiConfiguration();
    const withTools = parseReviewConfigurationStrict({
      ...config,
      providers: [
        { ...config.providers[0], agentProfileRef: "approved-ocr" },
        config.providers[1],
      ],
      contextTools: {
        version: 1,
        builtinTools: ["github.issue.read"],
        mcp: [],
      },
    });
    const original = multiInput();
    const input = {
      ...original,
      identity: { ...original.identity, contextToolGithubSecrets: {} },
      providerVoteLanes: [
        ...original.providerVoteLanes,
        {
          providerKind: ReviewProviderKind.Ocr,
          providerVoteIdentityHash: "b".repeat(64),
        },
      ],
      producerRelease: {
        ...original.producerRelease,
        contextToolsProfile: {
          extensionId: "context-tools.v1" as const,
          descriptorDigest: contextToolsDescriptorDigest,
        },
      },
    };
    const result = await snapshotSource().capture(
      input,
      readerFor(canonicalJson(withTools)),
    );
    expect(result).toMatchObject({
      snapshotVersion: 4,
      contextToolsPlanCanonicalJson: expect.any(String),
      reviewers: [
        { agentProfile: { agentKind: "ocr" } },
        { agentProfile: { agentKind: "codex" } },
      ],
    });
    const onlyCodex = {
      ...withTools,
      providers: [{ ...config.providers[0] }],
      execution: {
        providerLimit: 1,
        providerMaxParallel: 1,
        inlineMinAgreement: 1,
      },
    };
    expect(
      await snapshotSource().capture(
        input,
        readerFor(canonicalJson(onlyCodex)),
      ),
    ).toEqual({ captureDenied: "agent_profile_incompatible" });
  });
});

describe("one prepared route for discovery and verification", () => {
  const profile = unifiedDispatchProfile;
  const profiles = parseReviewAgentProfiles([
    directCodexProfile,
    ocrProfile,
    {
      ...ocrProfile,
      profileRef: "ocr-unified",
      modelTransports: ["account_gateway", "provider_api"],
      reviewSkillsVersion: 1,
    },
    {
      ...ocrProfile,
      profileRef: "retained-ocr-skills",
      reviewSkillsVersion: 1,
    },
  ]);
  it.each(
    [16, 640].flatMap((requests) =>
      [false, true].map((nativeRetry) => ({ requests, nativeRetry })),
    ),
  )(
    "freezes capacity128/nativeRetry=$nativeRetry and clamps actual Gateway requests=$requests",
    async ({ requests, nativeRetry }) => {
      const configuration = gatewayPolicyJson({
        agentProfileRef: "ocr-unified",
      });
      const input = {
        ...captureInput(),
        producerRelease: {
          ...captureInput().producerRelease,
          agentProfiles: profiles,
          modelDispatchProfile: {
            ...profile,
            descriptorDigest: nativeRetry
              ? reviewModelDispatchNativeRetryDescriptorDigest
              : reviewModelDispatchCapacity128DescriptorDigest,
            policyVersion: nativeRetry
              ? reviewModelDispatchNativeRetryContract.policyVersion
              : reviewModelDispatchCapacity128Contract.policyVersion,
            limits: { ...profile.limits, maxRequests: 128 },
          },
        },
      };
      const source = snapshotSource(196608, "codex-default", requests);
      const captured = await source.capture(input, readerFor(configuration));
      expect(captured).toMatchObject({
        gateway: { limits: { requests } },
        modelDispatchCapability: {
          capacityPolicy: "model-dispatch-policy.capacity128.v1",
          maxRequests: Math.min(128, requests),
          maxConcurrentRequests: 1,
          maxRequestBytes: 4096,
          maxResponseBytes: 196608,
          maxOutputTokens: 128,
        },
      });
      if (nativeRetry)
        expect(captured).toMatchObject({
          modelDispatchCapability: { retryPolicy: "native-rejection-once.v1" },
        });
      else
        expect(captured).not.toHaveProperty(
          "modelDispatchCapability.retryPolicy",
        );
      if (
        !captured ||
        "captureDenied" in captured ||
        captured.snapshotVersion !== 3
      )
        throw new Error("capture_missing");
      expect(parseReviewRunRuntimeSnapshot(canonicalJson(captured))).toEqual(
        captured,
      );
      const legacy = await source.capture(
        {
          ...input,
          producerRelease: {
            ...input.producerRelease,
            modelDispatchProfile: profile,
          },
        },
        readerFor(configuration),
      );
      if (!legacy || "captureDenied" in legacy || legacy.snapshotVersion !== 3)
        throw new Error("legacy_capture_missing");
      expect(legacy.modelDispatchCapability?.maxRequests).toBe(
        Math.min(32, requests),
      );
      expect(legacy.modelDispatchCapability).not.toHaveProperty(
        "capacityPolicy",
      );
      expect(captured.modelDispatchCapability?.routeIdentityHash).not.toBe(
        legacy.modelDispatchCapability?.routeIdentityHash,
      );
      const cap = legacy.modelDispatchCapability!;
      // Independent pre-evolution route preimage: a new capacity must never alter it.
      expect(cap.routeIdentityHash).toBe(
        createHash("sha256")
          .update(
            canonicalJson({
              version: 2,
              producer: legacy.producer,
              effectivePolicyDigest: legacy.effectivePolicyDigest,
              agentProfileDigest: legacy.agentProfileDigest,
              transport: cap.transport,
              wireProtocol: cap.wireProtocol,
              outputTokenLimit: cap.outputTokenLimit,
              providerIndex: cap.providerIndex,
              model: cap.model,
              gateway: legacy.gateway,
            }),
          )
          .digest("hex"),
      );
      expect(() =>
        parseReviewRunRuntimeSnapshot(
          canonicalJson({
            ...captured,
            modelDispatchCapability: {
              ...captured.modelDispatchCapability,
              maxRequests: 129,
            },
          }),
        ),
      ).toThrow();
      if (requests === 16)
        expect(() =>
          parseReviewRunRuntimeSnapshot(
            canonicalJson({
              ...captured,
              modelDispatchCapability: {
                ...captured.modelDispatchCapability,
                maxRequests: 17,
              },
            }),
          ),
        ).toThrow();
    },
  );

  const providerRows = [
    ...providerApiAuthModes.map((mode) => ({
      mode,
      provider: {
        kind: providerApiDescriptors[mode].providerKind,
        authMode: providerApiDescriptors[mode].authMode,
        model: providerApiDescriptors[mode].defaultModel,
        ...(mode === "kimi-code-api" ? {} : { reasoningEffort: "high" }),
        agenticContext: true,
        fastMode: false,
        requiredHealthy: true,
      },
    })),
    ...["codex_subscription_oauth_rotating"].map((authMode) => ({
      mode: undefined,
      provider: {
        kind: "codex",
        authMode,
        model: "gpt-5.4",
        reasoningEffort: "high",
        agenticContext: true,
        fastMode: false,
        requiredHealthy: true,
      },
    })),
    {
      mode: undefined,
      provider: {
        kind: "claude",
        authMode: "claude_code_oauth",
        model: "claude-sonnet-4-6",
        reasoningEffort: "high",
        agenticContext: true,
        fastMode: false,
        requiredHealthy: true,
      },
    },
  ];
  describe.each([1, 2] as const)("Gateway dynamic verifier v%i", (version) => {
    async function captureDynamic(
      options: {
        qualifiedProfileId?: string;
        protocol?: string;
        authKinds?: readonly string[];
        outputTokens?: number;
        qualificationCount?: number;
      } = {},
    ) {
      const dynamicProfileRef = "openrouter-openai-responses-apikey-v1";
      const configuration = parseReviewConfigurationStrict(
        JSON.parse(gatewayPolicyJson({ agentProfileRef: "ocr-unified" })),
      );
      const provider = configuration.providers[0]!;
      if (provider.authMode !== "codex_account_gateway")
        throw new Error("gateway_fixture_required");
      provider.gatewayProfileRef = dynamicProfileRef;
      provider.model = "openai/gpt-4.1";
      provider.reasoningEffort = undefined;
      const baseReader = readerFor(canonicalJson(configuration));
      const reader = {
        ...baseReader,
        workspaceAccountBinding: {
          async findUnique() {
            const binding = await baseReader.workspaceAccountBinding.findUnique(
              {
                where: { id: bindingId },
              },
            );
            if (!binding) throw new Error("gateway_binding_fixture_required");
            return {
              ...binding,
              connection: {
                ...(binding as unknown as { connection: object }).connection,
                profileRef: dynamicProfileRef,
              },
            };
          },
        },
      } as unknown as typeof baseReader;
      const source = new ProductionReviewRunRuntimeSnapshot(
        {} as PrismaClient,
        {
          profiles: [
            {
              profileRef: dynamicProfileRef,
              limits: {
                requests: 9,
                concurrency: 1,
                requestBytes: 64000,
                outputBytes: 20000,
                tokens: Math.min(2048, options.outputTokens ?? 2048),
              },
            },
          ],
        },
        undefined,
        false,
        "codex-default",
        false,
        {
          profiles: Array.from(
            { length: options.qualificationCount ?? 1 },
            () => ({
              profile: {
                profileId: options.qualifiedProfileId ?? dynamicProfileRef,
                protocol: options.protocol ?? "openai-responses",
                authKinds: options.authKinds ?? ["api_key"],
                modelIds: ["openai/gpt-5.4-nano"],
              },
              outputTokens: options.outputTokens ?? 2048,
            }),
          ),
          ingressBytes: 32000,
          requestTimeoutMs: 30000,
        },
      );
      return source.capture(
        {
          ...captureInput(),
          producerRelease: {
            ...captureInput().producerRelease,
            agentProfiles: profiles,
            lifecycleVerificationProfile: {
              extensionId: "lifecycle-verification.v1",
              descriptorDigest: lifecycleVerificationDescriptorDigest,
            },
            ...(version === 2 ? { modelDispatchProfile: profile } : {}),
          },
        },
        reader,
      );
    }

    it("captures the saved model beyond the enrollment anchor with the same bounded route", async () => {
      const captured = await captureDynamic();
      expect(captured).toMatchObject({
        gateway: {
          profileRef: "openrouter-openai-responses-apikey-v1",
          bindingId,
          limits: { requests: 9 },
        },
        lifecycleVerificationCapability: {
          extensionId: `lifecycle-verification.v${version}`,
          providerIndex: 0,
          providerKind: "ocr",
          model: "openai/gpt-4.1",
          maxOutputTokens: 2048,
          maxPromptBytes: 32000,
          maxResponseBytes: 20000,
          deadlineMs: 30000,
          attemptBudget: 1,
        },
      });
      expect(captured).not.toHaveProperty(
        "lifecycleVerificationUnavailableReason",
      );
      if (!captured || "captureDenied" in captured)
        throw new Error("capture_missing");
      if (version === 2)
        expect(captured.lifecycleVerificationCapability).toMatchObject({
          modelTransport: captured.modelDispatchCapability!.transport,
          routeIdentityHash:
            captured.modelDispatchCapability!.routeIdentityHash,
        });
    });

    it.each([
      ["wrong protocol", { protocol: "chat-completions" }],
      ["wrong authentication kind", { authKinds: ["oauth"] }],
      ["missing authentication declaration", { authKinds: [] }],
      ["insufficient output bound", { outputTokens: 1023 }],
    ] as const)(
      "keeps discovery but no verifier for %s",
      async (_name, options) => {
        const captured = await captureDynamic(options);
        expect(captured).not.toHaveProperty("captureDenied");
        expect(captured).toHaveProperty(
          "lifecycleVerificationUnavailableReason",
          "verification_unavailable",
        );
        expect(captured).not.toHaveProperty("lifecycleVerificationCapability");
      },
    );

    it.each([
      { qualifiedProfileId: "foreign-profile" },
      { qualificationCount: 0 },
      { qualificationCount: 2 },
    ])(
      "rejects a missing or ambiguous relay qualification",
      async (options) => {
        expect(await captureDynamic(options)).toEqual({
          captureDenied: "gateway_profile_unapproved",
        });
      },
    );
  });

  it.each([
    ...providerRows.map((row) => ({ ...row, nativeRetry: false })),
    { ...providerRows[0]!, nativeRetry: true },
  ])(
    "captures OCR and the same verifier route for $provider.authMode with nativeRetry=$nativeRetry",
    async ({ mode, provider, nativeRetry }) => {
      const configuration = parseReviewConfigurationStrict({
        ...JSON.parse(gatewayPolicyJson({})),
        providers: [provider],
      });
      const captured = await snapshotSource().capture(
        {
          ...captureInput(),
          modelTransport: "provider_api",
          ...(mode ? { providerApiAuthMode: mode } : {}),
          ...(provider.authMode === "claude_code_oauth"
            ? { subscriptionAuthMode: "claude-oauth" as const }
            : {}),
          producerRelease: {
            ...captureInput().producerRelease,
            agentProfiles: profiles,
            modelDispatchProfile: nativeRetry
              ? {
                  ...profile,
                  descriptorDigest:
                    reviewModelDispatchNativeRetryDescriptorDigest,
                  policyVersion:
                    reviewModelDispatchNativeRetryContract.policyVersion,
                  limits: { ...profile.limits, maxRequests: 128 },
                }
              : profile,
          },
        },
        readerFor(canonicalJson(configuration)),
      );
      expect(captured).toMatchObject({
        agent: { agentKind: "ocr", profileRef: "ocr-unified" },
        gateway: null,
        modelDispatchCapability: {
          transport: reviewModelTransportForAuthMode(provider.authMode),
          wireProtocol:
            provider.authMode === "codex_subscription_oauth_rotating"
              ? "codex-responses"
              : provider.authMode === "claude_code_oauth"
                ? "anthropic-messages"
                : "openai-responses",
          outputTokenLimit:
            provider.authMode === "codex_subscription_oauth_rotating"
              ? "terminal_acceptance"
              : "upstream_request",
          model: provider.model,
          maxRequests: nativeRetry ? 128 : 32,
        },
        lifecycleVerificationCapability: {
          extensionId: "lifecycle-verification.v2",
          descriptorDigest: lifecycleVerificationDescriptorDigestV2,
          providerKind: "ocr",
          model: provider.model,
          attemptBudget: 1,
        },
      });
      if (!captured || "captureDenied" in captured)
        throw new Error("capture_missing");
      if (nativeRetry) {
        expect(captured).toMatchObject({
          modelDispatchCapability: {
            capacityPolicy:
              reviewModelDispatchCapacity128Contract.capacityPolicy,
          },
        });
        expect(captured).not.toHaveProperty(
          "modelDispatchCapability.retryPolicy",
        );
        expect(parseReviewRunRuntimeSnapshot(canonicalJson(captured))).toEqual(
          captured,
        );
      }
      expect(captured.lifecycleVerificationCapability).toMatchObject({
        routeIdentityHash: captured.modelDispatchCapability!.routeIdentityHash,
      });
      expect(captured.configurationCanonicalJson).toBe(
        canonicalJson(configuration),
      );
    },
  );

  it.each(
    providerRows.filter(({ provider }) =>
      [
        "openrouter_api_key",
        "codex_subscription_oauth_rotating",
        "claude_code_oauth",
      ].includes(provider.authMode),
    ),
  )(
    "preserves exact millisecond deadlines through admission recapture for $provider.authMode",
    async ({ mode, provider }) => {
      const kit = createReviewRunControlTestKit({
        now: new Date("2026-10-29T12:00:00.123Z"),
      });
      const fixture = await provisionV2AuthorizationContext(kit);
      const configuration = parseReviewConfigurationStrict({
        ...JSON.parse(gatewayPolicyJson({})),
        providers: [provider],
      });
      const reader = readerFor(
        canonicalJson(configuration),
        fixture.verifiedIdentity,
      );
      const source = snapshotSource();
      const approvedProducer = {
        ...captureInput().producerRelease,
        agentProfiles: profiles,
        modelDispatchProfile: profile,
      };
      let captureCount = 0;
      const useCase = new ManageReviewRunAuthorizations({
        skillsSnapshots: {
          capture: async ({ identity }) => ({
            canonicalJson: canonicalReviewSkillsJson(
              createCapturedReviewSkills({
                baseSha: identity.baseSha,
                webSkills: [],
                gitSources: [],
              }),
            ),
          }),
        },
        runtimeSnapshots: {
          capture: (input) => {
            captureCount += 1;
            return source.capture(
              { ...input, producerRelease: approvedProducer },
              reader,
            );
          },
          isLive: (input) => source.isLive(input, reader),
        },
        clock: kit.clock,
        identifiers: kit.identifiers,
        digest: kit.digest,
        identities: kit.store,
        authorities: kit.store,
        releases: kit.store,
        limits: kit.store,
        slos: kit.store,
        safetyDecisions: kit.control.safetyResolver,
        authorizationQueries: kit.store,
        authorizationCommands: kit.store,
        tokens: kit.tokens,
      });
      const input: Parameters<
        ManageReviewRunAuthorizations["authorizeReviewRun"]
      >[0] = {
        ...fixture.authorizeInput,
        modelTransport: "provider_api",
        ...(mode ? { providerApiAuthMode: mode } : {}),
        ...(provider.authMode === "claude_code_oauth"
          ? { subscriptionAuthMode: "claude-oauth" as const }
          : {}),
        providerVoteLanes: [
          {
            providerKind: ReviewProviderKind.Ocr,
            providerVoteIdentityHash: "e".repeat(64),
          },
        ],
      };
      const result = await useCase.authorizeReviewRun(input);
      expect(result.status).toBe(
        ReviewRunAuthorizationUseCaseStatus.Authorized,
      );
      if (!("authorization" in result))
        throw new Error("authorization_missing");
      const authorization = result.authorization;
      const captured = parseReviewRunRuntimeSnapshot(
        authorization.runtimeSnapshotCanonicalJson,
      );
      expect(authorization.maxExpiresAt.getUTCMilliseconds()).toBe(123);
      expect(captured).toMatchObject({
        deadline: authorization.maxExpiresAt.toISOString(),
        modelDispatchCapability: {
          deadline: authorization.maxExpiresAt.toISOString(),
        },
      });
      const transaction = {
        ...reader,
        $queryRaw: async () => [{ id: authorization.workspaceId }],
        producerRelease: {
          findUnique: async () => ({
            ...approvedProducer,
            agentProfilesJson: JSON.stringify(profiles),
          }),
        },
      } as unknown as Prisma.TransactionClient;
      await expect(
        source.matchesAdmission(transaction, authorization),
      ).resolves.toBe(true);
      const restored = await useCase.authorizeReviewRun(input);
      expect(restored.status).toBe(
        ReviewRunAuthorizationUseCaseStatus.Restored,
      );
      if (!("authorization" in restored))
        throw new Error("authorization_missing");
      expect(restored.authorization.authorizationId).toBe(
        authorization.authorizationId,
      );
      expect(restored.authorization.maxExpiresAt).toEqual(
        authorization.maxExpiresAt,
      );
      expect(restored.authorization.runtimeSnapshotCanonicalJson).toBe(
        authorization.runtimeSnapshotCanonicalJson,
      );
      expect(captureCount).toBe(1);
    },
  );

  it("does not infer Hosted authority from a saved connection without its original grant", async () => {
    const configuration = parseReviewConfigurationStrict({
      ...JSON.parse(gatewayPolicyJson({})),
      providers: [
        {
          kind: "codex",
          authMode: "codex_subscription_oauth_hosted_pool",
          model: "gpt-5.4",
          reasoningEffort: "high",
          agenticContext: true,
          fastMode: false,
          requiredHealthy: true,
        },
      ],
    });
    expect(
      await snapshotSource().capture(
        {
          ...captureInput(),
          modelTransport: "provider_api",
          producerRelease: {
            ...captureInput().producerRelease,
            agentProfiles: profiles,
            modelDispatchProfile: profile,
          },
        },
        readerFor(canonicalJson(configuration)),
      ),
    ).toEqual({ captureDenied: "agent_profile_unavailable" });
  });

  it("resolves a CLI alias only from the exact producer's frozen native model qualification", async () => {
    const provider = { ...providerRows.at(-1)!.provider, model: "sonnet" };
    const configuration = parseReviewConfigurationStrict({
      ...JSON.parse(gatewayPolicyJson({})),
      providers: [provider],
    });
    const input = {
      ...captureInput(),
      modelTransport: "provider_api" as const,
      subscriptionAuthMode: "claude-oauth" as const,
      producerRelease: {
        ...captureInput().producerRelease,
        agentProfiles: profiles,
        modelDispatchProfile: profile,
      },
    };
    expect(
      await snapshotSource().capture(
        input,
        readerFor(canonicalJson(configuration)),
      ),
    ).toEqual({ captureDenied: "agent_profile_unavailable" });
    const captured = await snapshotSource().capture(
      {
        ...input,
        producerRelease: {
          ...input.producerRelease,
          modelDispatchProfile: {
            ...profile,
            anthropicModelAliases: { sonnet: "claude-sonnet-4-6" },
          },
        },
      },
      readerFor(canonicalJson(configuration)),
    );
    expect(captured).toMatchObject({
      modelDispatchCapability: {
        model: "claude-sonnet-4-6",
        configuredModel: "sonnet",
        wireProtocol: "anthropic-messages",
      },
      lifecycleVerificationCapability: {
        model: "claude-sonnet-4-6",
        protocol: "anthropic-messages",
      },
      configurationCanonicalJson: canonicalJson(configuration),
    });
  });

  it("rejects an internal Claude supplied-diff preference without silently enabling context or choosing Codex", async () => {
    const configuration = parseReviewConfigurationStrict({
      ...JSON.parse(gatewayPolicyJson({})),
      providers: [{ ...providerRows.at(-1)!.provider, agenticContext: false }],
    });
    expect(
      await snapshotSource().capture(
        {
          ...captureInput(),
          modelTransport: "provider_api",
          subscriptionAuthMode: "claude-oauth",
          producerRelease: {
            ...captureInput().producerRelease,
            agentProfiles: profiles,
            modelDispatchProfile: profile,
          },
        },
        readerFor(canonicalJson(configuration)),
      ),
    ).toEqual({
      captureDenied: "agent_profile_incompatible",
    });
  });

  it("preserves supplied-diff policy and never lets retained OCR profiles choose a default", async () => {
    const provider = { ...providerRows[0]!.provider, agenticContext: false };
    const configuration = parseReviewConfigurationStrict({
      ...JSON.parse(gatewayPolicyJson({})),
      providers: [provider],
    });
    const captured = await snapshotSource().capture(
      {
        ...captureInput(),
        modelTransport: "provider_api",
        providerApiAuthMode: providerRows[0]!.mode!,
        producerRelease: {
          ...captureInput().producerRelease,
          agentProfiles: profiles,
          modelDispatchProfile: profile,
        },
      },
      readerFor(canonicalJson(configuration)),
    );
    expect(captured).toMatchObject({
      agent: { agentKind: "codex" },
      lifecycleVerificationCapability: {
        extensionId: "lifecycle-verification.v2",
        providerKind: "codex",
      },
    });
    expect(
      captured &&
        !("captureDenied" in captured) &&
        captured.configurationCanonicalJson,
    ).toBe(canonicalJson(configuration));
  });
});

describe("PR description capture availability", () => {
  it.each([
    ["codex_account_gateway", true, true],
    ["openrouter_api_key", true, true],
    ["codex_subscription_oauth_rotating", true, false],
    ["codex_account_gateway", false, false],
  ] as const)(
    "captures approved capability for %s with producer approval=%s",
    async (authMode, approved, available) => {
      const configuration = parseReviewConfigurationStrict(
        JSON.parse(gatewayPolicyJson({})),
      );
      if (authMode !== "codex_account_gateway") {
        configuration.providers = [
          {
            kind: authMode === "openrouter_api_key" ? "openrouter" : "codex",
            authMode,
            model:
              authMode === "openrouter_api_key" ? "openai/gpt-5.4" : "gpt-5.4",
            reasoningEffort: "high",
            agenticContext: true,
            fastMode: false,
            requiredHealthy: true,
          },
        ];
      }
      const prDescriptionProfile = {
        extensionId: "pr-description.v1" as const,
        canonicalizerDigest: "e".repeat(64),
      };
      const captured = await snapshotSource().capture(
        {
          ...captureInput(),
          modelTransport:
            authMode === "codex_account_gateway"
              ? "account_gateway"
              : "provider_api",
          ...(authMode === "openrouter_api_key"
            ? { providerApiAuthMode: "openrouter-api" as const }
            : {}),
          producerRelease: {
            ...captureInput().producerRelease,
            agentProfiles: parseReviewAgentProfiles([
              authMode === "openrouter_api_key"
                ? directCodexProfile
                : codexDefaultProfile,
            ]),
            ...(approved ? { prDescriptionProfile } : {}),
          },
        },
        readerFor(canonicalJson(configuration)),
      );
      expect(captured).not.toBeNull();
      expect(captured).not.toHaveProperty("captureDenied");
      if (available) {
        expect(captured).toHaveProperty(
          "prDescriptionCapability",
          prDescriptionProfile,
        );
      } else {
        expect(captured).not.toHaveProperty("prDescriptionCapability");
      }
    },
  );
});

describe("ProductionReviewRunRuntimeSnapshot explicit agentProfileRef capture", () => {
  it("treats a stale workflow transport as changed facts before resolving an explicit engine", async () => {
    expect(
      await snapshotSource().capture(
        { ...captureInput(), modelTransport: "provider_api" },
        readerFor(gatewayPolicyJson({ agentProfileRef: "missing-profile" })),
      ),
    ).toBeNull();
  });
  it("denies an unresolvable explicit ref with agent_profile_unavailable and never falls back to the configured default", async () => {
    const source = snapshotSource();
    // Discriminating by construction: the process default ("codex-default")
    // resolves to a full snapshot in this exact fixture, so any silent
    // fallback would make the denied case below return this same snapshot.
    const control = await source.capture(
      captureInput(),
      readerFor(gatewayPolicyJson({})),
    );
    expect(control).toMatchObject({
      agent: { profileRef: "codex-default", agentKind: "codex" },
    });
    const denied = await source.capture(
      captureInput(),
      readerFor(gatewayPolicyJson({ agentProfileRef: "missing-profile" })),
    );
    expect(denied).toEqual({ captureDenied: "agent_profile_unavailable" });
  });

  it.each([
    { label: "unknown", agentProfileRef: "missing-profile" },
    { label: "transport-disabled", agentProfileRef: "provider-api-only" },
  ])(
    "denies a $label explicit ref without fallback to the configured default",
    async ({ agentProfileRef }) => {
      const denied = await snapshotSource().capture(
        captureInput(),
        readerFor(gatewayPolicyJson({ agentProfileRef })),
      );
      expect(denied).toEqual({ captureDenied: "agent_profile_unavailable" });
    },
  );

  it("answers an explicit OCR selection beside supplied-diff-only with agent_profile_uncompatible", async () => {
    const source = snapshotSource();
    // Control: the same explicit OCR selection beside native agentic context
    // captures normally, so the denial below is about agenticContext=false.
    const control = await source.capture(
      captureInput(),
      readerFor(gatewayPolicyJson({ agentProfileRef: "approved-ocr" })),
    );
    expect(control).toMatchObject({
      agent: { profileRef: "approved-ocr", agentKind: "ocr" },
    });
    const denied = await source.capture(
      captureInput(),
      readerFor(
        gatewayPolicyJson({
          agentProfileRef: "approved-ocr",
          agenticContext: false,
        }),
      ),
    );
    expect(denied).toEqual({ captureDenied: "agent_profile_incompatible" });
  });

  it("keeps a non-OCR explicit selection beside supplied-diff-only admissible", async () => {
    const captured = await snapshotSource().capture(
      captureInput(),
      readerFor(
        gatewayPolicyJson({
          agentProfileRef: "codex-default",
          agenticContext: false,
        }),
      ),
    );
    expect(captured).toMatchObject({
      agent: { profileRef: "codex-default", agentKind: "codex" },
    });
  });
});

describe("managed review engine default", () => {
  const approvedProfiles = parseReviewAgentProfiles([
    codexDefaultProfile,
    { ...ocrProfile, profileRef: "ocr-managed-v2" },
  ]);
  const input = () => ({
    ...captureInput(),
    producerRelease: {
      ...captureInput().producerRelease,
      agentProfiles: approvedProfiles,
    },
  });

  it("uses qualified OCR for existing implicit Gateway policy without rewriting it", async () => {
    expect(readServerReviewAgentProfileRef(undefined)).toBe("ocr-managed-v2");
    expect(readServerReviewAgentProfileRef("codex-default")).toBe(
      "codex-default",
    );
    const policyJson = gatewayPolicyJson({});
    const captured = await snapshotSource(196608, null).capture(
      input(),
      readerFor(policyJson),
    );
    expect(captured).toMatchObject({
      agent: {
        profileRef: "ocr-managed-v2",
        agentKind: "ocr",
        contextGateway: false,
      },
      configurationCanonicalJson: policyJson,
    });
    const explicit = await snapshotSource(196608, null).capture(
      input(),
      readerFor(gatewayPolicyJson({ agentProfileRef: "codex-default" })),
    );
    expect(explicit).toMatchObject({ agent: codexDefaultProfile });
  });

  it("preserves an implicit supplied-diff-only policy and denies ambiguous compatibility", async () => {
    const source = snapshotSource(196608, null);
    const reader = readerFor(gatewayPolicyJson({ agenticContext: false }));
    expect(await source.capture(input(), reader)).toMatchObject({
      agent: { profileRef: "codex-default", agentKind: "codex" },
    });
    expect(
      await source.capture(
        {
          ...input(),
          producerRelease: {
            ...input().producerRelease,
            agentProfiles: parseReviewAgentProfiles([
              ...approvedProfiles,
              { ...codexDefaultProfile, profileRef: "other-codex" },
            ]),
          },
        },
        reader,
      ),
    ).toEqual({ captureDenied: "agent_profile_unavailable" });
  });

  it("denies an unqualified managed OCR default without falling back", async () => {
    expect(
      await snapshotSource(196608, null).capture(
        captureInput(),
        readerFor(gatewayPolicyJson({})),
      ),
    ).toEqual({ captureDenied: "agent_profile_unavailable" });
  });

  it("keeps provider-api execution on its qualified Codex profile", async () => {
    const configuration = parseReviewConfigurationStrict(
      JSON.parse(gatewayPolicyJson({})),
    );
    configuration.providers = [
      {
        kind: "codex",
        authMode: "codex_subscription_oauth_rotating",
        model: "gpt-5.4",
        reasoningEffort: "high",
        agenticContext: true,
        fastMode: false,
        requiredHealthy: true,
      },
    ];
    expect(
      await snapshotSource(196608, null).capture(
        {
          ...input(),
          modelTransport: "provider_api",
        },
        readerFor(canonicalJson(configuration)),
      ),
    ).toMatchObject({
      agent: { profileRef: "codex-default", agentKind: "codex" },
      gateway: null,
    });
  });
});

describe("captured Gateway raw Responses output budget", () => {
  it.each([1024 * 1024, 8 * 1024 * 1024])(
    "captures the approved %i byte allowance without upgrading historical limits",
    async (outputBytes) => {
      const result = await snapshotSource(outputBytes).capture(
        captureInput(),
        readerFor(gatewayPolicyJson({})),
      );
      expect(result).toMatchObject({ gateway: { limits: { outputBytes } } });
    },
  );

  it("refuses unsupported server policy before any authorization or Gateway request", () => {
    const limits = {
      requests: 128,
      concurrency: 1,
      requestBytes: 4096,
      outputBytes: 8 * 1024 * 1024 + 1,
      tokens: 32768,
    };
    expect(() =>
      readServerApprovedReviewRunGatewayPolicy(
        JSON.stringify({
          profiles: [{ profileRef: gatewayProfileRef, limits }],
        }),
      ),
    ).toThrow("review_run_gateway_policy_invalid");
    expect(() => snapshotSource(limits.outputBytes)).toThrow(
      "review_run_gateway_policy_invalid",
    );
  });
});

describe("direct OpenRouter admission", () => {
  const policy = () => {
    const base = JSON.parse(gatewayPolicyJson({}));
    base.providers = [
      {
        kind: "openrouter",
        authMode: "openrouter_api_key",
        model: "openai/gpt-5.3-codex",
        reasoningEffort: "high",
        agenticContext: true,
        fastMode: false,
        requiredHealthy: true,
      },
    ];
    return base;
  };
  it("captures one native engine with OpenRouter provenance and rejects a second vote", async () => {
    const config = policy();
    const input = {
      ...captureInput(),
      modelTransport: "provider_api" as const,
      providerApiAuthMode: "openrouter-api" as const,
      producerRelease: {
        ...captureInput().producerRelease,
        agentProfiles: parseReviewAgentProfiles([
          directCodexProfile,
          ocrProfile,
        ]),
      },
    };
    const accepted = await snapshotSource().capture(
      input,
      readerFor(canonicalJson(parseReviewConfigurationStrict(config))),
    );
    expect(accepted).toMatchObject({
      gateway: null,
      agent: { agentKind: "codex" },
      configurationCanonicalJson: canonicalJson(
        parseReviewConfigurationStrict(config),
      ),
    });
    // A newer related-target release must never silently select legacy V3
    // direct execution, while the old direct release above remains valid.
    await expect(
      snapshotSource().capture(
        {
          ...input,
          producerRelease: {
            ...input.producerRelease,
            relatedTargetProfile: {
              extensionId: "related-target-context.v1" as const,
              canonicalizerDigest: "f".repeat(64),
              binarySha256: directCodexProfile.binarySha256,
            },
          },
        },
        readerFor(canonicalJson(parseReviewConfigurationStrict(config))),
      ),
    ).resolves.toEqual({ captureDenied: "agent_profile_incompatible" });
    expect(() =>
      parseReviewConfigurationStrict({
        ...config,
        providers: [...config.providers, { ...config.providers[0] }],
      }),
    ).toThrow("duplicate review provider");
    config.providers.push({
      ...config.providers[0],
      model: "anthropic/claude-sonnet-4",
    });
    config.execution.providerLimit = 2;
    config.execution.providerMaxParallel = 2;
    await expect(
      snapshotSource().capture(
        input,
        readerFor(canonicalJson(parseReviewConfigurationStrict(config))),
      ),
    ).resolves.toBeNull();
    await expect(
      snapshotSource().capture(input, readerFor(gatewayPolicyJson({}))),
    ).resolves.toBeNull();
  });
});

describe("lifecycle verification capture", () => {
  const profile = {
    extensionId: "lifecycle-verification.v1" as const,
    descriptorDigest: lifecycleVerificationDescriptorDigest,
  };
  const qualified = [
    {
      profile: {
        profileId: gatewayProfileRef,
        protocol: "openai-responses",
        modelIds: ["mimo-v2-pro"],
      },
      outputTokens: 2048,
    },
  ];
  function source(qualification = qualified, runTokens?: number) {
    return new ProductionReviewRunRuntimeSnapshot(
      {} as PrismaClient,
      {
        profiles: [
          {
            profileRef: gatewayProfileRef,
            limits: {
              requests: 9,
              concurrency: 1,
              requestBytes: 64000,
              outputBytes: 20000,
              tokens:
                runTokens ??
                Math.min(2048, qualification[0]?.outputTokens ?? 2048),
            },
          },
        ],
      },
      undefined,
      false,
      "codex-default",
      false,
      { profiles: qualification, ingressBytes: 32000, requestTimeoutMs: 30000 },
    );
  }
  it.each([[], [qualified[0]!, qualified[0]!]])(
    "rejects an absent or duplicate static relay profile",
    async (...qualification) => {
      expect(
        await source(qualification).capture(
          captureInput(),
          readerFor(gatewayPolicyJson({})),
        ),
      ).toEqual({ captureDenied: "gateway_profile_unapproved" });
    },
  );
  it("rejects an allowance above the static relay output bound before admission", async () => {
    const reader = readerFor(gatewayPolicyJson({}));
    expect(
      await source(qualified, 2049).capture(captureInput(), reader),
    ).toEqual({
      captureDenied: "gateway_profile_unapproved",
    });
    expect(
      await source(qualified, 2048).capture(captureInput(), reader),
    ).toMatchObject({
      gateway: { limits: { tokens: 2048 } },
    });
  });
  it("captures the saved model and lower qualified bounds without partitioning R", async () => {
    const captured = await source().capture(
      {
        ...captureInput(),
        producerRelease: {
          ...captureInput().producerRelease,
          lifecycleVerificationProfile: profile,
        },
      },
      readerFor(gatewayPolicyJson({})),
    );
    expect(captured).toMatchObject({
      gateway: { limits: { requests: 9 } },
      lifecycleVerificationCapability: {
        ...profile,
        providerIndex: 0,
        providerKind: "codex",
        model: "mimo-v2-pro",
        maxOutputTokens: 2048,
        maxPromptBytes: 32000,
        deadlineMs: 30000,
        maxResponseBytes: 20000,
        maxDispatches: 2,
        attemptBudget: 1,
      },
    });
    expect(captured).not.toHaveProperty(
      "lifecycleVerificationUnavailableReason",
    );
  });
  describe("dynamic model lifecycle qualification", () => {
    async function captureDynamic(
      options: {
        qualifiedProfileId?: string;
        protocol?: string;
        authKinds?: string[];
        engine?: string;
      } = {},
    ) {
      const dynamicProfileRef = "openrouter-openai-responses-apikey-v1";
      const configuration = parseReviewConfigurationStrict(
        JSON.parse(
          gatewayPolicyJson({
            agentProfileRef: options.engine ?? "approved-ocr",
          }),
        ),
      );
      const provider = configuration.providers[0]!;
      if (provider.authMode !== "codex_account_gateway")
        throw new Error("fixture");
      provider.gatewayProfileRef = dynamicProfileRef;
      provider.model = "openai/gpt-4.1";
      provider.reasoningEffort = undefined;
      const baseReader = readerFor(canonicalJson(configuration));
      const reader = {
        ...baseReader,
        workspaceAccountBinding: {
          async findUnique() {
            const binding = await baseReader.workspaceAccountBinding.findUnique(
              { where: { id: bindingId } },
            );
            return {
              ...binding,
              connection: {
                ...(binding as unknown as { connection: object }).connection,
                profileRef: dynamicProfileRef,
              },
            };
          },
        },
      } as unknown as typeof baseReader;
      const dynamicSource = new ProductionReviewRunRuntimeSnapshot(
        {} as PrismaClient,
        {
          profiles: [
            {
              profileRef: dynamicProfileRef,
              limits: {
                requests: 9,
                concurrency: 1,
                requestBytes: 64000,
                outputBytes: 20000,
                tokens: 2048,
              },
            },
          ],
        },
        undefined,
        false,
        "codex-default",
        false,
        {
          profiles: [
            {
              profile: {
                profileId: options.qualifiedProfileId ?? dynamicProfileRef,
                protocol: options.protocol ?? "openai-responses",
                authKinds: options.authKinds ?? ["api_key"],
                modelIds: ["openai/gpt-5.4-nano"],
              },
              outputTokens: 2048,
            },
          ],
          ingressBytes: 32000,
          requestTimeoutMs: 30000,
        },
      );
      return dynamicSource.capture(
        {
          ...captureInput(),
          producerRelease: {
            ...captureInput().producerRelease,
            lifecycleVerificationProfile: profile,
          },
        },
        reader,
      );
    }
    it("qualifies the saved dynamic OpenRouter model beyond its enrollment anchor", async () => {
      const captured = await captureDynamic();
      expect(captured).toMatchObject({
        gateway: {
          profileRef: "openrouter-openai-responses-apikey-v1",
          bindingId,
          limits: { requests: 9 },
        },
        lifecycleVerificationCapability: {
          providerKind: "ocr",
          model: "openai/gpt-4.1",
          maxOutputTokens: 2048,
          maxPromptBytes: 32000,
          maxResponseBytes: 20000,
          deadlineMs: 30000,
        },
      });
      expect(captured).not.toHaveProperty(
        "lifecycleVerificationUnavailableReason",
      );
    });
    it.each([
      ["wrong protocol", { protocol: "chat-completions" }],
      ["wrong authentication kind", { authKinds: ["oauth"] }],
      ["missing authentication declaration", { authKinds: [] }],
    ])(
      "does not qualify an unsupported model with %s",
      async (_name, options) => {
        const captured = await captureDynamic(options);
        expect(captured).toHaveProperty(
          "lifecycleVerificationUnavailableReason",
          "verification_unavailable",
        );
        expect(captured).not.toHaveProperty("lifecycleVerificationCapability");
      },
    );
    it("keeps an engine without Gateway support denied", async () => {
      expect(await captureDynamic({ engine: "provider-api-only" })).toEqual({
        captureDenied: "agent_profile_unavailable",
      });
    });
  });

  it("keeps direct OpenRouter unavailable even with an approved verifier producer", async () => {
    const configuration = parseReviewConfigurationStrict(
      JSON.parse(gatewayPolicyJson({})),
    );
    configuration.providers = [
      {
        kind: "openrouter",
        authMode: "openrouter_api_key",
        model: "openai/gpt-5.4",
        reasoningEffort: "high",
        agenticContext: true,
        fastMode: false,
        requiredHealthy: true,
      },
    ];
    const captured = await source().capture(
      {
        ...captureInput(),
        modelTransport: "provider_api",
        providerApiAuthMode: "openrouter-api",
        producerRelease: {
          ...captureInput().producerRelease,
          agentProfiles: parseReviewAgentProfiles([directCodexProfile]),
          lifecycleVerificationProfile: profile,
        },
      },
      readerFor(canonicalJson(configuration)),
    );
    expect(captured).not.toHaveProperty("captureDenied");
    expect(captured).not.toHaveProperty("lifecycleVerificationCapability");
    expect(captured).toHaveProperty(
      "lifecycleVerificationUnavailableReason",
      "verification_unavailable",
    );
  });
  it("preserves discovery on invalid approval and unavailable model qualification", async () => {
    for (const [approval, qualification, reason] of [
      [
        { ...profile, descriptorDigest: `sha256:${"f".repeat(64)}` },
        qualified,
        "verification_configuration_invalid",
      ],
      [
        profile,
        [{ ...qualified[0]!, outputTokens: 1023 }],
        "verification_unavailable",
      ],
    ] as const) {
      const captured = await source([...qualification]).capture(
        {
          ...captureInput(),
          producerRelease: {
            ...captureInput().producerRelease,
            lifecycleVerificationProfile: approval,
          },
        },
        readerFor(gatewayPolicyJson({})),
      );
      expect(captured).not.toHaveProperty("captureDenied");
      expect(captured).toHaveProperty(
        "lifecycleVerificationUnavailableReason",
        reason,
      );
      expect(captured).not.toHaveProperty("lifecycleVerificationCapability");
    }
    const legacy = await source().capture(
      captureInput(),
      readerFor(gatewayPolicyJson({})),
    );
    expect(legacy).not.toHaveProperty("lifecycleVerificationCapability");
    expect(legacy).not.toHaveProperty("lifecycleVerificationUnavailableReason");
  });
});

describe("server scoped Gateway request ceilings", () => {
  const rule = {
    workspaceId,
    repositoryConnectionId,
    scmRepositoryIdentityId: identity.scmRepositoryIdentityId,
    pullRequestNumber: identity.pullRequestNumber,
    profileRef: gatewayProfileRef,
    bindingId,
    maxRequests: 9,
  };
  function source(rules: readonly (typeof rule)[]) {
    return new ProductionReviewRunRuntimeSnapshot(
      {} as PrismaClient,
      {
        profiles: [
          {
            profileRef: gatewayProfileRef,
            limits: {
              requests: 640,
              concurrency: 1,
              requestBytes: 98304,
              outputBytes: 196608,
              tokens: 4096,
            },
          },
        ],
      },
      undefined,
      false,
      "codex-default",
      false,
      {
        profiles: [
          {
            profile: {
              profileId: gatewayProfileRef,
              protocol: "openai-responses",
              modelIds: ["mimo-v2-pro"],
            },
            outputTokens: 4096,
          },
        ],
        ingressBytes: 98304,
        requestTimeoutMs: 60000,
        requestCaps: rules,
      },
    );
  }
  async function captured(s = source([rule]), input = captureInput()) {
    const result = await s.capture(input, readerFor(gatewayPolicyJson({})));
    if (!result || "captureDenied" in result || result.snapshotVersion !== 3)
      throw new Error("capture failed");
    return result;
  }
  it("lowers only the exact server-scoped PR grant and ignores caller cap fields", async () => {
    expect((await captured()).gateway?.limits.requests).toBe(9);
    for (const changed of [
      { workspaceId: "other" },
      { repositoryConnectionId: "other" },
      { scmRepositoryIdentityId: "other" },
      { pullRequestNumber: 2 },
      { profileRef: "other" },
      { bindingId: "other" },
    ]) {
      expect(
        (await captured(source([{ ...rule, ...changed }]))).gateway?.limits
          .requests,
      ).toBe(640);
    }
    expect(
      (await captured(source([{ ...rule, maxRequests: 1000 }]))).gateway?.limits
        .requests,
    ).toBe(640);
    const forged = {
      ...captureInput(),
      requestCaps: [{ ...rule, maxRequests: 1000 }],
      maxRequests: 1000,
    };
    expect(
      (await captured(source([rule]), forged)).gateway?.limits.requests,
    ).toBe(9);
    expect(
      (await captured(source([]), { ...captureInput(), ...{ maxRequests: 1 } }))
        .gateway?.limits.requests,
    ).toBe(640);
  });
  it("keeps captured R9 through restore and rejects only over-cap existing grants in that exact scope", async () => {
    const bounded = await captured();
    const old = await captured(source([]));
    const live = (s: ReturnType<typeof source>, snapshot: typeof bounded) =>
      s.isLive(
        { snapshot, identity, now: new Date("2026-10-25T00:00:00.000Z") },
        readerFor(gatewayPolicyJson({})),
      );
    expect(await live(source([rule]), bounded)).toBe(true);
    expect(await live(source([]), bounded)).toBe(true);
    expect(bounded.gateway?.limits.requests).toBe(9);
    expect(await live(source([rule]), old)).toBe(false);
    expect(
      await live(
        source([{ ...rule, repositoryConnectionId: "unrelated" }]),
        old,
      ),
    ).toBe(true);
  });
  it("strictly validates finite operator rules and detaches them from later mutation", async () => {
    expect(readServerReviewRunGatewayRequestCaps(undefined)).toEqual([]);
    for (const value of [
      [{ ...rule, callerCanRaise: true }],
      [{ ...rule, maxRequests: 0 }],
      [{ ...rule, maxRequests: 1.5 }],
      [{ ...rule, pullRequestNumber: 0 }],
      [rule, rule],
      { rules: [rule] },
    ])
      expect(() =>
        readServerReviewRunGatewayRequestCaps(JSON.stringify(value)),
      ).toThrow("review_run_gateway_request_caps_invalid");
    const mutable = { ...rule };
    const instance = source([mutable]);
    mutable.maxRequests = 640;
    expect((await captured(instance)).gateway?.limits.requests).toBe(9);
  });
});

it.each(
  providerApiAuthModes.flatMap((saved) =>
    providerApiAuthModes.map((caller) => ({ saved, caller })),
  ),
)(
  "captures only canonical caller $caller correlated with saved provider $saved",
  async ({ saved, caller }) => {
    const base = JSON.parse(gatewayPolicyJson({}));
    const descriptor = providerApiDescriptors[saved];
    base.providers = [
      {
        kind: descriptor.providerKind,
        authMode: descriptor.authMode,
        model: descriptor.defaultModel,
        ...(saved === "kimi-code-api" ? {} : { reasoningEffort: "high" }),
        fastMode: false,
        agenticContext: true,
        requiredHealthy: true,
      },
    ];
    const input = {
      ...captureInput(),
      modelTransport: "provider_api" as const,
      providerApiAuthMode: caller,
      producerRelease: {
        ...captureInput().producerRelease,
        agentProfiles: parseReviewAgentProfiles([directCodexProfile]),
      },
    };
    const result = await snapshotSource().capture(
      input,
      readerFor(canonicalJson(parseReviewConfigurationStrict(base))),
    );
    if (caller !== saved) expect(result).toBeNull();
    else
      expect(result).toMatchObject({
        gateway: null,
        configurationCanonicalJson: canonicalJson(
          parseReviewConfigurationStrict(base),
        ),
        agent: { agentKind: "codex" },
      });
  },
);

it.each(providerApiAuthModes)(
  "legacy caller cannot bootstrap direct policy without canonical proof: %s",
  async (mode) => {
    const base = JSON.parse(gatewayPolicyJson({}));
    const d = providerApiDescriptors[mode];
    base.providers = [
      {
        kind: d.providerKind,
        authMode: d.authMode,
        model: d.defaultModel,
        ...(mode === "kimi-code-api" ? {} : { reasoningEffort: "high" }),
        fastMode: false,
        agenticContext: true,
        requiredHealthy: true,
      },
    ];
    const input = {
      ...captureInput(),
      modelTransport: "provider_api" as const,
      producerRelease: {
        ...captureInput().producerRelease,
        agentProfiles: parseReviewAgentProfiles([codexDefaultProfile]),
      },
    };
    expect(
      await snapshotSource().capture(
        input,
        readerFor(canonicalJson(parseReviewConfigurationStrict(base))),
      ),
    ).toBeNull();
  },
);

it.each(providerApiAuthModes)(
  "new direct %s capture requires a replayable approved agent witness",
  async (mode) => {
    const base = JSON.parse(gatewayPolicyJson({}));
    const d = providerApiDescriptors[mode];
    base.providers = [
      {
        kind: d.providerKind,
        authMode: d.authMode,
        model: d.defaultModel,
        ...(mode === "kimi-code-api" ? {} : { reasoningEffort: "high" }),
        fastMode: false,
        agenticContext: true,
        requiredHealthy: true,
      },
    ];
    const result = await snapshotSource().capture(
      {
        ...captureInput(),
        modelTransport: "provider_api",
        providerApiAuthMode: mode,
        producerRelease: {
          ...captureInput().producerRelease,
          agentProfiles: parseReviewAgentProfiles([codexDefaultProfile]),
        },
      },
      readerFor(canonicalJson(parseReviewConfigurationStrict(base))),
    );
    expect(result).toEqual({ captureDenied: "agent_profile_unavailable" });
  },
);

it.each(providerApiAuthModes)(
  "admission replay preserves original %s proof and rejects a changed current provider",
  async (mode) => {
    const configuration = (selected: (typeof providerApiAuthModes)[number]) => {
      const base = JSON.parse(gatewayPolicyJson({}));
      const d = providerApiDescriptors[selected];
      base.providers = [
        {
          kind: d.providerKind,
          authMode: d.authMode,
          model: d.defaultModel,
          ...(selected === "kimi-code-api" ? {} : { reasoningEffort: "high" }),
          fastMode: false,
          agenticContext: true,
          requiredHealthy: true,
        },
      ];
      return canonicalJson(parseReviewConfigurationStrict(base));
    };
    const producerRelease = {
      ...captureInput().producerRelease,
      agentProfiles: parseReviewAgentProfiles([directCodexProfile]),
    };
    const source = snapshotSource();
    const original = await source.capture(
      {
        ...captureInput(),
        modelTransport: "provider_api",
        providerApiAuthMode: mode,
        producerRelease,
      },
      readerFor(configuration(mode)),
    );
    expect(original).toMatchObject({ agent: { reviewSkillsVersion: 1 } });
    const candidate = {
      ...identity,
      producerReleaseId: producerRelease.producerReleaseId,
      maxExpiresAt: captureInput().deadline,
      runtimeSnapshotCanonicalJson: canonicalJson(original),
    } as unknown as Parameters<
      ProductionReviewRunRuntimeSnapshot["matchesAdmission"]
    >[1];
    const transaction = (policy: string) =>
      ({
        ...readerFor(policy),
        producerRelease: {
          findUnique: async () => ({
            ...producerRelease,
            agentProfilesJson: JSON.stringify(producerRelease.agentProfiles),
            contextToolsProfile: null,
            prDescriptionProfile: null,
            lifecycleVerificationProfile: null,
          }),
        },
        $queryRaw: async () => [{ id: workspaceId }],
      }) as unknown as Parameters<
        ProductionReviewRunRuntimeSnapshot["matchesAdmission"]
      >[0];
    expect(
      await source.matchesAdmission(
        transaction(configuration(mode)),
        candidate,
      ),
    ).toBe(true);
    const different = providerApiAuthModes.find((value) => value !== mode)!;
    expect(
      await source.matchesAdmission(
        transaction(configuration(different)),
        candidate,
      ),
    ).toBe(false);
    // Legacy non-witness bytes remain parseable; they do not acquire new direct proof.
    if (
      !original ||
      "captureDenied" in original ||
      original.snapshotVersion !== 3
    )
      throw new Error("fixture_capture_missing");
    const legacyAgent = { ...original.agent };
    delete legacyAgent.reviewSkillsVersion;
    const legacy = {
      ...original,
      agent: legacyAgent,
      agentProfileDigest: createHash("sha256")
        .update(canonicalJson(legacyAgent))
        .digest("hex"),
    };
    expect(
      await source.matchesAdmission(transaction(configuration(mode)), {
        ...candidate,
        runtimeSnapshotCanonicalJson: canonicalJson(legacy),
      }),
    ).toBe(false);
  },
);

describe("native discovery admission ownership", () => {
  function fixture(maxSessions = 4, reviewers = 1) {
    let now = 0;
    let observation: NativeGatewayRelayPolicyObservation | undefined = {
      expiresAt: 30_000,
      policy: {
        profiles: [
          {
            outputTokens: 4096,
            profile: {
              profileId: gatewayProfileRef,
              protocol: "openai-responses",
              authKinds: [],
              modelIds: ["mimo-v2-pro"],
              nativeContext: {
                schemaVersion: 1,
                profileId: gatewayProfileRef,
                providerId: "provider-original",
                productId: "product-original",
              },
              modelPolicy: {
                contract: "native-account-models/v2",
                sourceId: "native-models",
                unavailableFallback: "deny",
              },
            },
          },
        ],
        ingressBytes: 4096,
        requestTimeoutMs: 10_000,
        waitBudgetMs: 0,
        maxWaits: 0,
        maxSessions,
        maxInFlight: 2,
      },
    };
    const policy = observation.policy;
    const native: NativeGatewayRelayPolicySource = {
      read: vi.fn(async () => observation),
      isFresh: (value) => now < value.expiresAt,
    };
    const configuration = JSON.parse(gatewayPolicyJson({}));
    if (reviewers > 1) {
      configuration.providers = Array.from(
        { length: reviewers },
        (_, index) => ({
          ...configuration.providers[0],
          model: `mimo-model-${index}`,
        }),
      );
      configuration.execution.providerLimit = reviewers;
      configuration.execution.providerMaxParallel = reviewers;
    }
    const reader = readerFor(
      canonicalJson(parseReviewConfigurationStrict(configuration)),
    );
    const prisma = {
      ...reader,
      $transaction: <T>(read: (transaction: typeof reader) => Promise<T>) =>
        read(reader),
    };
    const runtime = new ProductionReviewRunRuntimeSnapshot(
      prisma as unknown as PrismaClient,
      {
        profiles: [
          {
            profileRef: gatewayProfileRef,
            limits: {
              requests: 2,
              concurrency: 1,
              requestBytes: 4096,
              outputBytes: 196608,
              tokens: 128,
            },
          },
        ],
      },
      undefined,
      false,
      "codex-default",
      false,
      policy,
      native,
    );
    const producer = {
      ...captureInput().producerRelease,
      ...(reviewers > 1
        ? {
            reviewerPlanProfile: {
              planVersion: 2 as const,
              descriptorDigest: reviewerPlanDescriptorDigest,
            },
          }
        : {}),
    };
    const transaction = {
      ...reader,
      workspaceAccountBinding: {
        ...reader.workspaceAccountBinding,
        findMany: async () => [
          { connectionId: "connection1", connection: { ownerUserId: null } },
        ],
      },
      producerRelease: {
        findUnique: async () => ({
          ...producer,
          state: "registered",
          agentProfilesJson: JSON.stringify(producer.agentProfiles),
          contextToolsProfile: null,
          prDescriptionProfile: null,
          lifecycleVerificationProfile: null,
        }),
      },
      $queryRaw: vi.fn(async () => [{ id: workspaceId }]),
    };
    async function capture(admissionId: string) {
      const snapshot = await runtime.capture({
        ...captureInput(),
        admissionId,
        producerRelease: producer,
        ...(reviewers > 1
          ? {
              providerVoteLanes: [
                {
                  providerKind: ReviewProviderKind.Codex,
                  providerVoteIdentityHash: "a".repeat(64),
                },
              ],
            }
          : {}),
      });
      if (!snapshot || "captureDenied" in snapshot)
        throw new Error("capture_missing");
      return {
        ...identity,
        authorizationId: admissionId,
        producerReleaseId: producer.producerReleaseId,
        maxExpiresAt: captureInput().deadline,
        runtimeSnapshotCanonicalJson: canonicalJson(snapshot),
      } as Parameters<
        ProductionReviewRunRuntimeSnapshot["matchesAdmission"]
      >[1];
    }
    return {
      runtime,
      native,
      capture,
      transaction,
      at(value: number) {
        now = value;
      },
      unavailable() {
        observation = undefined;
      },
      refresh(outputTokens = 4096, profileCount = 1) {
        observation = {
          policy: {
            ...policy,
            profiles: Array.from({ length: profileCount }, () => ({
              ...policy.profiles[0]!,
              outputTokens,
            })),
          },
          expiresAt: now + 30_000,
        };
      },
    };
  }

  it.each([0, 2])(
    "rejects %i native qualifications after refresh",
    async (profileCount) => {
      const f = fixture();
      await f.capture("admission-before-refresh");
      f.at(30_000);
      f.refresh(4096, profileCount);
      expect(
        await f.runtime.capture({
          ...captureInput(),
          admissionId: "admission-after-refresh",
        }),
      ).toEqual({ captureDenied: "gateway_profile_unapproved" });
    },
  );

  it("checks the refreshed native output bound before admitting a new run", async () => {
    const f = fixture();
    const first = await f.capture("admission-before-refresh");
    f.at(30_000);
    f.refresh(127);
    expect(f.runtime.isAdmissionFresh(first)).toBe(false);
    expect(
      await f.runtime.capture({
        ...captureInput(),
        admissionId: "admission-after-refresh",
      }),
    ).toEqual({ captureDenied: "gateway_profile_unapproved" });
    f.refresh(128);
    const recovered = await f.capture("admission-after-recovery");
    expect(f.runtime.isAdmissionFresh(recovered)).toBe(true);
  });

  it("pins concurrent candidates to their own observation and never revives an old candidate with an identical catalog", async () => {
    const f = fixture();
    const [first, second] = await Promise.all([
      f.capture("admission-1"),
      f.capture("admission-2"),
    ]);
    expect(first.runtimeSnapshotCanonicalJson).toBe(
      second.runtimeSnapshotCanonicalJson,
    );
    expect(f.runtime.isAdmissionFresh(first)).toBe(true);
    expect(f.runtime.isAdmissionFresh(second)).toBe(true);
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        first,
      ),
    ).toBe(true);
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        second,
      ),
    ).toBe(true);
    expect(f.native.read).toHaveBeenCalledTimes(2);
    f.at(30_000);
    f.refresh();
    const third = await f.capture("admission-3");
    expect(f.runtime.isAdmissionFresh(first)).toBe(false);
    expect(f.runtime.isAdmissionFresh(second)).toBe(false);
    expect(f.runtime.isAdmissionFresh(third)).toBe(true);
    expect(third.runtimeSnapshotCanonicalJson).toBe(
      first.runtimeSnapshotCanonicalJson,
    );
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        first,
      ),
    ).toBe(false);
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        second,
      ),
    ).toBe(false);
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        third,
      ),
    ).toBe(true);
    expect(f.native.read).toHaveBeenCalledTimes(3);
  });

  it("bounds retained candidate observations and fails closed on eviction", async () => {
    const f = fixture(2);
    const first = await f.capture("admission-1");
    const second = await f.capture("admission-2");
    const third = await f.capture("admission-3");
    expect(f.runtime.isAdmissionFresh(first)).toBe(false);
    expect(f.runtime.isAdmissionFresh(second)).toBe(true);
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        first,
      ),
    ).toBe(false);
    expect(f.transaction.$queryRaw).not.toHaveBeenCalled();
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        second,
      ),
    ).toBe(true);
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        third,
      ),
    ).toBe(true);
  });

  it("uses one immutable observation for every V4 reviewer and its admission fence", async () => {
    const f = fixture(4, 2);
    const candidate = await f.capture("multi-admission");
    const snapshot = parseReviewRunRuntimeSnapshot(
      candidate.runtimeSnapshotCanonicalJson,
    )!;
    expect(snapshot.snapshotVersion).toBe(4);
    if (snapshot.snapshotVersion !== 4) throw new Error("v4_snapshot_required");
    expect(snapshot.reviewers).toHaveLength(2);
    expect(
      snapshot.allocations.every(
        (allocation) =>
          allocation.nativeContext?.providerId === "provider-original",
      ),
    ).toBe(true);
    expect(f.native.read).toHaveBeenCalledTimes(1);
    expect(f.runtime.isAdmissionFresh(candidate)).toBe(true);
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        candidate,
      ),
    ).toBe(true);
    f.at(30_000);
    expect(f.runtime.isAdmissionFresh(candidate)).toBe(false);
    f.refresh();
    const next = await f.capture("next-multi-admission");
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        candidate,
      ),
    ).toBe(false);
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        next,
      ),
    ).toBe(true);
    expect(f.native.read).toHaveBeenCalledTimes(2);
  });

  it("denies a cold unavailable catalog then recovers without recreating runtime, with no HTTP in recapture", async () => {
    const f = fixture();
    f.unavailable();
    expect(
      await f.runtime.capture({
        ...captureInput(),
        admissionId: "failed-admission",
      }),
    ).toBeNull();
    f.refresh();
    const recovered = await f.capture("recovered-admission");
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        recovered,
      ),
    ).toBe(true);
    expect(f.native.read).toHaveBeenCalledTimes(2);
    const forged = JSON.parse(recovered.runtimeSnapshotCanonicalJson!);
    forged.gateway.nativeContext.providerId = "other-provider";
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        {
          ...recovered,
          runtimeSnapshotCanonicalJson: canonicalJson(forged),
        },
      ),
    ).toBe(false);
  });

  it("rejects qualification that expires while acquiring transactional admission locks", async () => {
    const f = fixture();
    const candidate = await f.capture("expiring-admission");
    f.at(29_999);
    f.transaction.$queryRaw.mockImplementation(async () => {
      f.at(30_000);
      return [{ id: workspaceId }];
    });
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        candidate,
      ),
    ).toBe(false);
    expect(f.native.read).toHaveBeenCalledTimes(1);
  });

  it("checks expiry after the runtime fence without rereading discovery and exempts non-Gateway snapshots", async () => {
    const f = fixture();
    const candidate = await f.capture("final-admission");
    expect(
      await f.runtime.matchesAdmission(
        f.transaction as unknown as Prisma.TransactionClient,
        candidate,
      ),
    ).toBe(true);
    f.at(30_000);
    expect(f.runtime.isAdmissionFresh(candidate)).toBe(false);
    const direct = {
      ...JSON.parse(candidate.runtimeSnapshotCanonicalJson!),
      gateway: null,
    };
    expect(
      f.runtime.isAdmissionFresh({
        ...candidate,
        authorizationId: "no-native-capture",
        runtimeSnapshotCanonicalJson: canonicalJson(direct),
      }),
    ).toBe(true);
    expect(
      f.runtime.isAdmissionFresh({
        ...candidate,
        runtimeSnapshotCanonicalJson: "{",
      }),
    ).toBe(false);
    expect(f.native.read).toHaveBeenCalledTimes(1);
  });
});
