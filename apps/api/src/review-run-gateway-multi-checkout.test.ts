import { describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import { createHash } from "node:crypto";
import { fetchGitLabReviewRuntimeConfig } from "../../../packages/features/review-publishing/src/interface/cli/gitlab-review-run-authorization";
import {
  parseReviewReviewerPlan,
  reviewerPlanContract,
  lifecycleVerificationContract,
  lifecycleVerificationDescriptorDigestV2,
} from "@reviewrouter/shared";
import {
  canonicalJson,
  createReviewRunRuntimeSnapshotV6,
  parseReviewRunRuntimeSnapshot,
  reviewRunV4ModelDispatchCapabilitiesRuntimeEnvKey,
  ReviewRunAuthorizationTokenResolutionStatus,
  ReviewTrustDomain,
  type ReviewRunAuthorization,
  type ReviewRunRuntimeSnapshotV4,
} from "@reviewrouter/features-review-run-control";
import { parseReviewConfigurationStrict } from "@reviewrouter/features-review-config";
import { workspacePolicyFixture } from "../../../packages/features/review-config/src/tests/current-policy-fixture";
import {
  createGitLabReviewRunGatewayRuntimeConfig,
  createReviewRunGatewayCheckout,
  registerReviewRunCheckoutRoute,
} from "./review-run-gateway-checkout";
import type { ReadSelectedGatewayModelSettings } from "./review-run-gateway-model-settings";
import { capabilityBearingV6 } from "./test-support/capability-bearing-v6";
import {
  relatedTargetContextExtensionV1,
  relatedTargetCodexContextExtensionV1,
  reviewActionV2PublishedSchemaDigest,
} from "@reviewrouter/protocol-review-action-v2";
import {
  relatedTargetCapabilityRuntimeEnvKey,
  relatedTargetRequiredRuntimeEnvKey,
  type createRelatedTargetCapabilityReader,
} from "./review-related-target-capability";

function fixture(
  count = 2,
  sharedAllocation = false,
  profileRef:
    | string
    | readonly string[] = "openrouter-openai-responses-apikey-v1",
  repositoryFullName = "owner/repo",
  githubRepositoryId = "456",
  readRelatedTargetCapability?: ReturnType<
    typeof createRelatedTargetCapabilityReader
  >,
  relatedTargetContextRequired?: boolean,
  includeDispatchMap = relatedTargetContextRequired === true,
  includeLifecycle = relatedTargetContextRequired === true &&
    includeDispatchMap,
) {
  const configuration = parseReviewConfigurationStrict({
    ...workspacePolicyFixture,
    providers: Array.from({ length: count }, (_, index) => ({
      kind: "codex",
      authMode: "codex_account_gateway",
      model:
        (typeof profileRef === "string" ? profileRef : profileRef[index]) ===
        "nvidia-build-chat-apikey-v1"
          ? "nvidia/nemotron-3.5-super-vl-120b-a12b"
          : `openai/qualified-model-${index}`,
      reasoningEffort: index % 2 === 0 ? "high" : "medium",
      agenticContext: true,
      fastMode: false,
      requiredHealthy: true,
      gatewayBindingId: `binding-${sharedAllocation ? 0 : index}`,
      gatewayProfileRef:
        typeof profileRef === "string" ? profileRef : profileRef[index]!,
    })),
    execution: {
      providerLimit: count,
      providerMaxParallel: count,
      inlineMinAgreement: count,
    },
  });
  const deadline = "2126-01-01T00:00:00.000Z";
  const agentProfile = {
    profileRef: "codex-approved",
    agentKind: "codex" as const,
    binarySha256: "a".repeat(64),
    packageVersion: "0.147.0",
    modelTransports: ["account_gateway" as const],
    contextGateway: true as const,
    cancellation: true as const,
  };
  const snapshot: ReviewRunRuntimeSnapshotV4 = {
    snapshotVersion: 4,
    configurationSource: "workspace",
    configurationVersion: 1,
    workspaceConfigurationVersion: 1,
    repositoryConfigurationVersion: null,
    effectivePolicyDigest: `sha256:${"a".repeat(64)}`,
    producer: {
      producerReleaseId: "release-1",
      actionCommitSha: "c".repeat(40),
      runtimeCommitSha: "d".repeat(40),
    },
    configurationCanonicalJson: canonicalJson(configuration),
    deadline,
    primaryReviewerId: "reviewer-0",
    maxParallelReviewers: count,
    inlineMinAgreement: count,
    reviewers: configuration.providers.map((provider, providerIndex) => ({
      reviewerId: `reviewer-${providerIndex}`,
      providerIndex,
      providerVoteIdentityHash: String(providerIndex).padStart(64, "0"),
      required: true,
      transport: {
        kind: "account_gateway",
        allocationId: `allocation-${sharedAllocation ? 0 : providerIndex}`,
      },
      requestedModel: provider.model,
      ...(provider.reasoningEffort === undefined
        ? {}
        : { reasoningEffort: provider.reasoningEffort }),
      agenticContext: true,
      fastMode: false,
      agentProfile,
      agentProfileDigest: createHash("sha256")
        .update(canonicalJson(agentProfile))
        .digest("hex"),
      concurrencyGroupId: `allocation-${sharedAllocation ? 0 : providerIndex}`,
      investigationGrant: null,
    })),
    allocations: Array.from(
      { length: sharedAllocation ? 1 : count },
      (_, index) => ({
        allocationId: `allocation-${index}`,
        bindingId: `binding-${index}`,
        connectionId: `private-connection-${index}`,
        bindingRevision: 1,
        policySubject: `binding-${index}`,
        policyRevision: 1,
        permittedAccountRef: `private-account-${index}`,
        profileRef:
          typeof profileRef === "string" ? profileRef : profileRef[index]!,
        invocationId: `invocation-${index}`,
        attemptId: `attempt-${index}`,
        operationId: `operation-${index}`,
        expectedAuthorizationEpoch: 7,
        limits: {
          requests: 16,
          concurrency: sharedAllocation ? 1 : 2,
          requestBytes: 16384,
          outputBytes: 16384,
          tokens: 4096,
        },
      }),
    ),
    ...(includeLifecycle
      ? {
          lifecycleVerificationCapability: {
            extensionId: "lifecycle-verification.v2" as const,
            version: 2 as const,
            descriptorDigest: lifecycleVerificationDescriptorDigestV2,
            executor: lifecycleVerificationContract.executor,
            modelTransport: "account_gateway" as const,
            providerIndex: 0,
            providerKind: "codex" as const,
            model: configuration.providers[0]!.model,
            routeIdentityHash: "0".repeat(64),
            protocol: "openai-responses" as const,
            maxDispatches: 2,
            maxPromptBytes: 16384,
            maxResponseBytes: 16384,
            maxOutputTokens: 1024,
            deadlineMs: 60000,
            attemptBudget: 1,
          },
        }
      : {}),
    ...(includeDispatchMap
      ? {
          modelDispatchCapabilities: Object.fromEntries(
            configuration.providers.map((provider, providerIndex) => [
              `reviewer-${providerIndex}`,
              {
                extensionId: "review-model-dispatch.v2",
                version: 2,
                routeIdentityHash: providerIndex.toString(16).padStart(64, "0"),
                transport: "account_gateway",
                wireProtocol: "openai-responses",
                outputTokenLimit: "upstream_request",
                providerIndex,
                model: provider.model,
                deadline,
                maxRequests: 8,
                maxConcurrentRequests: 1,
                maxRequestBytes: 16384,
                maxResponseBytes: 16384,
                maxOutputTokens: 1024,
              },
            ]),
          ),
        }
      : {}),
  };
  expect(parseReviewRunRuntimeSnapshot(canonicalJson(snapshot))).toEqual(
    snapshot,
  );
  const authorization = {
    workspaceId: "workspace-1",
    repositoryConnectionId: "repository-1",
    scmRepositoryIdentityId: "scm-1",
    pullRequestNumber: 1,
    sourceRunId: "run-1",
    sourceRunAttempt: "1",
    headSha: "a".repeat(40),
    baseSha: "b".repeat(40),
    mergeBaseSha: "b".repeat(40),
    reviewRevisionHash: "c".repeat(64),
    workflowIdentityHash: "d".repeat(64),
    trustDomain: ReviewTrustDomain.TrustedManaged,
    authorizationId: "authorization-1",
    version: 1,
    maxExpiresAt: new Date(deadline),
    runtimeSnapshotCanonicalJson: canonicalJson(snapshot),
  } as ReviewRunAuthorization;
  const deniedAllocations = new Set<string>();
  const settings = vi.fn<ReadSelectedGatewayModelSettings>(
    async ({ reviewerId }) => {
      const reviewer = snapshot.reviewers.find(
        (row) => row.reviewerId === reviewerId,
      );
      if (!reviewer) throw new Error("exact_reviewer_required");
      return {
        authorizationEpoch: 7,
        settings: {
          model: reviewer.requestedModel,
          reasoning: { allowed: ["medium", "high"], default: "high" },
        },
      };
    },
  );
  const issuer = vi.fn(async () => ({
    token: "t".repeat(16384),
    expiresAt: new Date(deadline),
    permissions: { contents: "read" as const, pullRequests: "read" as const },
  }));
  let parentLive = true;
  const repository = vi.fn(
    async () =>
      ({
        githubInstallationId: "123",
        githubRepositoryId,
        repositoryFullName,
      }) as {
        githubInstallationId: string;
        githubRepositoryId: string;
        repositoryFullName: string;
      } | null,
  );
  const checkout = createReviewRunGatewayCheckout({
    authorizations: {
      resolveReviewRunAuthorizationToken: async () => ({
        status: ReviewRunAuthorizationTokenResolutionStatus.Valid,
        authorization,
      }),
    },
    bindings: {
      read: async ({ allocationId }) =>
        deniedAllocations.has(allocationId!)
          ? { status: "denied" }
          : { status: "live", binding: null },
      attach: async () => ({ status: "denied" }),
    },
    confirmAuthority: async () => parentLive,
    resolveRepository: repository,
    issuer: { issueContentsReadToken: issuer },
    readSelectedModelSettings: settings,
    maxInFlight: 4,
    timeoutMs: 30_000,
  });
  const gitlabRepository = vi.fn(async () => ({
    projectId: "456",
    repositoryConnectionId: "repository-1",
    scmRepositoryIdentityId: "scm-1",
  }));
  const gitlab = createGitLabReviewRunGatewayRuntimeConfig({
    authorizations: {
      resolveReviewRunAuthorizationToken: async () => ({
        status: ReviewRunAuthorizationTokenResolutionStatus.Valid,
        authorization,
      }),
    },
    bindings: {
      read: async ({ allocationId }) =>
        deniedAllocations.has(allocationId!)
          ? { status: "denied" }
          : { status: "live", binding: null },
      attach: async () => ({ status: "denied" }),
    },
    confirmAuthority: async () => parentLive,
    resolveRepository: gitlabRepository,
    ...(readRelatedTargetCapability ? { readRelatedTargetCapability } : {}),
    ...(relatedTargetContextRequired !== undefined
      ? {
          readRelatedTargetRequirement: async () =>
            relatedTargetContextRequired,
        }
      : {}),
    readSelectedModelSettings: settings,
    maxInFlight: 4,
    timeoutMs: 30_000,
  });
  return {
    snapshot,
    configuration,
    authorization,
    deniedAllocations,
    repository,
    settings,
    issuer,
    gitlabRepository,
    gitlab,
    issueGitLab: () =>
      gitlab.issue("verified-parent-token", new AbortController().signal),
    revokeParent: () => {
      parentLive = false;
    },
    issue: () =>
      checkout.issue("verified-parent-token", new AbortController().signal, {
        providerInstanceId: `codex-rotating:${githubRepositoryId}`,
        workflowSchemaVersion: 2,
      }),
  };
}

describe("multi-reviewer checkout projection", () => {
  it.each([false, true])(
    "rejects staged V6 (capability: %s) before issuing checkout capabilities",
    async (withCapability) => {
      const f = fixture();
      Object.assign(f.authorization, {
        runtimeSnapshotCanonicalJson: withCapability
          ? capabilityBearingV6(f.snapshot)
          : canonicalJson(createReviewRunRuntimeSnapshotV6(f.snapshot)),
      });
      await expect(f.issue()).rejects.toThrow();
      await expect(f.issueGitLab()).rejects.toThrow();
      expect(f.issuer).not.toHaveBeenCalled();
      expect(f.settings).not.toHaveBeenCalled();
    },
  );
  it("serves only the scoped GitLab runtime configuration with a bearer capability", async () => {
    const f = fixture();
    const app = Fastify();
    await registerReviewRunCheckoutRoute(app, f.gitlab);
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/gitlab/action/v1/review-run/runtime-config",
        headers: {
          authorization: "Bearer verified-parent-token",
          "content-type": "application/json",
        },
        payload: "{}",
      });
      expect(response.statusCode).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.json()).toEqual(await f.issueGitLab());
      expect(response.body).not.toContain("private-account");
      expect(response.body).not.toContain("verified-parent-token");
      const config = await fetchGitLabReviewRuntimeConfig({
        apiUrl: "https://reviewrouter.example",
        authorizationToken: "verified-parent-token",
        fetchImpl: async (_url, request) => {
          const reply = await app.inject({
            method: "POST",
            url: "/api/gitlab/action/v1/review-run/runtime-config",
            headers: request?.headers as Record<string, string>,
            payload: request?.body as string,
          });
          return new Response(reply.body, { status: reply.statusCode });
        },
      });
      expect(config).toEqual(response.json());
      const invalid = await app.inject({
        method: "POST",
        url: "/api/gitlab/action/v1/review-run/runtime-config",
        headers: {
          authorization: "Bearer verified-parent-token",
          "content-type": "application/json",
        },
        payload: '{"repository":"other"}',
      });
      expect(invalid.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
  it("issues the same frozen reviewer configuration for GitLab without an SCM token or private gateway identity", async () => {
    const f = fixture();
    const result = await f.issueGitLab();
    const github = await f.issue();
    expect(result).toEqual(github.runtimeConfig);
    expect(f.gitlabRepository).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(result)).not.toContain("private-account");
    expect(JSON.stringify(result)).not.toContain("private-connection");
    expect(JSON.stringify(result)).not.toContain("verified-parent-token");
    expect(JSON.stringify(result)).not.toContain("t".repeat(100));
  });

  it("exports every frozen dispatch lane for GitHub and GitLab without a related-target requirement", async () => {
    const f = fixture(
      2,
      false,
      undefined,
      undefined,
      undefined,
      async () => undefined,
      false,
      true,
    );
    const github = (await f.issue()).runtimeConfig.runtimeEnv;
    const gitlab = (await f.issueGitLab()).runtimeEnv;
    for (const env of [github, gitlab]) {
      expect(
        JSON.parse(env[reviewRunV4ModelDispatchCapabilitiesRuntimeEnvKey]!),
      ).toEqual(f.snapshot.modelDispatchCapabilities);
      expect(env).not.toHaveProperty(relatedTargetRequiredRuntimeEnvKey);
    }
    const legacy = fixture();
    expect((await legacy.issue()).runtimeConfig.runtimeEnv).not.toHaveProperty(
      reviewRunV4ModelDispatchCapabilitiesRuntimeEnvKey,
    );
  });

  it("passes an attested related-target capability only through the GitLab configuration", async () => {
    const capability = {
      ...relatedTargetContextExtensionV1,
      schemaDigest: reviewActionV2PublishedSchemaDigest,
      producerReleaseId: "release-1",
      binarySha256: "a".repeat(64),
    };
    const read = vi.fn(async () => capability);
    const f = fixture(
      1,
      false,
      "openrouter-openai-responses-apikey-v1",
      "owner/repo",
      "456",
      read,
      true,
    );
    const gitlab = await f.issueGitLab();
    expect(
      JSON.parse(gitlab.runtimeEnv[relatedTargetCapabilityRuntimeEnvKey]!),
    ).toEqual(capability);
    expect(read).toHaveBeenCalledOnce();
    expect((await f.issue()).runtimeConfig.runtimeEnv).not.toHaveProperty(
      relatedTargetCapabilityRuntimeEnvKey,
    );
    expect(gitlab.runtimeEnv[relatedTargetRequiredRuntimeEnvKey]).toBe("1");
  });

  it("requires an attested capability when recurrence protection is required", async () => {
    const capability = {
      ...relatedTargetContextExtensionV1,
      schemaDigest: reviewActionV2PublishedSchemaDigest,
      producerReleaseId: "release-1",
      binarySha256: "a".repeat(64),
    };
    const make = (
      reader?: ReturnType<typeof createRelatedTargetCapabilityReader>,
    ) =>
      fixture(
        1,
        false,
        "openrouter-openai-responses-apikey-v1",
        "owner/repo",
        "456",
        reader,
        true,
      );
    const accepted = make(async () => capability);
    const mismatchedRoute = {
      ...accepted.snapshot,
      lifecycleVerificationCapability: {
        ...accepted.snapshot.lifecycleVerificationCapability!,
        routeIdentityHash: "f".repeat(64),
      },
    };
    expect(() =>
      parseReviewRunRuntimeSnapshot(canonicalJson(mismatchedRoute)),
    ).toThrow();
    const gitlab = await accepted.issueGitLab();
    expect(gitlab.runtimeEnv[relatedTargetRequiredRuntimeEnvKey]).toBe("1");
    expect(
      JSON.parse(gitlab.runtimeEnv[relatedTargetCapabilityRuntimeEnvKey]!),
    ).toEqual(capability);
    const fetched = await fetchGitLabReviewRuntimeConfig({
      apiUrl: "https://reviewrouter.example",
      authorizationToken: "verified-parent-token",
      fetchImpl: async () => new Response(JSON.stringify(gitlab)),
    });
    expect(fetched.runtimeEnv[relatedTargetRequiredRuntimeEnvKey]).toBe("1");
    expect(fetched.runtimeEnv[relatedTargetCapabilityRuntimeEnvKey]).toBe(
      gitlab.runtimeEnv[relatedTargetCapabilityRuntimeEnvKey],
    );
    expect(
      JSON.parse(
        fetched.runtimeEnv[reviewRunV4ModelDispatchCapabilitiesRuntimeEnvKey]!,
      ),
    ).toEqual(accepted.snapshot.modelDispatchCapabilities);
    expect(
      (await accepted.issue()).runtimeConfig.runtimeEnv,
    ).not.toHaveProperty(relatedTargetRequiredRuntimeEnvKey);
    await expect(make().issueGitLab()).rejects.toThrow("checkout_unavailable");
    await expect(make(async () => undefined).issueGitLab()).rejects.toThrow(
      "checkout_unavailable",
    );
    const missingDispatchMap = fixture(
      1,
      false,
      "openrouter-openai-responses-apikey-v1",
      "owner/repo",
      "456",
      async () => capability,
      true,
      false,
    );
    await expect(missingDispatchMap.issueGitLab()).rejects.toThrow(
      "checkout_unavailable",
    );
    const missingLifecycle = fixture(
      1,
      false,
      "openrouter-openai-responses-apikey-v1",
      "owner/repo",
      "456",
      async () => capability,
      true,
      true,
      false,
    );
    await expect(missingLifecycle.issueGitLab()).rejects.toThrow(
      "checkout_unavailable",
    );
    const capabilityWithoutRequirement = fixture(
      1,
      false,
      "openrouter-openai-responses-apikey-v1",
      "owner/repo",
      "456",
      async () => capability,
    );
    await expect(capabilityWithoutRequirement.issueGitLab()).rejects.toThrow(
      "checkout_unavailable",
    );
    const inconsistentRelease = fixture(
      1,
      false,
      "openrouter-openai-responses-apikey-v1",
      "owner/repo",
      "456",
      async () => capability,
      false,
    );
    await expect(inconsistentRelease.issueGitLab()).rejects.toThrow(
      "checkout_unavailable",
    );
    const legacyRelease = fixture(
      1,
      false,
      "openrouter-openai-responses-apikey-v1",
      "owner/repo",
      "456",
      async () => undefined,
      false,
    );
    expect((await legacyRelease.issueGitLab()).runtimeEnv).not.toHaveProperty(
      relatedTargetRequiredRuntimeEnvKey,
    );
  });

  it("returns every admitted dispatch lane for a required multi-reviewer run", async () => {
    const capability = {
      version: 2 as const,
      lanes: [0, 1].map((index) => ({
        providerVoteIdentityHash: String(index).padStart(64, "0"),
        ...relatedTargetContextExtensionV1,
        schemaDigest: reviewActionV2PublishedSchemaDigest,
        producerReleaseId: "release-1",
        binarySha256: "a".repeat(64),
      })),
    };
    const f = fixture(
      2,
      false,
      "openrouter-openai-responses-apikey-v1",
      "owner/repo",
      "456",
      async () => capability,
      true,
    );
    const issued = await f.issueGitLab();
    const parsed = await fetchGitLabReviewRuntimeConfig({
      apiUrl: "https://reviewrouter.example",
      authorizationToken: "verified-parent-token",
      fetchImpl: async () => new Response(JSON.stringify(issued)),
    });
    expect(
      JSON.parse(
        parsed.runtimeEnv[reviewRunV4ModelDispatchCapabilitiesRuntimeEnvKey]!,
      ),
    ).toEqual(f.snapshot.modelDispatchCapabilities);
    expect(
      JSON.parse(parsed.runtimeEnv[relatedTargetCapabilityRuntimeEnvKey]!),
    ).toEqual(capability);
  });

  it("preserves the qualified mixed capability through GitLab runtime fetch", async () => {
    const capability = {
      version: 3 as const,
      schemaDigest: reviewActionV2PublishedSchemaDigest,
      producerReleaseId: "release-1",
      lanes: [
        {
          providerVoteIdentityHash: "0".repeat(64),
          agentKind: "ocr" as const,
          profileRef: "ocr-qualified",
          packageVersion: "1.13.1-rr.7",
          binarySha256: "a".repeat(64),
          capabilityContract: "ocr-related-target.v1" as const,
          capabilityDigest: "b".repeat(64),
          manifestVersion: 2 as const,
          manifestExtensionId: relatedTargetContextExtensionV1.extensionId,
          manifestCanonicalizerDigest:
            relatedTargetContextExtensionV1.canonicalizerDigest,
        },
        {
          providerVoteIdentityHash: "0".repeat(63) + "1",
          agentKind: "codex" as const,
          profileRef: "codex-default",
          packageVersion: "0.147.0",
          binarySha256: "c".repeat(64),
          capabilityContract: "codex-related-target.v1" as const,
          capabilityDigest: "d".repeat(64),
          manifestVersion: 3 as const,
          manifestExtensionId: relatedTargetCodexContextExtensionV1.extensionId,
          manifestCanonicalizerDigest:
            relatedTargetCodexContextExtensionV1.canonicalizerDigest,
        },
      ],
    };
    const f = fixture(
      2,
      false,
      "openrouter-openai-responses-apikey-v1",
      "owner/repo",
      "456",
      async () => capability,
      true,
    );
    const issued = await f.issueGitLab();
    const fetched = await fetchGitLabReviewRuntimeConfig({
      apiUrl: "https://reviewrouter.example",
      authorizationToken: "verified-parent-token",
      fetchImpl: async () => new Response(JSON.stringify(issued)),
    });
    expect(
      JSON.parse(fetched.runtimeEnv[relatedTargetCapabilityRuntimeEnvKey]!),
    ).toEqual(capability);
    expect(
      JSON.parse(
        fetched.runtimeEnv[reviewRunV4ModelDispatchCapabilitiesRuntimeEnvKey]!,
      ),
    ).toEqual(f.snapshot.modelDispatchCapabilities);
  });

  it("refuses GitLab configuration when repository identity changes during issuance", async () => {
    const f = fixture();
    f.gitlabRepository
      .mockResolvedValueOnce({
        projectId: "456",
        repositoryConnectionId: "repository-1",
        scmRepositoryIdentityId: "scm-1",
      })
      .mockResolvedValueOnce({
        projectId: "457",
        repositoryConnectionId: "repository-1",
        scmRepositoryIdentityId: "scm-1",
      });
    await expect(f.issueGitLab()).rejects.toThrow("authorization_denied");
  });

  it("refuses GitLab configuration after authority is revoked", async () => {
    const f = fixture();
    f.revokeParent();
    await expect(f.issueGitLab()).rejects.toThrow("authorization_denied");
  });
  it("refuses GitLab configuration when authority is revoked during model settings discovery", async () => {
    const f = fixture();
    const settings = f.settings.getMockImplementation()!;
    f.settings.mockImplementationOnce(async (input) => {
      const result = await settings(input);
      f.revokeParent();
      return result;
    });
    await expect(f.issueGitLab()).rejects.toThrow("authorization_denied");
    expect(f.issuer).not.toHaveBeenCalled();
  });
  it("keeps the admitted snapshot on both SCMs after the current default changes", async () => {
    const f = fixture();
    const before = await f.issueGitLab();
    f.configuration.providers.reverse();
    expect(await f.issueGitLab()).toEqual(before);
    expect((await f.issue()).runtimeConfig).toEqual(before);
    expect(Object.keys(before).sort()).toEqual([
      "configVersion",
      "protocolVersion",
      "runtimeEnv",
    ]);
  });
  it("exports each authorized profile by exact reviewer despite later config and environment changes", async () => {
    const profiles = [
      "openrouter-openai-responses-apikey-v1",
      "openai-codex-oauth-responses-v1",
    ];
    const f = fixture(2, false, profiles);
    // Saved configuration can change after authorization; checkout uses its snapshot.
    f.configuration.providers.reverse();
    vi.stubEnv(
      "REVIEW_ROUTER_GATEWAY_PROFILE_REF",
      "unrelated-current-profile",
    );
    vi.stubEnv(
      "REVIEW_ROUTER_GATEWAY_REVIEWER_PROFILES_JSON",
      '{"reviewer-0":"unrelated-current-profile"}',
    );
    try {
      const result = await f.issue();
      const env = result.runtimeConfig.runtimeEnv;
      expect(
        JSON.parse(env.REVIEW_ROUTER_GATEWAY_REVIEWER_PROFILES_JSON!),
      ).toEqual({
        "reviewer-0": profiles[0],
        "reviewer-1": profiles[1],
      });
      expect(env).not.toHaveProperty("REVIEW_ROUTER_GATEWAY_PROFILE_REF");
      // Existing clients still receive strings and the unchanged strict reviewer plan.
      expect(
        Object.values(env).every((value) => typeof value === "string"),
      ).toBe(true);
      const plan = parseReviewReviewerPlan(
        JSON.parse(env[reviewerPlanContract.runtimeEnvKey]!),
      );
      expect(plan.reviewers.map((reviewer) => reviewer.reviewerId)).toEqual([
        "reviewer-0",
        "reviewer-1",
      ]);
      expect(
        plan.reviewers.every((reviewer) => !("gatewayProfileRef" in reviewer)),
      ).toBe(true);
      expect(JSON.stringify(result)).not.toContain("private-account");
      expect(JSON.stringify(result)).not.toContain("private-connection");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("exports the captured legacy profile without inventing a reviewer map", async () => {
    const f = fixture(1);
    const {
      primaryReviewerId: _primary,
      maxParallelReviewers: _parallel,
      inlineMinAgreement: _agreement,
      reviewers,
      allocations,
      ...common
    } = f.snapshot;
    const { allocationId: _allocation, ...gateway } = allocations[0]!;
    void _primary;
    void _parallel;
    void _agreement;
    void _allocation;
    const legacy = {
      ...common,
      snapshotVersion: 3,
      agent: reviewers[0]!.agentProfile,
      agentProfileDigest: reviewers[0]!.agentProfileDigest,
      gateway: { ...gateway, providerIndex: 0 },
    };
    Object.assign(f.authorization, {
      runtimeSnapshotCanonicalJson: canonicalJson(legacy),
    });
    f.settings.mockResolvedValue({
      authorizationEpoch: 7,
      settings: undefined,
    });
    f.configuration.providers[0]!.gatewayProfileRef =
      "unrelated-current-profile";
    const result = await f.issue();
    expect(
      result.runtimeConfig.runtimeEnv.REVIEW_ROUTER_GATEWAY_PROFILE_REF,
    ).toBe("openrouter-openai-responses-apikey-v1");
    expect(result.runtimeConfig.runtimeEnv).not.toHaveProperty(
      "REVIEW_ROUTER_GATEWAY_REVIEWER_PROFILES_JSON",
    );
    expect(result.runtimeConfig.runtimeEnv).not.toHaveProperty(
      reviewerPlanContract.runtimeEnvKey,
    );
  });

  it("reads each captured model by exact reviewer and shares one SCM checkout", async () => {
    const f = fixture();
    const result = await f.issue();
    const plan = parseReviewReviewerPlan(
      JSON.parse(
        result.runtimeConfig.runtimeEnv[reviewerPlanContract.runtimeEnvKey]!,
      ),
    );
    expect(f.settings.mock.calls.map(([input]) => input.reviewerId)).toEqual([
      "reviewer-0",
      "reviewer-1",
    ]);
    expect(
      plan.reviewers.map((row) => [
        row.requestedModel,
        row.reasoningEffort,
        row.modelSettings?.model,
      ]),
    ).toEqual([
      ["openai/qualified-model-0", "high", "openai/qualified-model-0"],
      ["openai/qualified-model-1", "medium", "openai/qualified-model-1"],
    ]);
    expect(f.issuer).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain("private-account");
    expect(JSON.stringify(result)).not.toContain("private-connection");
    expect(result.runtimeConfig.runtimeEnv).not.toHaveProperty(
      "REVIEW_ROUTER_GATEWAY_MODEL_SETTINGS_JSON",
    );
  });

  it.each([0, 1])(
    "allows an authorized customer repository with NVIDIA reviewer %i",
    async (nvidiaIndex) => {
      const profiles = [
        "openrouter-openai-responses-apikey-v1",
        "openrouter-openai-responses-apikey-v1",
      ];
      profiles[nvidiaIndex] = "nvidia-build-chat-apikey-v1";
      const f = fixture(2, false, profiles, "customer/private-source");
      const result = await f.issue();
      expect(result.repository).toBe("customer/private-source");
      expect(f.issuer).toHaveBeenCalledExactlyOnceWith({
        githubInstallationId: "123",
        githubRepositoryId: "456",
        repositoryFullName: "customer/private-source",
      });
      expect(
        JSON.parse(
          result.runtimeConfig.runtimeEnv
            .REVIEW_ROUTER_GATEWAY_REVIEWER_PROFILES_JSON!,
        ),
      ).toEqual({ "reviewer-0": profiles[0], "reviewer-1": profiles[1] });
      expect(JSON.stringify(result)).not.toContain("private-account");
    },
  );

  it.each(["missing repository", "foreign authority", "stale allocation"])(
    "refuses NVIDIA checkout with %s before issuing an SCM token",
    async (failure) => {
      const f = fixture(
        1,
        false,
        "nvidia-build-chat-apikey-v1",
        "customer/private-source",
      );
      if (failure === "missing repository")
        f.repository.mockResolvedValue(null);
      if (failure === "foreign authority") f.revokeParent();
      if (failure === "stale allocation") {
        const snapshot = JSON.parse(
          f.authorization.runtimeSnapshotCanonicalJson!,
        );
        snapshot.allocations[0].bindingId = "foreign-binding";
        Object.assign(f.authorization, {
          runtimeSnapshotCanonicalJson: canonicalJson(snapshot),
        });
      }
      await expect(f.issue()).rejects.toThrow();
      expect(f.issuer).not.toHaveBeenCalled();
    },
  );

  it("retains failed allocation coverage and exports a healthy sibling", async () => {
    const f = fixture();
    f.deniedAllocations.add("allocation-0");
    const result = await f.issue();
    const plan = parseReviewReviewerPlan(
      JSON.parse(
        result.runtimeConfig.runtimeEnv[reviewerPlanContract.runtimeEnvKey]!,
      ),
    );
    expect(plan.reviewers).toHaveLength(2);
    expect(plan.reviewers[0]).toMatchObject({
      required: true,
      unavailableReason: "allocation_unavailable",
    });
    expect(plan.reviewers[0]).not.toHaveProperty("modelSettings");
    expect(plan.reviewers[1]).not.toHaveProperty("unavailableReason");
    expect(plan.reviewers[1]?.modelSettings?.model).toBe(
      "openai/qualified-model-1",
    );
    expect(f.settings).toHaveBeenCalledTimes(1);
  });

  it("keeps a catalog error local while retaining the selected global agreement", async () => {
    const f = fixture();
    f.settings.mockRejectedValueOnce(
      new Error("synthetic_catalog_unavailable"),
    );
    const result = await f.issue();
    const plan = parseReviewReviewerPlan(
      JSON.parse(
        result.runtimeConfig.runtimeEnv[reviewerPlanContract.runtimeEnvKey]!,
      ),
    );
    expect(plan.inlineMinAgreement).toBe(2);
    expect(plan.reviewers[0]?.unavailableReason).toBe(
      "model_settings_unavailable",
    );
    expect(plan.reviewers[1]).not.toHaveProperty("unavailableReason");
  });

  it("invalidates every member of a shared allowance on an epoch mismatch", async () => {
    const f = fixture(2, true);
    const original = f.settings.getMockImplementation()!;
    f.settings.mockImplementation(async (input) => ({
      ...(await original(input)),
      authorizationEpoch: input.reviewerId === "reviewer-1" ? 8 : 7,
    }));
    const result = await f.issue();
    const plan = parseReviewReviewerPlan(
      JSON.parse(
        result.runtimeConfig.runtimeEnv[reviewerPlanContract.runtimeEnvKey]!,
      ),
    );
    expect(plan.concurrencyGroups).toEqual([
      { concurrencyGroupId: "allocation-0", maxParallel: 1 },
    ]);
    expect(
      plan.reviewers.every(
        (row) =>
          row.unavailableReason === "allocation_unavailable" &&
          row.modelSettings === undefined,
      ),
    ).toBe(true);
  });

  it("still denies the entire checkout when parent authority is lost", async () => {
    const f = fixture();
    const original = f.settings.getMockImplementation()!;
    f.settings.mockImplementation(async (input) => {
      f.revokeParent();
      return original(input);
    });
    await expect(f.issue()).rejects.toThrow("authorization_denied");
    expect(f.issuer).not.toHaveBeenCalled();
  });

  it("bounds the complete encoded sixteen-reviewer response including the maximum SCM token", async () => {
    const f = fixture(16);
    const result = await f.issue();
    const encoded = JSON.stringify(result);
    const plan = parseReviewReviewerPlan(
      JSON.parse(
        result.runtimeConfig.runtimeEnv[reviewerPlanContract.runtimeEnvKey]!,
      ),
    );
    expect(plan.reviewers).toHaveLength(16);
    expect(Buffer.byteLength(encoded)).toBeLessThanOrEqual(131_072);
    expect(result.token).toHaveLength(16_384);
  });
});
