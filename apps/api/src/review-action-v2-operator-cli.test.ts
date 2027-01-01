import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reviewerPlanDescriptorDigest } from "@reviewrouter/shared";
import { describe, expect, it, vi } from "vitest";

// These parser/operator-policy tests must not construct production services.
vi.mock("./review-action-v2-production-composition.js", () => ({
  composeReviewActionV2ProductionRunControl: () => {
    throw new Error("production_composition_not_expected_in_cli_policy_test");
  },
}));
import { InvestigationRolloutProvider } from "@reviewrouter/features-review-investigation-operations";
import {
  ImmutableRegistryWriteStatus,
  ReviewSafetyCapability,
  ReviewSafetyControlWriteStatus,
  ReviewSafetyPolicyScope,
  ReviewSafetyRolloutMode,
  type ReviewSafetyEmergencyControl,
} from "@reviewrouter/features-review-run-control";
import {
  inspectEnvironment,
  inspectRepositoryReleaseSelection,
  inspectReleaseRegistrationEnvironment,
  parseArguments,
  parseInvestigationRolloutProvider,
  parseReviewV2ReleaseBundleCandidate,
  parseReviewV2ExpectedEmergencyVersion,
  requireConfirmation,
  reviewV2CohortEmergencyInitialization,
  reviewV2CohortOperationForCommand,
  reviewV2CohortRolloutModes,
  reviewV2GlobalEmergencyTransitionForCommand,
  reviewV2RepositoryEmergencyTransitionForCommand,
  reviewV2WorkspaceEmergencyTransitionForCommand,
  resolveImmutableRegistryProfileId,
  serializeOperatorCliJson,
  updateGlobalEmergencyControl,
  updateRepositoryEmergencyControl,
  updateWorkspaceEmergencyControl,
} from "./review-action-v2-operator-cli";

describe("review action v2 operator CLI", () => {
  it("rejects ambiguous or missing selection preflight targets before registry reads", async () => {
    const repository = {
      id: "repo",
      workspaceId: "workspace",
      scmRepositoryIdentityId: "identity",
    };
    const queries = {
      findProducerReleaseById: async () => {
        throw new Error("unexpected registry read");
      },
      findProtocolLimitsProfileById: async () => {
        throw new Error("unexpected registry read");
      },
    };
    for (const repositories of [[], [repository, repository]]) {
      await expect(
        inspectRepositoryReleaseSelection({
          repositories,
          queries,
          raw: undefined,
          actionCommitSha: "a".repeat(40),
        }),
      ).rejects.toThrow("repository_missing_or_ambiguous");
    }
  });

  it("parses commands and exact confirmation values without interpreting them", () => {
    expect(
      parseArguments([
        "mutation",
        "activate",
        "--repo",
        "777genius/agent-teams-ai",
        "--confirm",
        "777genius/agent-teams-ai",
      ]),
    ).toEqual({
      positionals: ["mutation", "activate"],
      options: {
        repo: "777genius/agent-teams-ai",
        confirm: "777genius/agent-teams-ai",
      },
    });
  });

  it("binds irreversible confirmation to the exact target", () => {
    const parsed = parseArguments([
      "release",
      "revoke",
      "--release",
      "review-action-v2-bad",
      "--confirm",
      "review-action-v2-bad",
    ]);

    expect(() =>
      requireConfirmation(parsed, "review-action-v2-bad"),
    ).not.toThrow();
    expect(() =>
      requireConfirmation(parsed, "review-action-v2-production"),
    ).toThrow("review_v2_confirmation_required:review-action-v2-production");
  });

  it("reports only missing or malformed environment variable names", () => {
    const credential = "operator-secret";
    const environment: Record<string, string | undefined> = {
      DATABASE_URL: "postgresql://example.invalid/reviewrouter",
      GITHUB_APP_ID: "123",
      GITHUB_APP_PRIVATE_KEY: "private-key",
      REVIEW_ROUTER_ACTION_OIDC_AUDIENCE: "reviewrouter",
      REVIEW_ROUTER_REVIEW_RUN_AUTHORIZATION_ACTIVE_KEY_ID: "authorization-1",
      REVIEW_ROUTER_REVIEW_RUN_AUTHORIZATION_KEYS_JSON: "[]",
      REVIEW_ROUTER_REVIEW_V2_CAPABILITY_ACTIVE_KEY_ID: "capability-1",
      REVIEW_ROUTER_REVIEW_V2_CAPABILITY_KEYS_JSON: "[]",
      REVIEW_ROUTER_REVIEW_V2_PRODUCER_RELEASE_ATTESTATIONS_JSON: "[]",
      REVIEW_ROUTER_REVIEW_V2_PROVIDER_VOTE_LANES_JSON: "not-json",
      REVIEW_ROUTER_REVIEW_V2_PROJECTION_POLICY_VERSION: "1",
      REVIEW_ROUTER_REVIEW_V2_OPERATOR_CREDENTIAL: credential,
      REVIEW_ROUTER_REVIEW_V2_OPERATOR_CREDENTIAL_SHA256: createHash("sha256")
        .update(credential, "utf8")
        .digest("hex"),
    };
    const result = inspectEnvironment(environment);

    expect(result).toEqual({
      ready: false,
      missing: [],
      invalid: ["REVIEW_ROUTER_REVIEW_V2_PROVIDER_VOTE_LANES_JSON"],
    });
    expect(JSON.stringify(result)).not.toContain(credential);
    const directory = mkdtempSync(join(tmpdir(), "producer-cli-"));
    try {
      const keyPath = join(directory, "key.pem");
      writeFileSync(keyPath, "private-file-marker");
      delete environment.GITHUB_APP_PRIVATE_KEY;
      environment.GITHUB_APP_PRIVATE_KEY_FILE = keyPath;
      expect(inspectEnvironment(environment).missing).not.toContain(
        "GITHUB_APP_PRIVATE_KEY",
      );
      expect(JSON.stringify(inspectEnvironment(environment))).not.toContain(
        "private-file-marker",
      );
      environment.GITHUB_APP_PRIVATE_KEY_FILE = join(directory, "missing-key");
      expect(inspectEnvironment(environment).invalid).toContain(
        "GITHUB_APP_PRIVATE_KEY_FILE",
      );
      environment.GITHUB_APP_PRIVATE_KEY_FILE = directory;
      expect(inspectEnvironment(environment).invalid).toContain(
        "GITHUB_APP_PRIVATE_KEY_FILE",
      );
      expect(JSON.stringify(inspectEnvironment(environment))).not.toContain(
        directory,
      );
      environment.GITHUB_APP_PRIVATE_KEY_B64 = "existing-b64";
      expect(inspectEnvironment(environment).invalid).not.toContain(
        "GITHUB_APP_PRIVATE_KEY_FILE",
      );
      delete environment.GITHUB_APP_PRIVATE_KEY_B64;
      delete environment.GITHUB_APP_PRIVATE_KEY_FILE;
      expect(inspectEnvironment(environment).missing).toContain(
        "GITHUB_APP_PRIVATE_KEY",
      );
      environment.GITHUB_APP_PRIVATE_KEY = "private-key";
      const path = join(directory, "registry.json");
      writeFileSync(path, "[]");
      delete environment.REVIEW_ROUTER_REVIEW_V2_PRODUCER_RELEASE_ATTESTATIONS_JSON;
      environment.REVIEW_ROUTER_REVIEW_V2_PRODUCER_RELEASE_ATTESTATIONS_FILE =
        path;
      environment.REVIEW_ROUTER_REVIEW_V2_PROVIDER_VOTE_LANES_JSON = "[]";
      expect(inspectEnvironment(environment)).toEqual({
        ready: true,
        missing: [],
        invalid: [],
      });
      environment.REVIEW_ROUTER_REVIEW_V2_PRODUCER_RELEASE_ATTESTATIONS_JSON =
        "[]";
      expect(inspectEnvironment(environment)).toEqual({
        ready: false,
        missing: [],
        invalid: ["REVIEW_ROUTER_REVIEW_V2_PRODUCER_RELEASE_ATTESTATIONS_FILE"],
      });
      delete environment.REVIEW_ROUTER_REVIEW_V2_PRODUCER_RELEASE_ATTESTATIONS_JSON;
      writeFileSync(path, "private-malformed-marker");
      const rejected = inspectEnvironment(environment);
      expect(rejected).toEqual({
        ready: false,
        missing: [],
        invalid: ["REVIEW_ROUTER_REVIEW_V2_PRODUCER_RELEASE_ATTESTATIONS_FILE"],
      });
      expect(JSON.stringify(rejected)).not.toContain(
        "private-malformed-marker",
      );
      expect(JSON.stringify(rejected)).not.toContain(path);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("preflights release registration without unrelated runtime secrets", () => {
    const credential = "release-operator-secret";
    expect(
      inspectReleaseRegistrationEnvironment({
        DATABASE_URL: "postgresql://example.invalid/reviewrouter",
        REVIEW_ROUTER_REVIEW_V2_OPERATOR_CREDENTIAL: credential,
        REVIEW_ROUTER_REVIEW_V2_OPERATOR_CREDENTIAL_SHA256: createHash("sha256")
          .update(credential, "utf8")
          .digest("hex"),
      }),
    ).toEqual({ ready: true, missing: [], invalid: [] });
  });

  it("reuses an existing immutable profile only when the digest owns another id", () => {
    expect(
      resolveImmutableRegistryProfileId(
        {
          status: ImmutableRegistryWriteStatus.Conflict,
          existingId: "limits-existing",
        },
        "limits-requested",
        "limits_conflict",
      ),
    ).toBe("limits-existing");
    expect(() =>
      resolveImmutableRegistryProfileId(
        {
          status: ImmutableRegistryWriteStatus.Conflict,
          existingId: "limits-requested",
        },
        "limits-requested",
        "limits_conflict",
      ),
    ).toThrow("limits_conflict");
  });

  it("serializes bigint fencing values as decimal strings", () => {
    expect(
      JSON.parse(
        serializeOperatorCliJson({
          authority: { mutationEpoch: 7n },
          version: 2,
        }),
      ),
    ).toEqual({
      authority: { mutationEpoch: "7" },
      version: 2,
    });
  });

  it("parses the exact normalized producer release candidate shape", () => {
    const parsed = parseReviewV2ReleaseBundleCandidate(releaseCandidate());
    expect(parsed).toEqual(releaseCandidate());
    expect(Object.hasOwn(parsed, "prDescriptionProfile")).toBe(false);
  });

  it("preserves exact dispatch and reviewer-plan approval without granting heuristic defaults", () => {
    const modelDispatchProfile = {
      extensionId: "review-model-dispatch.v2",
      descriptorDigest:
        "sha256:be55241ba86af0788b6a60973ac7c55e6aa33244d18bba52a230cbc195ba4a2d",
      policyVersion: "model-dispatch-policy.v2",
      transports: ["account_gateway"],
      wireProtocols: ["openai-responses"],
      defaultAgentProfileRefs: { account_gateway: "ocr-managed-v5" },
      limits: {
        maxRequests: 32,
        maxConcurrentRequests: 1,
        maxRequestBytes: 16 * 1024 * 1024,
        maxResponseBytes: 8 * 1024 * 1024,
        maxOutputTokens: 32768,
      },
    };
    const reviewerPlanProfile = {
      planVersion: 2,
      descriptorDigest: reviewerPlanDescriptorDigest,
    };
    const qualifiedAgent = {
      profileRef: "ocr-managed-v5",
      agentKind: "ocr",
      binarySha256: "a".repeat(64),
      packageVersion: "1.13.1-rr.6",
      modelTransports: ["account_gateway", "provider_api"],
      contextGateway: false,
      cancellation: true,
      reviewSkillsVersion: 1,
    };
    const candidate = {
      ...releaseCandidate(),
      agentProfiles: [qualifiedAgent],
      modelDispatchProfile,
      reviewerPlanProfile,
    };
    expect(parseReviewV2ReleaseBundleCandidate(candidate)).toEqual(candidate);
    for (const field of ["modelDispatchProfile", "reviewerPlanProfile"])
      expect(
        parseReviewV2ReleaseBundleCandidate(releaseCandidate()),
      ).not.toHaveProperty(field);
    for (const agentProfiles of [
      [],
      [qualifiedAgent, qualifiedAgent],
      [{ ...qualifiedAgent, profileRef: "other" }],
      [{ ...qualifiedAgent, agentKind: "codex", contextGateway: true }],
      [{ ...qualifiedAgent, reviewSkillsVersion: undefined }],
      [{ ...qualifiedAgent, modelTransports: ["provider_api"] }],
    ])
      expect(() =>
        parseReviewV2ReleaseBundleCandidate({ ...candidate, agentProfiles }),
      ).toThrow();
    for (const value of [
      null,
      { ...modelDispatchProfile, defaultAgentProfileRefs: {} },
      { ...modelDispatchProfile, descriptorDigest: `sha256:${"0".repeat(64)}` },
      {
        ...modelDispatchProfile,
        limits: { ...modelDispatchProfile.limits, maxRequests: 33 },
      },
      { ...modelDispatchProfile, endpoint: "https://unapproved.example" },
    ])
      expect(() =>
        parseReviewV2ReleaseBundleCandidate({
          ...candidate,
          modelDispatchProfile: value,
        }),
      ).toThrow();
    for (const value of [
      null,
      { ...reviewerPlanProfile, planVersion: 3 },
      { ...reviewerPlanProfile, descriptorDigest: "invalid" },
      { ...reviewerPlanProfile, enabled: true },
    ])
      expect(() =>
        parseReviewV2ReleaseBundleCandidate({
          ...candidate,
          reviewerPlanProfile: value,
        }),
      ).toThrow();
  });

  it("preserves the approved MCP descriptor in the normal registration bundle", () => {
    const contextToolsProfile = {
      extensionId: "context-tools.v1",
      descriptorDigest:
        "sha256:c188ad0a29581317f23b6aec3f103a7419f67576bea6fb3dc9910cf9ca3a3f7a",
    };
    const candidate = { ...releaseCandidate(), contextToolsProfile };
    expect(parseReviewV2ReleaseBundleCandidate(candidate)).toEqual(candidate);
    expect(
      Object.hasOwn(
        parseReviewV2ReleaseBundleCandidate(releaseCandidate()),
        "contextToolsProfile",
      ),
    ).toBe(false);
    for (const value of [
      null,
      { ...contextToolsProfile, enabled: true },
      { ...contextToolsProfile, descriptorDigest: "bad" },
    ]) {
      expect(() =>
        parseReviewV2ReleaseBundleCandidate({
          ...candidate,
          contextToolsProfile: value,
        }),
      ).toThrow();
    }
  });

  it("preserves and validates optional PR description approval in registration bundles", () => {
    const profile = {
      extensionId: "pr-description.v1",
      canonicalizerDigest:
        "aa043184eb0a1a0cf230d8fbb03c6a63a05b950c82c0107bee7d2533c386eed0",
    };
    const candidate = { ...releaseCandidate(), prDescriptionProfile: profile };
    expect(parseReviewV2ReleaseBundleCandidate(candidate)).toEqual(candidate);
    expect(
      parseReviewV2ReleaseBundleCandidate({
        ...candidate,
        prDescriptionProfile: null,
      }).prDescriptionProfile,
    ).toBeNull();
    for (const prDescriptionProfile of [
      { ...profile, canonicalizerDigest: "invalid" },
      { ...profile, enabled: true },
    ]) {
      expect(() =>
        parseReviewV2ReleaseBundleCandidate({
          ...candidate,
          prDescriptionProfile,
        }),
      ).toThrow();
    }
  });

  it("binds related-target approval to an approved OCR binary", () => {
    const binarySha256 = "a".repeat(64);
    const agentProfiles = [
      {
        profileRef: "ocr-related",
        agentKind: "ocr",
        binarySha256,
        packageVersion: "1.13.1-rr.7",
        modelTransports: ["account_gateway"],
        contextGateway: false,
        cancellation: true,
      },
    ];
    const relatedTargetProfile = {
      extensionId: "related-target-context.v1",
      canonicalizerDigest: "b".repeat(64),
      binarySha256,
    };
    const candidate = {
      ...releaseCandidate(),
      agentProfiles,
      relatedTargetProfile,
    };
    expect(parseReviewV2ReleaseBundleCandidate(candidate)).toEqual(candidate);
    expect(() =>
      parseReviewV2ReleaseBundleCandidate({
        ...candidate,
        relatedTargetProfile: {
          ...relatedTargetProfile,
          binarySha256: "c".repeat(64),
        },
      }),
    ).toThrow("related_target_ocr_agent_not_attested");
    expect(() =>
      parseReviewV2ReleaseBundleCandidate({
        ...candidate,
        relatedTargetProfile: { ...relatedTargetProfile, extra: true },
      }),
    ).toThrow();
    expect(
      parseReviewV2ReleaseBundleCandidate({
        ...candidate,
        relatedTargetProfile: null,
      }).relatedTargetProfile,
    ).toBeNull();
  });

  it("binds each V2 related-target entry to its exact release agent", () => {
    const codex = {
      profileRef: "codex-managed",
      agentKind: "codex",
      binarySha256: "a".repeat(64),
      packageVersion: "0.147.0",
      modelTransports: ["account_gateway"],
      contextGateway: true,
      cancellation: true,
    };
    const ocr = {
      profileRef: "ocr-managed",
      agentKind: "ocr",
      binarySha256: "b".repeat(64),
      packageVersion: "1.13.1-rr.7",
      modelTransports: ["account_gateway"],
      contextGateway: false,
      cancellation: true,
    };
    const relatedTargetProfile = {
      version: 2,
      agents: [
        {
          agentKind: "codex",
          profileRef: codex.profileRef,
          binarySha256: codex.binarySha256,
          packageVersion: codex.packageVersion,
          capabilityContract: "codex-related-target.v1",
          capabilityDigest: "d".repeat(64),
          manifestVersion: 3,
          manifestExtensionId: "related-target-codex-context.v1",
          manifestCanonicalizerDigest: "c".repeat(64),
        },
        {
          agentKind: "ocr",
          profileRef: ocr.profileRef,
          binarySha256: ocr.binarySha256,
          packageVersion: ocr.packageVersion,
          capabilityContract: "ocr-related-target.v1",
          capabilityDigest: "e".repeat(64),
          manifestVersion: 2,
          manifestExtensionId: "related-target-context.v1",
          manifestCanonicalizerDigest: "f".repeat(64),
        },
      ],
    };
    const candidate = {
      ...releaseCandidate(),
      agentProfiles: [codex, ocr],
      relatedTargetProfile,
    };
    expect(
      parseReviewV2ReleaseBundleCandidate(candidate).relatedTargetProfile,
    ).toEqual(relatedTargetProfile);
    expect(() =>
      parseReviewV2ReleaseBundleCandidate({
        ...candidate,
        agentProfiles: [{ ...codex, packageVersion: "0.148.0" }, ocr],
      }),
    ).toThrow("related_target_agent_not_attested");
    expect(() =>
      parseReviewV2ReleaseBundleCandidate({
        ...candidate,
        relatedTargetProfile: {
          ...relatedTargetProfile,
          agents: [...relatedTargetProfile.agents].reverse(),
        },
      }),
    ).toThrow();
  });

  it("binds optional lifecycle approval without granting caller model settings", () => {
    const profile = {
      extensionId: "lifecycle-verification.v1",
      descriptorDigest: `sha256:${"a".repeat(64)}`,
    };
    const candidate = {
      ...releaseCandidate(),
      lifecycleVerificationProfile: profile,
    };
    expect(parseReviewV2ReleaseBundleCandidate(candidate)).toEqual(candidate);
    expect(
      parseReviewV2ReleaseBundleCandidate({
        ...candidate,
        lifecycleVerificationProfile: null,
      }).lifecycleVerificationProfile,
    ).toBeNull();
    expect(() =>
      parseReviewV2ReleaseBundleCandidate({
        ...candidate,
        lifecycleVerificationProfile: { ...profile, model: "other" },
      }),
    ).toThrow();
  });

  it("rejects registration without a qualified agent profile", () => {
    const candidate = releaseCandidate();
    delete candidate.agentProfiles;
    expect(() => parseReviewV2ReleaseBundleCandidate(candidate)).toThrow();
    for (const agentProfiles of [
      [],
      [{ agentKind: "codex" }],
      [
        {
          ...(releaseCandidate().agentProfiles as Record<string, unknown>[])[0],
          binarySha256: "unknown",
        },
      ],
    ])
      expect(() =>
        parseReviewV2ReleaseBundleCandidate({
          ...releaseCandidate(),
          agentProfiles,
        }),
      ).toThrow();
  });

  it("rejects flattened raw-manifest investigation fields", () => {
    const withoutProfile = releaseCandidateWithoutInvestigationProfile();

    expect(() =>
      parseReviewV2ReleaseBundleCandidate({
        ...withoutProfile,
        reviewInvestigationCapability: "review_investigation_v1",
        reviewInvestigationCoverageProfileHash: "5".repeat(64),
        reviewInvestigationPolicyHash: "6".repeat(64),
      }),
    ).toThrow("review_v2_bundle_field_shape_invalid:candidate");
  });

  it("requires an explicit null for a legacy candidate profile", () => {
    const candidate = releaseCandidateWithoutInvestigationProfile();

    expect(() => parseReviewV2ReleaseBundleCandidate(candidate)).toThrow(
      "review_v2_bundle_field_shape_invalid:candidate",
    );
    expect(
      parseReviewV2ReleaseBundleCandidate({
        ...candidate,
        reviewInvestigationProfile: null,
      }).reviewInvestigationProfile,
    ).toBeNull();
  });

  it("stages only T0 capabilities and promotes context reuse independently", () => {
    const t0Capabilities = [
      ReviewSafetyCapability.RunAuthorizationV2,
      ReviewSafetyCapability.EvidenceWritesV2,
      ReviewSafetyCapability.EvidenceReuseV2,
      ReviewSafetyCapability.PublicationOperationsV2,
      ReviewSafetyCapability.MutationEpochV2,
    ] as const;
    for (const capability of t0Capabilities) {
      expect(reviewV2CohortRolloutModes(capability)).toEqual({
        global: ReviewSafetyRolloutMode.Allowlisted,
        repository: ReviewSafetyRolloutMode.Enabled,
      });
    }

    const deferredCapabilities = [
      ReviewSafetyCapability.PromptOnlyReuse,
      ReviewSafetyCapability.ContextGatewayReuse,
      ReviewSafetyCapability.ReviewInvestigationV1,
    ] as const;
    for (const capability of deferredCapabilities) {
      expect(reviewV2CohortRolloutModes(capability)).toBeNull();
    }
    for (const capability of t0Capabilities) {
      expect(
        reviewV2CohortRolloutModes(capability, "enable-context-reuse"),
      ).toBeNull();
    }
    expect(
      reviewV2CohortRolloutModes(
        ReviewSafetyCapability.ContextGatewayReuse,
        "shadow-context-reuse",
      ),
    ).toEqual({
      global: ReviewSafetyRolloutMode.Allowlisted,
      repository: ReviewSafetyRolloutMode.Shadow,
    });
    expect(
      reviewV2CohortRolloutModes(
        ReviewSafetyCapability.ContextGatewayReuse,
        "enable-context-reuse",
      ),
    ).toEqual({
      global: ReviewSafetyRolloutMode.Allowlisted,
      repository: ReviewSafetyRolloutMode.Enabled,
    });
    expect(
      reviewV2CohortRolloutModes(
        ReviewSafetyCapability.ContextGatewayReuse,
        "disable-context-reuse",
      ),
    ).toEqual({
      global: null,
      repository: ReviewSafetyRolloutMode.Disabled,
    });
    expect(
      reviewV2CohortRolloutModes(
        ReviewSafetyCapability.PromptOnlyReuse,
        "enable-context-reuse",
      ),
    ).toBeNull();

    expect([...t0Capabilities, ...deferredCapabilities].sort()).toEqual(
      Object.values(ReviewSafetyCapability).sort(),
    );
  });

  it("maps only explicit context reuse rollout commands", () => {
    expect(
      reviewV2CohortOperationForCommand("cohort context-reuse shadow"),
    ).toBe("shadow-context-reuse");
    expect(
      reviewV2CohortOperationForCommand("cohort context-reuse enable"),
    ).toBe("enable-context-reuse");
    expect(
      reviewV2CohortOperationForCommand("cohort context-reuse disable"),
    ).toBe("disable-context-reuse");
    expect(reviewV2CohortOperationForCommand("cohort stage")).toBe("stage-t0");
    expect(
      reviewV2CohortOperationForCommand("cohort context-reuse enabled"),
    ).toBeNull();
  });

  it("initializes missing emergency controls without clearing existing stops", () => {
    expect(reviewV2CohortEmergencyInitialization(null)).toEqual({
      expectedVersion: 0,
      stopped: false,
      reason: "review-v2-cohort-staged",
    });
    expect(
      reviewV2CohortEmergencyInitialization({ stopped: false }),
    ).toBeNull();
    expect(reviewV2CohortEmergencyInitialization({ stopped: true })).toBeNull();
  });

  it("maps only explicit global emergency transitions", () => {
    expect(
      reviewV2GlobalEmergencyTransitionForCommand("emergency global open"),
    ).toEqual({
      stopped: false,
      reason: "review-v2-global-emergency-opened",
    });
    expect(
      reviewV2GlobalEmergencyTransitionForCommand("emergency global stop"),
    ).toEqual({
      stopped: true,
      reason: "review-v2-global-emergency-stopped",
    });
    expect(
      reviewV2GlobalEmergencyTransitionForCommand("emergency repository open"),
    ).toBeNull();
  });

  it("accepts an optional exact positive emergency-control version", () => {
    expect(
      parseReviewV2ExpectedEmergencyVersion(parseArguments([])),
    ).toBeUndefined();
    expect(
      parseReviewV2ExpectedEmergencyVersion(
        parseArguments(["--expected-version", "1"]),
      ),
    ).toBe(1);
    expect(() =>
      parseReviewV2ExpectedEmergencyVersion(
        parseArguments(["--expected-version=1"]),
      ),
    ).toThrow("review_v2_option_invalid:expected-version");
    for (const value of [
      undefined,
      "0",
      "-1",
      "1.5",
      "1e2",
      "0x10",
      "01",
      "9007199254740992",
      "not-a-version",
    ]) {
      const args =
        value === undefined
          ? ["--expected-version"]
          : ["--expected-version", value];
      expect(() =>
        parseReviewV2ExpectedEmergencyVersion(parseArguments(args)),
      ).toThrow("review_v2_option_invalid:expected-version");
    }
  });

  it("refuses a newer operator stop without calling its mutation port", async () => {
    const f = globalEmergencyFixture(2);
    await expect(
      updateGlobalEmergencyControl(
        f.runtime,
        { stopped: false, reason: "open" },
        1,
      ),
    ).rejects.toThrow("review_v2_global_emergency_control_version_conflict");
    expect(f.write).not.toHaveBeenCalled();
    expect(f.current()).toMatchObject({ version: 2, stopped: true });
  });

  it("retains the supplied version through the write when an operator races the read", async () => {
    const f = globalEmergencyFixture(1, true);
    await expect(
      updateGlobalEmergencyControl(
        f.runtime,
        { stopped: false, reason: "open" },
        1,
      ),
    ).rejects.toThrow("review_v2_global_emergency_control_version_conflict");
    expect(f.write).toHaveBeenCalledWith(
      expect.objectContaining({ expectedVersion: 1, stopped: false }),
    );
    expect(f.current()).toMatchObject({
      version: 2,
      stopped: true,
      updatedBy: "concurrent-operator",
    });
  });

  it("keeps the existing current-version behavior when no expected version is supplied", async () => {
    const f = globalEmergencyFixture(4);
    const result = await updateGlobalEmergencyControl(f.runtime, {
      stopped: false,
      reason: "open",
    });
    expect(result.status).toBe(ReviewSafetyControlWriteStatus.Updated);
    expect(f.write).toHaveBeenCalledWith(
      expect.objectContaining({ expectedVersion: 4 }),
    );
    expect(f.current()).toMatchObject({ version: 5, stopped: false });
  });

  it.each(["workspace", "repository"] as const)(
    "protects the %s emergency control against stale and racing operators",
    async (kind) => {
      const scope =
        kind === "workspace"
          ? {
              scope: ReviewSafetyPolicyScope.Workspace,
              workspaceId: "workspace",
            }
          : {
              scope: ReviewSafetyPolicyScope.Repository,
              workspaceId: "workspace",
              repositoryConnectionId: "connection",
              scmRepositoryIdentityId: "identity",
            };
      const target = {
        repository: { fullName: "owner/repo" },
        identity: {
          currentWorkspaceId: "workspace",
          currentRepositoryConnectionId: "connection",
          scmRepositoryIdentityId: "identity",
        },
      } as unknown as Parameters<typeof updateRepositoryEmergencyControl>[1];
      const apply = (
        f: ReturnType<typeof globalEmergencyFixture>,
        version?: number,
      ) =>
        kind === "workspace"
          ? updateWorkspaceEmergencyControl(
              f.runtime,
              "workspace",
              { stopped: false, reason: "open" },
              version,
            )
          : updateRepositoryEmergencyControl(
              f.runtime,
              target,
              { stopped: false, reason: "open" },
              version,
            );
      const stale = globalEmergencyFixture(2);
      await expect(apply(stale, 1)).rejects.toThrow(
        `review_v2_${kind}_emergency_control_version_conflict`,
      );
      expect(stale.read).toHaveBeenCalledWith(scope);
      expect(stale.write).not.toHaveBeenCalled();
      const concurrent = globalEmergencyFixture(1, true);
      await expect(apply(concurrent, 1)).rejects.toThrow(
        `review_v2_${kind}_emergency_control_version_conflict`,
      );
      expect(concurrent.write).toHaveBeenCalledWith(
        expect.objectContaining({ scope, expectedVersion: 1 }),
      );
      expect(concurrent.current()).toMatchObject({ version: 2, stopped: true });
      const exact = globalEmergencyFixture(3);
      expect((await apply(exact, 3)).status).toBe(
        ReviewSafetyControlWriteStatus.Updated,
      );
      expect(exact.write).toHaveBeenCalledWith(
        expect.objectContaining({ scope, expectedVersion: 3 }),
      );
      const missing = globalEmergencyFixture(0);
      missing.read.mockResolvedValue(null as never);
      await expect(apply(missing, 1)).rejects.toThrow(
        `review_v2_${kind}_emergency_control_version_conflict`,
      );
      expect(missing.write).not.toHaveBeenCalled();
      await apply(missing);
      expect(missing.write).toHaveBeenCalledWith(
        expect.objectContaining({ scope, expectedVersion: 0 }),
      );
      const legacy = globalEmergencyFixture(4);
      expect((await apply(legacy)).status).toBe(
        ReviewSafetyControlWriteStatus.Updated,
      );
      expect(legacy.write).toHaveBeenCalledWith(
        expect.objectContaining({ scope, expectedVersion: 4 }),
      );
    },
  );

  it("maps only explicit repository emergency transitions", () => {
    expect(
      reviewV2RepositoryEmergencyTransitionForCommand(
        "emergency repository open",
      ),
    ).toEqual({
      stopped: false,
      reason: "review-v2-repository-emergency-opened",
    });
    expect(
      reviewV2RepositoryEmergencyTransitionForCommand(
        "emergency repository stop",
      ),
    ).toEqual({
      stopped: true,
      reason: "review-v2-repository-emergency-stopped",
    });
    expect(
      reviewV2RepositoryEmergencyTransitionForCommand("emergency global open"),
    ).toBeNull();
  });

  it("maps only explicit workspace emergency transitions", () => {
    expect(
      reviewV2WorkspaceEmergencyTransitionForCommand(
        "emergency workspace open",
      ),
    ).toEqual({
      stopped: false,
      reason: "review-v2-workspace-emergency-opened",
    });
    expect(
      reviewV2WorkspaceEmergencyTransitionForCommand(
        "emergency workspace stop",
      ),
    ).toEqual({
      stopped: true,
      reason: "review-v2-workspace-emergency-stopped",
    });
    expect(
      reviewV2WorkspaceEmergencyTransitionForCommand(
        "emergency repository open",
      ),
    ).toBeNull();
  });

  it("maps only supported investigation rollout providers", () => {
    expect(parseInvestigationRolloutProvider("codex")).toBe(
      InvestigationRolloutProvider.Codex,
    );
    expect(parseInvestigationRolloutProvider("claude")).toBe(
      InvestigationRolloutProvider.Claude,
    );
    expect(() => parseInvestigationRolloutProvider("openrouter")).toThrow(
      "review_v2_investigation_provider_invalid:openrouter",
    );
  });
});

function globalEmergencyFixture(version: number, changeBeforeWrite = false) {
  let current: ReviewSafetyEmergencyControl = {
    emergencyControlId: "global-review-v2",
    scope: { scope: ReviewSafetyPolicyScope.Global },
    version,
    stopped: true,
    reason: "operator-stop",
    updatedBy: "existing-operator",
    updatedAt: new Date("2026-11-07T00:00:00Z"),
  };
  type WriteInput = Parameters<
    Parameters<
      typeof updateGlobalEmergencyControl
    >[0]["runControl"]["safetyControls"]["setReviewSafetyEmergencyStop"]
  >[0];
  const write = vi.fn(async (input: WriteInput) => {
    if (changeBeforeWrite) {
      current = {
        ...current,
        version: current.version + 1,
        stopped: true,
        updatedBy: "concurrent-operator",
      };
    }
    if (input.expectedVersion !== current.version) {
      return { status: ReviewSafetyControlWriteStatus.Conflict };
    }
    current = {
      ...current,
      version: current.version + 1,
      stopped: input.stopped,
      reason: input.reason,
      updatedBy: input.updatedBy,
    };
    return { status: ReviewSafetyControlWriteStatus.Updated, control: current };
  });
  const read = vi.fn(async () => ({ ...current }));
  return {
    current: () => current,
    write,
    read,
    runtime: {
      repositories: {
        safetyControls: {
          findReviewSafetyEmergencyControl: read,
        },
      },
      runControl: { safetyControls: { setReviewSafetyEmergencyStop: write } },
    },
  };
}

function releaseCandidate(): Record<string, unknown> {
  return {
    agentProfiles: [
      {
        profileRef: "codex-default",
        agentKind: "codex",
        binarySha256: "a".repeat(64),
        packageVersion: "0.147.0",
        modelTransports: ["account_gateway", "provider_api"],
        contextGateway: true,
        cancellation: true,
      },
    ],
    producerReleaseId: "review-action-v2-release",
    distributionKind: "public_reusable",
    actionCommitSha: "1".repeat(40),
    runtimeCommitSha: "2".repeat(40),
    wrapperEntrypointDigest: null,
    runtimeEntrypointDigest: "3".repeat(64),
    contextGatewayPolicyVersion: "context-gateway-v4",
    contextGatewayEntrypointDigest: "4".repeat(64),
    reviewInvestigationProfile: {
      capability: "review_investigation_v1",
      coverageProfileHash: "5".repeat(64),
      policyHash: "6".repeat(64),
    },
    schemaDigest: "7".repeat(64),
    capabilityProfile: "exact_revision_v2",
  };
}

function releaseCandidateWithoutInvestigationProfile(): Record<
  string,
  unknown
> {
  return Object.fromEntries(
    Object.entries(releaseCandidate()).filter(
      ([key]) => key !== "reviewInvestigationProfile",
    ),
  );
}
