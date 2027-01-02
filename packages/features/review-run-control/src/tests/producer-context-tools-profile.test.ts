import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createProducerRelease,
  parseProducerContextToolsProfile,
  parseProducerRelatedTargetProfile,
  parseProducerReviewerPlanProfile,
  supportsProducerReviewerFallback,
  supportsProducerReviewerPlans,
  producerReleaseImmutableKey,
} from "../domain/producer-release";
import { ProducerReleaseAttestationStatus } from "../application/ports/producer-release-attestation-ports";
import {
  ConfiguredProducerReleaseAttestationRegistry,
  readConfiguredProducerReleaseAttestations,
  reviewRunProducerReleaseAttestationsEnv,
} from "../infrastructure/configured-producer-release-attestation";
import { createTrustedProducerReleaseMaterializer } from "../infrastructure/trusted-producer-release-materializer";
import { producerReleaseToDomain } from "../infrastructure/prisma/prisma-review-run-control-mappers";
import { createReviewRunControlTestKit } from "../testing/review-run-control-test-kit";
import { hashB, hashC, releaseCandidate } from "./fixtures";
import {
  findingPairPlanContract,
  findingPairPlanDescriptorDigest,
  reviewerPlanDescriptorDigest,
  reviewerPlanV1DescriptorDigest,
} from "@reviewrouter/shared";

const profile = {
  extensionId: "context-tools.v1" as const,
  descriptorDigest: `sha256:${"1".repeat(64)}`,
};
const now = new Date("2026-10-21T00:00:00.000Z");
const attestInput = {
  actionCommitSha: releaseCandidate.actionCommitSha,
  expectedSchemaDigest: hashB,
  expectedCanonicalizerDigest: hashC,
};
const attestation = () => ({
  ...releaseCandidate,
  canonicalizerDigest: hashC,
  contextGatewayPolicyVersion: null,
  contextGatewayEntrypointDigest: null,
  contextToolsProfile: profile,
});

describe("producer context tools extension identity", () => {
  it("validates each V2 related-target qualification against the complete immutable agent roster", () => {
    const codex = {
      agentKind: "codex",
      profileRef: "codex-approved",
      binarySha256: "a".repeat(64),
      packageVersion: "0.147.0",
      modelTransports: ["account_gateway"],
      contextGateway: true,
      cancellation: true,
    } as const;
    const ocr = {
      agentKind: "ocr",
      profileRef: "ocr-approved",
      binarySha256: "b".repeat(64),
      packageVersion: "1.13.1-rr.7",
      modelTransports: ["account_gateway"],
      contextGateway: false,
      cancellation: true,
    } as const;
    const codexEntry = {
      agentKind: "codex",
      profileRef: codex.profileRef,
      binarySha256: codex.binarySha256,
      packageVersion: codex.packageVersion,
      capabilityContract: "codex-related-target.v1",
      capabilityDigest: "c".repeat(64),
      manifestVersion: 3,
      manifestExtensionId: "related-target-codex-context.v1",
      manifestCanonicalizerDigest: "1".repeat(64),
    } as const;
    const ocrEntry = {
      agentKind: "ocr",
      profileRef: ocr.profileRef,
      binarySha256: ocr.binarySha256,
      packageVersion: ocr.packageVersion,
      capabilityContract: "ocr-related-target.v1",
      capabilityDigest: "d".repeat(64),
      manifestVersion: 2,
      manifestExtensionId: "related-target-context.v1",
      manifestCanonicalizerDigest: "2".repeat(64),
    } as const;
    const profileV2 = {
      version: 2,
      agents: [codexEntry, ocrEntry],
    } as const;
    expect(parseProducerRelatedTargetProfile(profileV2)).toEqual(profileV2);
    const candidate = {
      ...releaseCandidate,
      relatedTargetProfile: profileV2,
      agentProfiles: [codex, ocr],
    };
    const codexOnly = { version: 2, agents: [codexEntry] } as const;
    expect(
      createProducerRelease(
        {
          ...releaseCandidate,
          relatedTargetProfile: codexOnly,
          agentProfiles: [codex],
        },
        now,
      ).relatedTargetProfile,
    ).toEqual(codexOnly);
    const registered = createProducerRelease(candidate, now);
    expect(registered.relatedTargetProfile).toEqual(profileV2);
    const changed = createProducerRelease(
      {
        ...candidate,
        relatedTargetProfile: {
          ...profileV2,
          agents: [
            codexEntry,
            { ...ocrEntry, capabilityDigest: "f".repeat(64) },
          ],
        },
      },
      now,
    );
    expect(producerReleaseImmutableKey(changed)).not.toBe(
      producerReleaseImmutableKey(registered),
    );
    expect(() =>
      createProducerRelease({ ...candidate, agentProfiles: [ocr] }, now),
    ).toThrow("related_target_agent_not_attested");
    expect(() =>
      createProducerRelease(
        {
          ...candidate,
          agentProfiles: [{ ...codex, packageVersion: "0.148.0" }, ocr],
        },
        now,
      ),
    ).toThrow("related_target_agent_not_attested");
    expect(() =>
      parseProducerRelatedTargetProfile({
        ...profileV2,
        agents: [ocrEntry, codexEntry],
      }),
    ).toThrow("related_target_agents_not_canonical");
    expect(() =>
      parseProducerRelatedTargetProfile({
        ...profileV2,
        agents: [codexEntry, codexEntry],
      }),
    ).toThrow("related_target_agents_not_canonical");
    expect(() =>
      parseProducerRelatedTargetProfile({
        ...profileV2,
        agents: [
          { ...codexEntry, capabilityContract: "ocr-related-target.v1" },
        ],
      }),
    ).toThrow();
    expect(() =>
      parseProducerRelatedTargetProfile({
        ...profileV2,
        agents: [{ ...codexEntry, capabilityDigest: "invalid" }],
      }),
    ).toThrow();
    expect(() =>
      parseProducerRelatedTargetProfile({
        version: 2,
        agents: [{ ...codexEntry, manifestVersion: 2 }],
      }),
    ).toThrow();
    expect(() =>
      parseProducerRelatedTargetProfile({
        version: 2,
        agents: [
          { ...codexEntry, manifestExtensionId: "related-target-context.v1" },
        ],
      }),
    ).toThrow();
    expect(() =>
      parseProducerRelatedTargetProfile({
        ...profileV2,
        agents: [{ ...codexEntry, extra: true }],
      }),
    ).toThrow();
  });
  it("binds related-target profile to attestation, registration and immutable identity", async () => {
    const relatedTargetProfile = {
      extensionId: "related-target-context.v1",
      canonicalizerDigest: "a".repeat(64),
      binarySha256: "c".repeat(64),
    } as const;
    expect(() =>
      createProducerRelease({ ...releaseCandidate, relatedTargetProfile }, now),
    ).toThrow("related_target_ocr_agent_not_attested");
    const kit = createReviewRunControlTestKit();
    const registry = new ConfiguredProducerReleaseAttestationRegistry(
      readConfiguredProducerReleaseAttestations({
        [reviewRunProducerReleaseAttestationsEnv]: JSON.stringify([
          {
            ...attestation(),
            relatedTargetProfile,
            reviewInvestigationCapability: null,
            reviewInvestigationCoverageProfileHash: null,
            reviewInvestigationPolicyHash: null,
            agentProfiles: [
              {
                profileRef: "ocr-related-test",
                agentKind: "ocr",
                binarySha256: "c".repeat(64),
                packageVersion: "1.0.0",
                modelTransports: ["account_gateway"],
                contextGateway: false,
                cancellation: true,
              },
            ],
          },
        ]),
      }),
      kit.store,
    );
    const attested = await registry.attest(attestInput);
    expect(attested).toMatchObject({
      status: ProducerReleaseAttestationStatus.Attested,
      release: { relatedTargetProfile },
    });
    if (attested.status !== ProducerReleaseAttestationStatus.Attested)
      throw new Error("attestation failed");
    const materializer = createTrustedProducerReleaseMaterializer({
      digest: kit.digest,
      producerReleases: kit.control.producerReleases,
      releaseQueries: kit.store,
      protocolLimitsQueries: kit.store,
      operationalSloQueries: kit.store,
    });
    await materializer.ensureRegistered(attested.release);
    expect(
      (
        await kit.store.findProducerReleaseById(
          releaseCandidate.producerReleaseId,
        )
      )?.relatedTargetProfile,
    ).toEqual(relatedTargetProfile);
    await expect(
      materializer.ensureRegistered({
        ...attested.release,
        relatedTargetProfile: {
          ...relatedTargetProfile,
          canonicalizerDigest: "b".repeat(64),
        },
      }),
    ).rejects.toThrow("trusted_producer_release_conflict");
    expect(() =>
      parseProducerRelatedTargetProfile({
        ...relatedTargetProfile,
        extra: true,
      }),
    ).toThrow();
    expect(() =>
      parseProducerRelatedTargetProfile({
        ...relatedTargetProfile,
        canonicalizerDigest: "invalid",
      }),
    ).toThrow();
  });

  it("round-trips pair capability approval through trusted attestation and rejects drift", async () => {
    const findingPairProfile = {
      extensionId: findingPairPlanContract.extensionId,
      descriptorDigest: findingPairPlanDescriptorDigest,
      policyDigest: "a".repeat(64),
      outputSchemaDigest: "b".repeat(64),
    } as const;
    const kit = createReviewRunControlTestKit();
    const registry = new ConfiguredProducerReleaseAttestationRegistry(
      readConfiguredProducerReleaseAttestations({
        [reviewRunProducerReleaseAttestationsEnv]: JSON.stringify([
          { ...attestation(), findingPairProfile },
        ]),
      }),
      kit.store,
    );
    const attested = await registry.attest(attestInput);
    expect(attested).toMatchObject({
      status: ProducerReleaseAttestationStatus.Attested,
      release: { findingPairProfile },
    });
    if (attested.status !== ProducerReleaseAttestationStatus.Attested)
      throw new Error("attestation failed");
    const materializer = createTrustedProducerReleaseMaterializer({
      digest: kit.digest,
      producerReleases: kit.control.producerReleases,
      releaseQueries: kit.store,
      protocolLimitsQueries: kit.store,
      operationalSloQueries: kit.store,
    });
    await materializer.ensureRegistered(attested.release);
    expect(
      (
        await kit.store.findProducerReleaseById(
          releaseCandidate.producerReleaseId,
        )
      )?.findingPairProfile,
    ).toEqual(findingPairProfile);
    await expect(registry.attest(attestInput)).resolves.toMatchObject({
      status: ProducerReleaseAttestationStatus.Attested,
      release: { findingPairProfile },
    });
    await expect(
      materializer.ensureRegistered({
        ...attested.release,
        findingPairProfile: {
          ...findingPairProfile,
          policyDigest: "c".repeat(64),
        },
      }),
    ).rejects.toThrow("trusted_producer_release_conflict");
    expect(() =>
      readConfiguredProducerReleaseAttestations({
        [reviewRunProducerReleaseAttestationsEnv]: JSON.stringify([
          {
            ...attestation(),
            findingPairProfile: {
              ...findingPairProfile,
              outputSchemaDigest: 42,
            },
          },
        ]),
      }),
    ).toThrow("producer_finding_pair_profile_invalid");
  });
  it("pins reviewer-plan support at the immutable producer level without changing historical agent profiles", async () => {
    const reviewerPlanProfile = {
      planVersion: 1 as const,
      descriptorDigest: reviewerPlanV1DescriptorDigest,
    };
    const legacy = createProducerRelease(releaseCandidate, now);
    const release = createProducerRelease(
      { ...releaseCandidate, reviewerPlanProfile },
      now,
    );
    expect(legacy).not.toHaveProperty("reviewerPlanProfile");
    expect(release.agentProfiles).toEqual(legacy.agentProfiles);
    expect(producerReleaseImmutableKey(release)).not.toBe(
      producerReleaseImmutableKey(legacy),
    );
    expect(supportsProducerReviewerPlans(release.reviewerPlanProfile)).toBe(
      true,
    );
    expect(supportsProducerReviewerPlans(undefined)).toBe(false);
    expect(
      supportsProducerReviewerPlans({
        ...reviewerPlanProfile,
        descriptorDigest: `sha256:${"0".repeat(64)}`,
      }),
    ).toBe(false);
    // A version 1 producer reads parallel plans only; version 2 also fallback.
    const fallbackProfile = parseProducerReviewerPlanProfile({
      planVersion: 2,
      descriptorDigest: reviewerPlanDescriptorDigest,
    });
    expect(supportsProducerReviewerFallback(reviewerPlanProfile)).toBe(false);
    expect(supportsProducerReviewerPlans(fallbackProfile)).toBe(true);
    expect(supportsProducerReviewerFallback(fallbackProfile)).toBe(true);
    expect(
      supportsProducerReviewerFallback({
        planVersion: 2,
        descriptorDigest: reviewerPlanV1DescriptorDigest,
      }),
    ).toBe(false);
    for (const invalid of [
      null,
      { ...reviewerPlanProfile, enabled: true },
      { ...reviewerPlanProfile, planVersion: 3 },
    ])
      expect(() => parseProducerReviewerPlanProfile(invalid)).toThrow(
        "producer_reviewer_plan_profile_invalid",
      );
    const kit = createReviewRunControlTestKit();
    const registry = new ConfiguredProducerReleaseAttestationRegistry(
      readConfiguredProducerReleaseAttestations({
        [reviewRunProducerReleaseAttestationsEnv]: JSON.stringify([
          { ...attestation(), reviewerPlanProfile },
        ]),
      }),
      kit.store,
    );
    expect(await registry.attest(attestInput)).toMatchObject({
      status: ProducerReleaseAttestationStatus.Attested,
      release: { reviewerPlanProfile },
    });
    await kit.store.registerProducerRelease(release);
    const mismatched = new ConfiguredProducerReleaseAttestationRegistry(
      [
        {
          ...attestation(),
          reviewerPlanProfile: {
            ...reviewerPlanProfile,
            descriptorDigest: `sha256:${"0".repeat(64)}`,
          },
        },
      ],
      kit.store,
    );
    expect(await mismatched.attest(attestInput)).toEqual({
      status: ProducerReleaseAttestationStatus.Mismatch,
    });
  });
  it("keeps old immutable bytes unchanged and makes a declared profile part of identity", () => {
    const legacy = createProducerRelease(releaseCandidate, now);
    expect(legacy).not.toHaveProperty("contextToolsProfile");
    expect(
      createHash("sha256")
        .update(producerReleaseImmutableKey(legacy))
        .digest("hex"),
    ).toBe("edf66a624bdb6baff0625f58a47f44b337cbc43c6454917f9d0cbd2607008f08");
    const profiled = createProducerRelease(
      { ...releaseCandidate, contextToolsProfile: profile },
      now,
    );
    expect(profiled.contextToolsProfile).toEqual(profile);
    expect(profiled.contextToolsProfile).not.toBe(profile);
    expect(producerReleaseImmutableKey(profiled)).not.toBe(
      producerReleaseImmutableKey(legacy),
    );
    expect(
      producerReleaseImmutableKey({
        ...profiled,
        contextToolsProfile: {
          ...profile,
          descriptorDigest: `sha256:${"2".repeat(64)}`,
        },
      }),
    ).not.toBe(producerReleaseImmutableKey(profiled));
  });

  it("rejects unknown profile fields, versions, null and malformed digests", () => {
    const invalid: unknown[] = [
      null,
      {},
      { ...profile, version: 1 },
      { ...profile, extra: true },
      { ...profile, extensionId: "context-tools.v2" },
      { ...profile, descriptorDigest: "1".repeat(64) },
      { ...profile, descriptorDigest: `sha256:${"A".repeat(64)}` },
    ];
    for (const value of invalid) {
      expect(() => parseProducerContextToolsProfile(value)).toThrow(
        "producer_context_tools_profile_invalid",
      );
      expect(() =>
        readConfiguredProducerReleaseAttestations({
          [reviewRunProducerReleaseAttestationsEnv]: JSON.stringify([
            { ...attestation(), contextToolsProfile: value },
          ]),
        }),
      ).toThrow("producer_context_tools_profile_invalid");
    }
    expect(parseProducerContextToolsProfile(profile)).toEqual(profile);
    const { contextToolsProfile: _profile, ...old } = attestation();
    void _profile;
    expect(
      readConfiguredProducerReleaseAttestations({
        [reviewRunProducerReleaseAttestationsEnv]: JSON.stringify([old]),
      })[0],
    ).not.toHaveProperty("contextToolsProfile");
  });

  it("omits a persisted SQL null profile and validates declared JSON during mapping", () => {
    const {
      agentProfiles: _agents,
      reviewInvestigationProfile: _investigation,
      ...legacy
    } = createProducerRelease(releaseCandidate, now);
    void _agents;
    void _investigation;
    const row = {
      ...legacy,
      distributionKind: "public_reusable" as const,
      state: "registered" as const,
      agentProfilesJson: null,
      reviewInvestigationCapability: null,
      reviewInvestigationCoverageProfileHash: null,
      reviewInvestigationPolicyHash: null,
      contextToolsProfile: null,
      reviewerPlanProfile: null,
      prDescriptionProfile: null,
      relatedTargetProfile: null,
      lifecycleVerificationProfile: null,
      modelDispatchProfile: null,
      findingPairProfile: null,
    };
    expect(producerReleaseToDomain(row)).not.toHaveProperty(
      "contextToolsProfile",
    );
    const relatedTargetProfile = {
      extensionId: "related-target-context.v1",
      canonicalizerDigest: "a".repeat(64),
      binarySha256: "c".repeat(64),
    } as const;
    expect(
      producerReleaseToDomain({ ...row, relatedTargetProfile })
        .relatedTargetProfile,
    ).toEqual(relatedTargetProfile);
    expect(() =>
      producerReleaseToDomain({
        ...row,
        relatedTargetProfile: { ...relatedTargetProfile, extra: true },
      }),
    ).toThrow("related_target_profile_invalid");
    expect(
      producerReleaseToDomain({ ...row, contextToolsProfile: profile })
        .contextToolsProfile,
    ).toEqual(profile);
    expect(() =>
      producerReleaseToDomain({
        ...row,
        contextToolsProfile: { ...profile, version: 2 },
      }),
    ).toThrow("producer_context_tools_profile_invalid");
  });

  it("materializes the profile and denies immutable drift and revocation", async () => {
    const kit = createReviewRunControlTestKit();
    const release = createProducerRelease(
      { ...releaseCandidate, contextToolsProfile: profile },
      now,
    );
    const materializer = createTrustedProducerReleaseMaterializer({
      digest: kit.digest,
      producerReleases: kit.control.producerReleases,
      releaseQueries: kit.store,
      protocolLimitsQueries: kit.store,
      operationalSloQueries: kit.store,
    });
    await materializer.ensureRegistered(release);
    expect(
      (await kit.store.findProducerReleaseById(release.producerReleaseId))
        ?.contextToolsProfile,
    ).toEqual(profile);
    await expect(
      materializer.ensureRegistered({
        ...release,
        contextToolsProfile: {
          ...profile,
          descriptorDigest: `sha256:${"2".repeat(64)}`,
        },
      }),
    ).rejects.toThrow("trusted_producer_release_conflict");
    await kit.control.producerReleases.revokeProducerRelease(
      release.producerReleaseId,
    );
    await expect(materializer.ensureRegistered(release)).rejects.toThrow(
      "trusted_producer_release_revoked",
    );
  });

  it("attests the exact optional profile and rejects old rows, changed profiles and revoked releases", async () => {
    const kit = createReviewRunControlTestKit();
    const registry = new ConfiguredProducerReleaseAttestationRegistry(
      readConfiguredProducerReleaseAttestations({
        [reviewRunProducerReleaseAttestationsEnv]: JSON.stringify([
          attestation(),
        ]),
      }),
      kit.store,
    );
    await expect(registry.attest(attestInput)).resolves.toMatchObject({
      status: ProducerReleaseAttestationStatus.Attested,
      release: { contextToolsProfile: profile },
    });
    await kit.store.registerProducerRelease(
      createProducerRelease(releaseCandidate, now),
    );
    await expect(registry.attest(attestInput)).resolves.toEqual({
      status: ProducerReleaseAttestationStatus.Mismatch,
    });
    const otherKit = createReviewRunControlTestKit();
    const release = createProducerRelease(
      { ...releaseCandidate, contextToolsProfile: profile },
      now,
    );
    await otherKit.store.registerProducerRelease(release);
    const matching = new ConfiguredProducerReleaseAttestationRegistry(
      [attestation()],
      otherKit.store,
    );
    await expect(matching.attest(attestInput)).resolves.toMatchObject({
      status: ProducerReleaseAttestationStatus.Attested,
    });
    const drift = new ConfiguredProducerReleaseAttestationRegistry(
      [
        {
          ...attestation(),
          contextToolsProfile: {
            ...profile,
            descriptorDigest: `sha256:${"2".repeat(64)}`,
          },
        },
      ],
      otherKit.store,
    );
    await expect(drift.attest(attestInput)).resolves.toEqual({
      status: ProducerReleaseAttestationStatus.Mismatch,
    });
    await otherKit.store.revokeProducerRelease({
      producerReleaseId: release.producerReleaseId,
      revokedAt: now,
    });
    await expect(matching.attest(attestInput)).resolves.toEqual({
      status: ProducerReleaseAttestationStatus.Revoked,
    });
  });
  it("materializes lifecycle approval through trusted attestation and refuses profile drift", async () => {
    const kit = createReviewRunControlTestKit();
    const lifecycleVerificationProfile = {
      extensionId: "lifecycle-verification.v1" as const,
      descriptorDigest: `sha256:${"3".repeat(64)}`,
    };
    const registry = new ConfiguredProducerReleaseAttestationRegistry(
      readConfiguredProducerReleaseAttestations({
        [reviewRunProducerReleaseAttestationsEnv]: JSON.stringify([
          { ...attestation(), lifecycleVerificationProfile },
        ]),
      }),
      kit.store,
    );
    const attested = await registry.attest(attestInput);
    expect(attested).toMatchObject({
      status: ProducerReleaseAttestationStatus.Attested,
      release: { lifecycleVerificationProfile },
    });
    if (attested.status !== ProducerReleaseAttestationStatus.Attested)
      throw new Error("attestation failed");
    const materializer = createTrustedProducerReleaseMaterializer({
      digest: kit.digest,
      producerReleases: kit.control.producerReleases,
      releaseQueries: kit.store,
      protocolLimitsQueries: kit.store,
      operationalSloQueries: kit.store,
    });
    await materializer.ensureRegistered(attested.release);
    expect(
      (
        await kit.store.findProducerReleaseById(
          releaseCandidate.producerReleaseId,
        )
      )?.lifecycleVerificationProfile,
    ).toEqual(lifecycleVerificationProfile);
    await expect(
      materializer.ensureRegistered({
        ...attested.release,
        lifecycleVerificationProfile: {
          ...lifecycleVerificationProfile,
          descriptorDigest: `sha256:${"4".repeat(64)}`,
        },
      }),
    ).rejects.toThrow("trusted_producer_release_conflict");
    await expect(registry.attest(attestInput)).resolves.toMatchObject({
      status: ProducerReleaseAttestationStatus.Attested,
    });
  });
});
