import { describe, expect, it } from "vitest";
import {
  findingPairPlanContract,
  findingPairPlanDescriptorDigest,
} from "@reviewrouter/shared";
import {
  canonicalJson,
  createReviewRunRuntimeSnapshotV6,
  parseReviewRunRuntimeSnapshot,
} from "@reviewrouter/features-review-run-control";
import {
  findingPairRequestedRouteHash,
  findingPairSnapshotMatchesProfile,
  reviewGatewayReviewerRequestedRouteHashV2,
} from "./review-finding-pair-capability";

describe("finding pair admission profile", () => {
  it("requires the attested policy, schema, descriptor, and requested route", () => {
    const agentProfile = {
      profileRef: "codex-approved",
      agentKind: "codex",
      binarySha256: "a".repeat(64),
      packageVersion: "1.2.3",
      modelTransports: ["account_gateway"],
      contextGateway: true,
      cancellation: true,
    };
    const allocation = {
      allocationId: "allocation",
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
      limits: {
        requests: 8,
        concurrency: 1,
        requestBytes: 16384,
        outputBytes: 16384,
        tokens: 1024,
      },
    };
    const raw = {
      snapshotVersion: 4,
      configurationSource: "workspace",
      configurationVersion: 1,
      workspaceConfigurationVersion: 1,
      repositoryConfigurationVersion: null,
      effectivePolicyDigest: `sha256:${"c".repeat(64)}`,
      producer: {
        producerReleaseId: "producer",
        actionCommitSha: "d".repeat(40),
        runtimeCommitSha: "e".repeat(40),
      },
      configurationCanonicalJson: canonicalJson({
        schemaVersion: 3,
        providers: [
          {
            authMode: "codex_account_gateway",
            gatewayBindingId: "binding",
            gatewayProfileRef: "profile",
            model: "model",
            reasoningEffort: "high",
            agenticContext: true,
            fastMode: false,
          },
        ],
      }),
      deadline: "2026-10-29T00:00:00.000Z",
      primaryReviewerId: "reviewer",
      maxParallelReviewers: 1,
      inlineMinAgreement: 1,
      reviewers: [
        {
          reviewerId: "reviewer",
          providerIndex: 0,
          providerVoteIdentityHash: "0".repeat(64),
          required: true,
          transport: { kind: "account_gateway", allocationId: "allocation" },
          requestedModel: "model",
          reasoningEffort: "high",
          agenticContext: true,
          fastMode: false,
          agentProfile,
          agentProfileDigest: "b".repeat(64),
          concurrencyGroupId: "allocation",
          investigationGrant: null,
        },
      ],
      allocations: [allocation],
    };
    const base = parseReviewRunRuntimeSnapshot(canonicalJson(raw));
    if (!base || base.snapshotVersion !== 4) throw new Error("v4 required");
    const singleCanonical = canonicalJson(base);
    const singleV1 = findingPairRequestedRouteHash(singleCanonical);
    const multi = structuredClone(raw);
    multi.maxParallelReviewers = 2;
    multi.reviewers.push({
      ...multi.reviewers[0]!,
      reviewerId: "reviewer-2",
      providerIndex: 1,
      providerVoteIdentityHash: "1".repeat(64),
      requestedModel: "model-2",
      transport: { ...multi.reviewers[0]!.transport },
    });
    const config = JSON.parse(multi.configurationCanonicalJson);
    config.providers.push({ ...config.providers[0], model: "model-2" });
    multi.configurationCanonicalJson = canonicalJson(config);
    const shared = canonicalJson(multi);
    const firstRoute = reviewGatewayReviewerRequestedRouteHashV2(
      shared,
      "reviewer",
    );
    const secondRoute = reviewGatewayReviewerRequestedRouteHashV2(
      shared,
      "reviewer-2",
    );
    expect(firstRoute).toMatch(/^[a-f0-9]{64}$/);
    expect(secondRoute).not.toBe(firstRoute);
    expect(reviewGatewayReviewerRequestedRouteHashV2(shared, "reviewer")).toBe(
      firstRoute,
    );
    expect(() =>
      reviewGatewayReviewerRequestedRouteHashV2(shared, "missing"),
    ).toThrow();
    expect(() =>
      reviewGatewayReviewerRequestedRouteHashV2(` ${shared}`, "reviewer"),
    ).toThrow();
    expect(findingPairRequestedRouteHash(singleCanonical)).toBe(singleV1);
    multi.allocations.push({
      ...allocation,
      allocationId: "allocation-2",
      bindingId: "binding-2",
      connectionId: "connection-2",
      policySubject: "binding-2",
    });
    multi.reviewers[1]!.transport.allocationId = "allocation-2";
    multi.reviewers[1]!.concurrencyGroupId = "allocation-2";
    config.providers[1].gatewayBindingId = "binding-2";
    multi.configurationCanonicalJson = canonicalJson(config);
    expect(
      reviewGatewayReviewerRequestedRouteHashV2(
        canonicalJson(multi),
        "reviewer-2",
      ),
    ).not.toBe(secondRoute);
    const profile = {
      extensionId: findingPairPlanContract.extensionId,
      descriptorDigest: findingPairPlanDescriptorDigest,
      policyDigest: "b".repeat(64),
      outputSchemaDigest: "c".repeat(64),
    };
    const capability = {
      ...profile,
      version: 1,
      executor: findingPairPlanContract.executor,
      providerIndex: 0,
      providerKind: "codex",
      providerVoteIdentityHash: "0".repeat(64),
      model: "model",
      modelTransport: "account_gateway",
      protocol: "openai-responses",
      routeIdentityHash: findingPairRequestedRouteHash(canonicalJson(base)),
      maxDispatches: 1,
      attemptBudget: 1,
      maxPairs: 2,
      maxPromptBytes: 8192,
      maxResponseBytes: 8192,
      maxOutputTokens: 1024,
      deadlineMs: 10000,
      promptVersion: findingPairPlanContract.promptVersion,
    };
    const snapshot = canonicalJson(
      createReviewRunRuntimeSnapshotV6(base, capability),
    );
    expect(findingPairSnapshotMatchesProfile(snapshot, profile)).toBe(true);
    for (const altered of [
      null,
      { ...profile, policyDigest: "d".repeat(64) },
      { ...profile, outputSchemaDigest: "d".repeat(64) },
      { ...profile, descriptorDigest: "d".repeat(64) },
    ])
      expect(findingPairSnapshotMatchesProfile(snapshot, altered)).toBe(false);
    const wrongRoute = canonicalJson(
      createReviewRunRuntimeSnapshotV6(base, {
        ...capability,
        routeIdentityHash: "f".repeat(64),
      }),
    );
    expect(findingPairSnapshotMatchesProfile(wrongRoute, profile)).toBe(false);
    expect(
      findingPairSnapshotMatchesProfile(
        canonicalJson(createReviewRunRuntimeSnapshotV6(base)),
        profile,
      ),
    ).toBe(false);
  });
});
