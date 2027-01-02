import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  findingPairPlanContract,
  findingPairPlanDescriptorDigest,
  findingPairRequestPolicyDigestV1,
  findingPairResponseSchemaDigestV1,
  findingPairRoutePolicyDigestV1,
  findingPairRoutePolicyBytesV1,
} from "@reviewrouter/shared";
import { canonicalJson } from "../domain/review-run-control-types";
import { parseProducerFindingPairProfile } from "../domain/producer-release";
import {
  createReviewRunRuntimeSnapshotV6,
  parseReviewRunAdmissionSnapshot,
  isStagedReviewRunSnapshot,
} from "../domain/review-run-runtime-snapshot-v6";
import {
  createReviewRunRuntimeSnapshotV7,
  parseReviewRunRuntimeSnapshotV7,
} from "../domain/review-run-runtime-snapshot-v7";
import {
  canonicalReviewRunReviewerIdentity,
  canonicalReviewRunReviewerVoteIdentity,
} from "../domain/review-run-reviewer-identity";
import {
  buildReviewRunReviewerPlan,
  getReviewRunReviewer,
  getPrimaryReviewRunReviewer,
  getReviewRunGatewayAllocation,
  parseReviewRunRuntimeSnapshot,
} from "../domain/review-run-runtime-snapshot";

function fixture(count = 2) {
  const agentProfile = {
    profileRef: "codex-approved",
    agentKind: "codex",
    binarySha256: "a".repeat(64),
    packageVersion: "1.2.3",
    modelTransports: ["account_gateway"],
    contextGateway: true,
    cancellation: true,
  };
  const reviewers = Array.from({ length: count }, (_, providerIndex) => ({
    reviewerId: `reviewer-${providerIndex}`,
    providerIndex,
    providerVoteIdentityHash: providerIndex.toString(16).padStart(64, "0"),
    required: true,
    transport: { kind: "account_gateway", allocationId: "allocation-0" },
    requestedModel: `model-${providerIndex}`,
    reasoningEffort: "high",
    agenticContext: true,
    fastMode: false,
    agentProfile,
    agentProfileDigest: "b".repeat(64),
    concurrencyGroupId: "allocation-0",
    investigationGrant: null,
  }));
  return {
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
      providers: reviewers.map((reviewer) => ({
        authMode: "codex_account_gateway",
        gatewayBindingId: "binding",
        gatewayProfileRef: "profile",
        model: reviewer.requestedModel,
        reasoningEffort: "high",
        agenticContext: true,
        fastMode: false,
      })),
    }),
    deadline: "2026-10-29T00:00:00.000Z",
    primaryReviewerId: "reviewer-0",
    maxParallelReviewers: count,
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
}

describe("private runtime snapshot v4", () => {
  it("binds each optional dispatch capability to the exact reviewer and allocation", () => {
    const base = fixture();
    const capability = (providerIndex: number) => ({
      extensionId: "review-model-dispatch.v2",
      version: 2,
      routeIdentityHash: providerIndex.toString(16).padStart(64, "0"),
      transport: "account_gateway",
      wireProtocol: "openai-responses",
      outputTokenLimit: "upstream_request",
      providerIndex,
      model: `model-${providerIndex}`,
      deadline: base.deadline,
      maxRequests: 8,
      maxConcurrentRequests: 1,
      maxRequestBytes: 16384,
      maxResponseBytes: 16384,
      maxOutputTokens: 500,
    });
    const modelDispatchCapabilities = {
      "reviewer-0": capability(0),
      "reviewer-1": capability(1),
    };
    const valid = { ...base, modelDispatchCapabilities };
    expect(parseReviewRunRuntimeSnapshot(canonicalJson(valid))).toMatchObject({
      modelDispatchCapabilities,
    });
    expect(() =>
      parseReviewRunRuntimeSnapshot(
        canonicalJson({
          ...base,
          modelDispatchCapabilities: { "reviewer-0": capability(0) },
        }),
      ),
    ).toThrow();
    expect(() =>
      parseReviewRunRuntimeSnapshot(
        canonicalJson({
          ...base,
          modelDispatchCapabilities: {
            "reviewer-0": capability(1),
            "reviewer-1": capability(0),
          },
        }),
      ),
    ).toThrow();
    expect(() =>
      parseReviewRunRuntimeSnapshot(
        canonicalJson({
          ...base,
          modelDispatchCapabilities: {
            ...modelDispatchCapabilities,
            "reviewer-1": { ...capability(1), maxRequests: 9 },
          },
        }),
      ),
    ).toThrow();
    expect(
      parseReviewRunRuntimeSnapshot(canonicalJson(base)),
    ).not.toHaveProperty("modelDispatchCapabilities");
  });
  it("attests a V7 per-reviewer route without changing or activating V6", () => {
    expect(
      createHash("sha256").update(findingPairRoutePolicyBytesV1).digest("hex"),
    ).toBe(findingPairRoutePolicyDigestV1);
    const base = parseReviewRunRuntimeSnapshot(canonicalJson(fixture()));
    if (!base || base.snapshotVersion !== 4) throw new Error("v4 required");
    const capability = {
      extensionId: findingPairPlanContract.extensionId,
      version: 1,
      descriptorDigest: findingPairPlanDescriptorDigest,
      executor: findingPairPlanContract.executor,
      providerIndex: 0,
      providerKind: "codex",
      providerVoteIdentityHash: "0".repeat(64),
      model: "model-0",
      modelTransport: "account_gateway",
      protocol: "openai-responses",
      routeIdentityHash: "a".repeat(64),
      maxDispatches: 1,
      attemptBudget: 1,
      maxPairs: 2,
      maxPromptBytes: 8192,
      maxResponseBytes: 8192,
      maxOutputTokens: 500,
      deadlineMs: 10000,
      promptVersion: findingPairPlanContract.promptVersion,
      policyDigest: findingPairRequestPolicyDigestV1,
      outputSchemaDigest: findingPairResponseSchemaDigestV1,
    };
    const v6 = createReviewRunRuntimeSnapshotV6(base, capability);
    const oldBytes = canonicalJson(v6);
    const profile = {
      extensionId: findingPairPlanContract.extensionId,
      descriptorDigest: findingPairPlanDescriptorDigest,
      policyDigest: findingPairRequestPolicyDigestV1,
      outputSchemaDigest: findingPairResponseSchemaDigestV1,
      routePolicyVersion: 1,
      routePolicyDigest: findingPairRoutePolicyDigestV1,
    };
    const v7 = createReviewRunRuntimeSnapshotV7(oldBytes, profile);
    expect(v7.reviewerRoutes).toHaveLength(2);
    expect(v7.reviewerRoutes.map((route) => route.normalization)).toEqual([
      "gateway-responses-v1",
      "gateway-responses-v1",
    ]);
    expect(parseReviewRunRuntimeSnapshotV7(canonicalJson(v7))).toEqual(v7);
    expect(isStagedReviewRunSnapshot(canonicalJson(v7))).toBe(true);
    expect(() => parseReviewRunRuntimeSnapshot(canonicalJson(v7))).toThrow();
    expect(parseReviewRunAdmissionSnapshot(oldBytes)).toEqual(base);
    expect(canonicalJson(v6)).toBe(oldBytes);
    const {
      routePolicyVersion: _v,
      routePolicyDigest: _d,
      ...oldProfile
    } = profile;
    void _v;
    void _d;
    // The previous deployed reader requires exactly these four keys. Deploy
    // all readers before writing a route-attested profile to shared storage.
    const acceptedByPreviousReader = (value: object) =>
      Object.keys(value).sort().join(",") ===
      "descriptorDigest,extensionId,outputSchemaDigest,policyDigest";
    expect(acceptedByPreviousReader(oldProfile)).toBe(true);
    expect(acceptedByPreviousReader(profile)).toBe(false);
    expect(parseProducerFindingPairProfile(oldProfile)).toEqual(oldProfile);
    expect(parseProducerFindingPairProfile(profile)).toEqual(profile);
    expect(() =>
      parseProducerFindingPairProfile({ ...oldProfile, routePolicyVersion: 1 }),
    ).toThrow();
    expect(() =>
      createReviewRunRuntimeSnapshotV7(oldBytes, oldProfile),
    ).toThrow("gateway_v7_snapshot_invalid");
    expect(() =>
      createReviewRunRuntimeSnapshotV7(oldBytes, {
        ...profile,
        routePolicyDigest: "b".repeat(64),
      }),
    ).toThrow();
    const forged = structuredClone(v7);
    (forged.reviewerRoutes[0] as { normalization: string }).normalization =
      "codex-subscription-v1";
    expect(() =>
      parseReviewRunRuntimeSnapshotV7(canonicalJson(forged)),
    ).toThrow("gateway_v7_snapshot_invalid");
  });

  it("binds a V6 capability to the primary reviewer and allocation bounds", () => {
    const base = parseReviewRunRuntimeSnapshot(canonicalJson(fixture()));
    if (!base || base.snapshotVersion !== 4) throw new Error("v4 required");
    const capability = {
      extensionId: findingPairPlanContract.extensionId,
      version: 1,
      descriptorDigest: findingPairPlanDescriptorDigest,
      executor: findingPairPlanContract.executor,
      providerIndex: 0,
      providerKind: "codex",
      providerVoteIdentityHash: "0".repeat(64),
      model: "model-0",
      modelTransport: "account_gateway",
      protocol: "openai-responses",
      routeIdentityHash: "a".repeat(64),
      maxDispatches: 1,
      attemptBudget: 1,
      maxPairs: 2,
      maxPromptBytes: 8192,
      maxResponseBytes: 8192,
      maxOutputTokens: 500,
      deadlineMs: 10000,
      promptVersion: findingPairPlanContract.promptVersion,
      policyDigest: "b".repeat(64),
      outputSchemaDigest: "c".repeat(64),
    };
    const snapshot = createReviewRunRuntimeSnapshotV6(base, capability);
    expect(parseReviewRunAdmissionSnapshot(canonicalJson(snapshot))).toEqual(
      base,
    );
    const { nonPairMaxRequests, ...legacy } = snapshot;
    expect(() =>
      parseReviewRunAdmissionSnapshot(
        canonicalJson({
          ...legacy,
          discoveryMaxRequests: nonPairMaxRequests,
        }),
      ),
    ).toThrow();
    for (const changed of [
      { ...capability, providerIndex: 1 },
      { ...capability, providerVoteIdentityHash: "f".repeat(64) },
      { ...capability, model: "other" },
      { ...capability, maxPromptBytes: 16385 },
      { ...capability, maxResponseBytes: 16385 },
      { ...capability, maxOutputTokens: 501 },
    ])
      expect(() => createReviewRunRuntimeSnapshotV6(base, changed)).toThrow();
    expect(() =>
      parseReviewRunAdmissionSnapshot(
        canonicalJson({
          ...snapshot,
          pairCapability: { ...capability, policyDigest: 42 },
        }),
      ),
    ).toThrow();
  });
  it("admits a strictly bounded V6 envelope only through the admission parser", () => {
    const base = parseReviewRunRuntimeSnapshot(canonicalJson(fixture()));
    if (!base || base.snapshotVersion !== 4) throw new Error("v4 required");
    const v6 = createReviewRunRuntimeSnapshotV6(base);
    expect(v6.totalRequests).toBe(8);
    expect(v6.nonPairMaxRequests).toBe(7);
    expect(v6.pairMaxRequests).toBe(1);
    expect(parseReviewRunAdmissionSnapshot(canonicalJson(v6))).toEqual(base);
    const { nonPairMaxRequests, ...legacy } = v6;
    expect(
      parseReviewRunAdmissionSnapshot(
        canonicalJson({ ...legacy, discoveryMaxRequests: nonPairMaxRequests }),
      ),
    ).toEqual(base);
    expect(() =>
      parseReviewRunAdmissionSnapshot(
        canonicalJson({ ...v6, discoveryMaxRequests: nonPairMaxRequests }),
      ),
    ).toThrow();
    expect(() => parseReviewRunRuntimeSnapshot(canonicalJson(v6))).toThrow();
    for (const changed of [
      { ...v6, pairMaxRequests: 2 },
      { ...v6, totalRequests: 9 },
      { ...v6, allocationId: "other" },
      { ...v6, extra: true },
    ])
      expect(() =>
        parseReviewRunAdmissionSnapshot(canonicalJson(changed)),
      ).toThrow();
  });
  it("captures every exact reviewer while exporting only safe scheduling facts", () => {
    const raw = fixture();
    const parsed = parseReviewRunRuntimeSnapshot(canonicalJson(raw));
    expect(parsed).toEqual(raw);
    if (parsed?.snapshotVersion !== 4) throw new Error("v4 required");
    expect(getPrimaryReviewRunReviewer(parsed).reviewerId).toBe("reviewer-0");
    expect(getReviewRunReviewer(parsed, "reviewer-1").requestedModel).toBe(
      "model-1",
    );
    expect(
      getReviewRunGatewayAllocation(parsed, "allocation-0").limits.requests,
    ).toBe(8);
    expect(() => getReviewRunReviewer(parsed, "foreign")).toThrow();
    const safe = buildReviewRunReviewerPlan(parsed);
    expect(safe.concurrencyGroups).toEqual([
      { concurrencyGroupId: "allocation-0", maxParallel: 2 },
    ]);
    for (const field of [
      "bindingId",
      "permittedAccountRef",
      "operationId",
      "connectionId",
      "limits",
    ])
      expect(canonicalJson(safe)).not.toContain(`"${field}"`);
  });
  it("accepts sixteen maximum reviewers within the private and public bounds", () => {
    const raw = fixture(16);
    const parsed = parseReviewRunRuntimeSnapshot(canonicalJson(raw));
    expect(Buffer.byteLength(canonicalJson(parsed))).toBeLessThan(131_072);
    if (parsed?.snapshotVersion !== 4) throw new Error("v4 required");
    expect(
      Buffer.byteLength(canonicalJson(buildReviewRunReviewerPlan(parsed))),
    ).toBeLessThan(65_536);
  });
  it("rejects singular aliases, mismatched models, duplicate votes and foreign allocations", () => {
    const raw = fixture();
    for (const value of [
      { ...raw, agent: raw.reviewers[0]!.agentProfile },
      { ...raw, gateway: null },
      {
        ...raw,
        reviewers: [
          raw.reviewers[0],
          { ...raw.reviewers[1], requestedModel: "foreign" },
        ],
      },
      {
        ...raw,
        reviewers: [
          raw.reviewers[0],
          {
            ...raw.reviewers[1],
            providerVoteIdentityHash:
              raw.reviewers[0]!.providerVoteIdentityHash,
          },
        ],
      },
      {
        ...raw,
        reviewers: [
          raw.reviewers[0],
          {
            ...raw.reviewers[1],
            transport: { kind: "account_gateway", allocationId: "foreign" },
          },
        ],
      },
      {
        ...raw,
        allocations: [
          ...raw.allocations,
          { ...raw.allocations[0], allocationId: "unused" },
        ],
      },
    ])
      expect(() =>
        parseReviewRunRuntimeSnapshot(canonicalJson(value)),
      ).toThrow();
  });
  it("derives stable exact identities without settings or row-position votes", () => {
    const identity = {
      providerProfileIdentityKey: "gateway_binding:binding/profile:model",
      agentProfileRef: "codex-approved",
      agentProfileDigest: "a".repeat(64),
    };
    const hash = (value: string) =>
      createHash("sha256").update(value).digest("hex");
    const reviewerId = `rr-reviewer-${hash(canonicalReviewRunReviewerIdentity(identity))}`;
    expect(reviewerId).toBe(
      `rr-reviewer-${hash(canonicalReviewRunReviewerIdentity({ ...identity }))}`,
    );
    expect(
      canonicalReviewRunReviewerIdentity({
        ...identity,
        agentProfileRef: "ocr-approved",
      }),
    ).not.toBe(canonicalReviewRunReviewerIdentity(identity));
    expect(
      canonicalReviewRunReviewerVoteIdentity({
        reviewerId,
        providerVoteIdentityHash: "b".repeat(64),
      }),
    ).not.toBe(
      canonicalReviewRunReviewerVoteIdentity({
        reviewerId,
        providerVoteIdentityHash: "c".repeat(64),
      }),
    );
  });
});
