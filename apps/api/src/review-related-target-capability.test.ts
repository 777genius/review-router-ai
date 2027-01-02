import { describe, expect, it, vi } from "vitest";
import {
  ProducerReleaseState,
  ReviewProviderKind,
  relatedTargetAttestedReviewerVotes,
  type ProducerRelease,
  type ReviewRunRuntimeSnapshot,
  type ReviewRunRuntimeSnapshotV4,
} from "@reviewrouter/features-review-run-control";
import {
  relatedTargetContextExtensionV1,
  relatedTargetCodexContextExtensionV1,
  reviewActionV2PublishedSchemaDigest,
} from "@reviewrouter/protocol-review-action-v2";
import {
  createRelatedTargetCapabilityReader,
  createRelatedTargetRequirementReader,
  type QualifiedRelatedTargetCapabilitiesV2,
  type RelatedTargetAuthorization,
} from "./review-related-target-capability";

const binarySha256 = "a".repeat(64);
const voteOne = "1".repeat(64);
const voteTwo = "2".repeat(64);
const agent = { agentKind: "ocr", profileRef: "ocr-qualified", binarySha256 };
const authorization = {
  producerReleaseId: "release-1",
  schemaDigest: reviewActionV2PublishedSchemaDigest,
  providerVoteLanes: [
    { providerKind: ReviewProviderKind.Ocr, providerVoteIdentityHash: voteOne },
  ],
} satisfies RelatedTargetAuthorization;
const snapshot = {
  snapshotVersion: 4,
  producer: {
    producerReleaseId: "release-1",
    actionCommitSha: "b".repeat(40),
    runtimeCommitSha: "c".repeat(40),
  },
  primaryReviewerId: "reviewer",
  reviewers: [
    {
      reviewerId: "reviewer",
      providerVoteIdentityHash: voteOne,
      agentProfile: agent,
    },
  ],
} as unknown as ReviewRunRuntimeSnapshotV4;
const release = {
  producerReleaseId: "release-1",
  state: ProducerReleaseState.Registered,
  schemaDigest: reviewActionV2PublishedSchemaDigest,
  actionCommitSha: "b".repeat(40),
  runtimeCommitSha: "c".repeat(40),
  agentProfiles: [agent],
  relatedTargetProfile: { ...relatedTargetContextExtensionV1, binarySha256 },
} as unknown as ProducerRelease;

function reader(
  value: ProducerRelease | null = release,
  qualifiedV2?: QualifiedRelatedTargetCapabilitiesV2,
) {
  const findProducerReleaseById = vi.fn(async () => value);
  return {
    read: createRelatedTargetCapabilityReader({
      releases: { findProducerReleaseById },
      ...(qualifiedV2 ? { qualifiedV2 } : {}),
    }),
    findProducerReleaseById,
  };
}
describe("related-target capability admission", () => {
  it("issues Codex-only V3 without requiring an OCR profile or digest", async () => {
    const codex = {
      profileRef: "codex-only",
      agentKind: "codex",
      binarySha256: "b".repeat(64),
      packageVersion: "0.147.0",
      modelTransports: ["account_gateway"],
      contextGateway: true,
      cancellation: true,
    } as const;
    const codexDigest = "d".repeat(64);
    const profile = {
      version: 2,
      agents: [
        {
          agentKind: "codex",
          profileRef: codex.profileRef,
          binarySha256: codex.binarySha256,
          packageVersion: codex.packageVersion,
          capabilityContract: "codex-related-target.v1",
          capabilityDigest: codexDigest,
          manifestVersion: 3,
          manifestExtensionId: relatedTargetCodexContextExtensionV1.extensionId,
          manifestCanonicalizerDigest:
            relatedTargetCodexContextExtensionV1.canonicalizerDigest,
        },
      ],
    } as const;
    const codexRelease = {
      ...release,
      relatedTargetProfile: profile,
      agentProfiles: [codex],
    };
    const codexSnapshot = {
      ...snapshot,
      reviewers: [{ ...snapshot.reviewers[0]!, agentProfile: codex }],
    };
    const codexAuth = {
      ...authorization,
      providerVoteLanes: [
        {
          providerKind: ReviewProviderKind.Codex,
          providerVoteIdentityHash: voteOne,
        },
      ],
    };
    expect(
      relatedTargetAttestedReviewerVotes(
        codexAuth,
        codexSnapshot,
        codexRelease,
        {
          schemaDigest: reviewActionV2PublishedSchemaDigest,
          codexCapabilityDigest: codexDigest,
          codexManifestCanonicalizerDigest:
            relatedTargetCodexContextExtensionV1.canonicalizerDigest,
        },
      ),
    ).toEqual([voteOne]);
    await expect(
      reader(codexRelease).read(codexAuth, codexSnapshot),
    ).resolves.toBeUndefined();
    await expect(
      reader(codexRelease, { codexCapabilityDigest: codexDigest }).read(
        codexAuth,
        codexSnapshot,
      ),
    ).resolves.toEqual({
      version: 3,
      schemaDigest: reviewActionV2PublishedSchemaDigest,
      producerReleaseId: "release-1",
      lanes: [
        {
          providerVoteIdentityHash: voteOne,
          agentKind: "codex",
          profileRef: codex.profileRef,
          packageVersion: codex.packageVersion,
          binarySha256: codex.binarySha256,
          capabilityContract: "codex-related-target.v1",
          capabilityDigest: codexDigest,
          manifestVersion: 3,
          manifestExtensionId: relatedTargetCodexContextExtensionV1.extensionId,
          manifestCanonicalizerDigest:
            relatedTargetCodexContextExtensionV1.canonicalizerDigest,
        },
      ],
    });
    const badRelease = {
      ...codexRelease,
      relatedTargetProfile: {
        ...profile,
        agents: [
          { ...profile.agents[0], manifestCanonicalizerDigest: "f".repeat(64) },
        ],
      },
    };
    await expect(
      reader(badRelease, { codexCapabilityDigest: codexDigest }).read(
        codexAuth,
        codexSnapshot,
      ),
    ).resolves.toBeUndefined();
  });
  it("attests mixed V2 votes only with both independently supplied descriptor digests", async () => {
    const ocr = {
      ...agent,
      agentKind: "ocr",
      packageVersion: "1.13.1-rr.7",
      modelTransports: ["account_gateway"],
      contextGateway: false,
      cancellation: true,
    } as const;
    const codex = {
      profileRef: "codex-qualified",
      agentKind: "codex",
      binarySha256: "b".repeat(64),
      packageVersion: "0.147.0",
      modelTransports: ["account_gateway"],
      contextGateway: true,
      cancellation: true,
    } as const;
    const ocrDigest = "c".repeat(64),
      codexDigest = "d".repeat(64);
    const profile = {
      version: 2,
      agents: [
        {
          agentKind: "codex",
          profileRef: codex.profileRef,
          binarySha256: codex.binarySha256,
          packageVersion: codex.packageVersion,
          capabilityContract: "codex-related-target.v1",
          capabilityDigest: codexDigest,
          manifestVersion: 3,
          manifestExtensionId: relatedTargetCodexContextExtensionV1.extensionId,
          manifestCanonicalizerDigest:
            relatedTargetCodexContextExtensionV1.canonicalizerDigest,
        },
        {
          agentKind: "ocr",
          profileRef: ocr.profileRef,
          binarySha256: ocr.binarySha256,
          packageVersion: ocr.packageVersion,
          capabilityContract: "ocr-related-target.v1",
          capabilityDigest: ocrDigest,
          manifestVersion: 2,
          manifestExtensionId: relatedTargetContextExtensionV1.extensionId,
          manifestCanonicalizerDigest:
            relatedTargetContextExtensionV1.canonicalizerDigest,
        },
      ],
    } as const;
    const mixedRelease = {
      ...release,
      relatedTargetProfile: profile,
      agentProfiles: [codex, ocr],
    };
    const second = {
      ...snapshot.reviewers[0]!,
      reviewerId: "codex-reviewer",
      providerVoteIdentityHash: voteTwo,
      agentProfile: codex,
    };
    const mixedSnapshot = {
      ...snapshot,
      reviewers: [{ ...snapshot.reviewers[0]!, agentProfile: ocr }, second],
    };
    const mixedAuth = {
      ...authorization,
      providerVoteLanes: [
        ...authorization.providerVoteLanes,
        {
          providerKind: ReviewProviderKind.Codex,
          providerVoteIdentityHash: voteTwo,
        },
      ],
    };
    const expected = {
      schemaDigest: reviewActionV2PublishedSchemaDigest,
      extensionId: relatedTargetContextExtensionV1.extensionId,
      canonicalizerDigest: relatedTargetContextExtensionV1.canonicalizerDigest,
      ocrCapabilityDigest: ocrDigest,
      codexCapabilityDigest: codexDigest,
      ocrManifestCanonicalizerDigest:
        relatedTargetContextExtensionV1.canonicalizerDigest,
      codexManifestCanonicalizerDigest:
        relatedTargetCodexContextExtensionV1.canonicalizerDigest,
    };
    expect(
      relatedTargetAttestedReviewerVotes(
        mixedAuth,
        mixedSnapshot,
        mixedRelease,
        expected,
      ),
    ).toEqual([voteOne, voteTwo]);
    expect(
      relatedTargetAttestedReviewerVotes(
        mixedAuth,
        mixedSnapshot,
        mixedRelease,
        {
          schemaDigest: expected.schemaDigest,
          extensionId: expected.extensionId,
          canonicalizerDigest: expected.canonicalizerDigest,
          ocrCapabilityDigest: ocrDigest,
        },
      ),
    ).toBeUndefined();
    expect(
      relatedTargetAttestedReviewerVotes(
        mixedAuth,
        mixedSnapshot,
        mixedRelease,
        { ...expected, codexCapabilityDigest: "f".repeat(64) },
      ),
    ).toBeUndefined();
    expect(
      relatedTargetAttestedReviewerVotes(
        {
          ...mixedAuth,
          providerVoteLanes: [
            mixedAuth.providerVoteLanes[0]!,
            {
              ...mixedAuth.providerVoteLanes[1]!,
              providerKind: ReviewProviderKind.Ocr,
            },
          ],
        },
        mixedSnapshot,
        mixedRelease,
        expected,
      ),
    ).toBeUndefined();
    await expect(
      reader(mixedRelease).read(mixedAuth, mixedSnapshot),
    ).resolves.toBeUndefined();
    const qualified = reader(mixedRelease, {
      ocrCapabilityDigest: ocrDigest,
      codexCapabilityDigest: codexDigest,
    });
    await expect(qualified.read(mixedAuth, mixedSnapshot)).resolves.toEqual({
      version: 3,
      schemaDigest: reviewActionV2PublishedSchemaDigest,
      producerReleaseId: "release-1",
      lanes: [
        {
          providerVoteIdentityHash: voteOne,
          agentKind: "ocr",
          profileRef: ocr.profileRef,
          packageVersion: ocr.packageVersion,
          binarySha256: ocr.binarySha256,
          capabilityContract: "ocr-related-target.v1",
          capabilityDigest: ocrDigest,
          manifestVersion: 2,
          manifestExtensionId: relatedTargetContextExtensionV1.extensionId,
          manifestCanonicalizerDigest:
            relatedTargetContextExtensionV1.canonicalizerDigest,
        },
        {
          providerVoteIdentityHash: voteTwo,
          agentKind: "codex",
          profileRef: codex.profileRef,
          packageVersion: codex.packageVersion,
          binarySha256: codex.binarySha256,
          capabilityContract: "codex-related-target.v1",
          capabilityDigest: codexDigest,
          manifestVersion: 3,
          manifestExtensionId: relatedTargetCodexContextExtensionV1.extensionId,
          manifestCanonicalizerDigest:
            relatedTargetCodexContextExtensionV1.canonicalizerDigest,
        },
      ],
    });
    await expect(
      reader(mixedRelease, { ocrCapabilityDigest: ocrDigest }).read(
        mixedAuth,
        mixedSnapshot,
      ),
    ).resolves.toBeUndefined();
    let releaseResult!: (release: ProducerRelease) => void;
    const delayedRelease = new Promise<ProducerRelease>((resolve) => {
      releaseResult = resolve;
    });
    const mutableQualification = {
      ocrCapabilityDigest: ocrDigest,
      codexCapabilityDigest: codexDigest,
    };
    const delayedReader = createRelatedTargetCapabilityReader({
      releases: { findProducerReleaseById: async () => delayedRelease },
      qualifiedV2: mutableQualification,
    });
    const mutableAuth = structuredClone(mixedAuth);
    const mutableSnapshot = structuredClone(mixedSnapshot);
    const pending = delayedReader(mutableAuth, mutableSnapshot);
    mutableQualification.codexCapabilityDigest = "f".repeat(64);
    Object.assign(mutableAuth.providerVoteLanes[1]!, {
      providerKind: ReviewProviderKind.Ocr,
    });
    Object.assign(mutableSnapshot.reviewers[1]!.agentProfile, {
      binarySha256: "f".repeat(64),
    });
    releaseResult(mixedRelease);
    await expect(pending).resolves.toMatchObject({ version: 3 });
    expect(() =>
      reader(mixedRelease, { ocrCapabilityDigest: "invalid" }),
    ).toThrow("related_target_qualification_invalid");
  });
  it("keeps V2 capability disabled until the specific OCR descriptor is qualified", async () => {
    const fullAgent = {
      ...agent,
      agentKind: "ocr",
      packageVersion: "1.13.1-rr.7",
      modelTransports: ["account_gateway"],
      contextGateway: false,
      cancellation: true,
    } as const;
    const ocrDigest = "e".repeat(64);
    const profile = {
      version: 2,
      agents: [
        {
          agentKind: "ocr",
          profileRef: fullAgent.profileRef,
          binarySha256: fullAgent.binarySha256,
          packageVersion: fullAgent.packageVersion,
          capabilityContract: "ocr-related-target.v1",
          capabilityDigest: ocrDigest,
          manifestVersion: 2,
          manifestExtensionId: relatedTargetContextExtensionV1.extensionId,
          manifestCanonicalizerDigest:
            relatedTargetContextExtensionV1.canonicalizerDigest,
        },
      ],
    } as const;
    const versionedRelease = {
      ...release,
      relatedTargetProfile: profile,
      agentProfiles: [fullAgent],
    };
    const versionedSnapshot = {
      ...snapshot,
      reviewers: [{ ...snapshot.reviewers[0]!, agentProfile: fullAgent }],
    };
    const expected = {
      schemaDigest: reviewActionV2PublishedSchemaDigest,
      extensionId: relatedTargetContextExtensionV1.extensionId,
      canonicalizerDigest: relatedTargetContextExtensionV1.canonicalizerDigest,
      ocrManifestCanonicalizerDigest:
        relatedTargetContextExtensionV1.canonicalizerDigest,
    };
    expect(
      relatedTargetAttestedReviewerVotes(
        authorization,
        versionedSnapshot,
        versionedRelease,
        expected,
      ),
    ).toBeUndefined();
    expect(
      relatedTargetAttestedReviewerVotes(
        authorization,
        versionedSnapshot,
        versionedRelease,
        { ...expected, ocrCapabilityDigest: "f".repeat(64) },
      ),
    ).toBeUndefined();
    expect(
      relatedTargetAttestedReviewerVotes(
        authorization,
        versionedSnapshot,
        versionedRelease,
        { ...expected, ocrCapabilityDigest: ocrDigest },
      ),
    ).toEqual([voteOne]);
    await expect(
      reader(versionedRelease).read(authorization, versionedSnapshot),
    ).resolves.toBeUndefined();
    await expect(
      reader(versionedRelease, { ocrCapabilityDigest: ocrDigest }).read(
        authorization,
        versionedSnapshot,
      ),
    ).resolves.toMatchObject({
      version: 3,
      lanes: [{ providerVoteIdentityHash: voteOne, manifestVersion: 2 }],
    });
  });
  it("does not attest a lane under a different expected contract", () => {
    const expected = {
      schemaDigest: reviewActionV2PublishedSchemaDigest,
      extensionId: relatedTargetContextExtensionV1.extensionId,
      canonicalizerDigest: relatedTargetContextExtensionV1.canonicalizerDigest,
    };
    expect(
      relatedTargetAttestedReviewerVotes(
        authorization,
        snapshot,
        release,
        expected,
      ),
    ).toEqual([voteOne]);
    expect(
      relatedTargetAttestedReviewerVotes(authorization, snapshot, release, {
        ...expected,
        schemaDigest: "f".repeat(64),
      }),
    ).toBeUndefined();
    expect(
      relatedTargetAttestedReviewerVotes(authorization, snapshot, release, {
        ...expected,
        canonicalizerDigest: "f".repeat(64),
      }),
    ).toBeUndefined();
  });
  it("derives the requirement from the authorized immutable release and fails closed on missing evidence", async () => {
    const requirement = (value: ProducerRelease | null) =>
      createRelatedTargetRequirementReader({
        releases: { findProducerReleaseById: async () => value },
      })(authorization);
    await expect(requirement(release)).resolves.toBe(true);
    await expect(
      requirement({ ...release, relatedTargetProfile: null }),
    ).resolves.toBe(false);
    await expect(requirement(null)).rejects.toThrow(
      "related_target_release_unavailable",
    );
    await expect(
      requirement({ ...release, state: ProducerReleaseState.Revoked }),
    ).rejects.toThrow("related_target_release_unavailable");
    await expect(
      requirement({ ...release, schemaDigest: "d".repeat(64) }),
    ).rejects.toThrow("related_target_release_unavailable");
    let releaseResult!: (value: ProducerRelease) => void;
    const delayed = new Promise<ProducerRelease>((resolve) => {
      releaseResult = resolve;
    });
    const lookup = vi.fn(async () => delayed);
    const read = createRelatedTargetRequirementReader({
      releases: { findProducerReleaseById: lookup },
    });
    const mutableAuth = { ...authorization };
    const pending = read(mutableAuth);
    Object.assign(mutableAuth, {
      producerReleaseId: "other",
      schemaDigest: "f".repeat(64),
    });
    releaseResult(release);
    await expect(pending).resolves.toBe(true);
    expect(lookup).toHaveBeenCalledWith("release-1");
  });
  it("issues only from the registered matching release and OCR binary", async () => {
    const { read, findProducerReleaseById } = reader();
    await expect(read(authorization, snapshot)).resolves.toEqual({
      ...relatedTargetContextExtensionV1,
      binarySha256,
      producerReleaseId: "release-1",
      schemaDigest: reviewActionV2PublishedSchemaDigest,
    });
    expect(findProducerReleaseById).toHaveBeenCalledWith("release-1");
  });
  it.each([
    null,
    { ...release, state: ProducerReleaseState.Revoked },
    { ...release, relatedTargetProfile: null },
    {
      ...release,
      relatedTargetProfile: {
        ...release.relatedTargetProfile!,
        binarySha256: "d".repeat(64),
      },
    },
    {
      ...release,
      relatedTargetProfile: {
        ...release.relatedTargetProfile!,
        canonicalizerDigest: "d".repeat(64),
      },
    },
    { ...release, agentProfiles: [] },
    { ...release, actionCommitSha: "d".repeat(40) },
  ])("denies absent, revoked or mismatched release evidence", async (bad) => {
    await expect(
      reader(bad).read(authorization, snapshot),
    ).resolves.toBeUndefined();
  });
  it("issues a sorted vote-bound capability for every attested OCR reviewer", async () => {
    const second = {
      ...snapshot.reviewers[0]!,
      reviewerId: "reviewer-2",
      providerVoteIdentityHash: voteTwo,
    };
    const multi = { ...snapshot, reviewers: [snapshot.reviewers[0]!, second] };
    const multiAuth = {
      ...authorization,
      providerVoteLanes: [
        {
          providerKind: ReviewProviderKind.Ocr,
          providerVoteIdentityHash: voteTwo,
        },
        {
          providerKind: ReviewProviderKind.Ocr,
          providerVoteIdentityHash: voteOne,
        },
      ],
    };
    const capability = {
      ...relatedTargetContextExtensionV1,
      binarySha256,
      producerReleaseId: "release-1",
      schemaDigest: reviewActionV2PublishedSchemaDigest,
    };
    await expect(reader().read(multiAuth, multi)).resolves.toEqual({
      version: 2,
      lanes: [
        { providerVoteIdentityHash: voteOne, ...capability },
        { providerVoteIdentityHash: voteTwo, ...capability },
      ],
    });
  });
  it("denies old schemas, duplicated or unauthorized votes and mixed unattested reviewers", async () => {
    const { read } = reader();
    await expect(
      read({ ...authorization, schemaDigest: "d".repeat(64) }, snapshot),
    ).resolves.toBeUndefined();
    const second = {
      ...snapshot.reviewers[0]!,
      reviewerId: "reviewer-2",
      providerVoteIdentityHash: voteTwo,
    };
    const multi = { ...snapshot, reviewers: [snapshot.reviewers[0]!, second] };
    const multiAuth = {
      ...authorization,
      providerVoteLanes: [
        {
          providerKind: ReviewProviderKind.Ocr,
          providerVoteIdentityHash: voteOne,
        },
        {
          providerKind: ReviewProviderKind.Ocr,
          providerVoteIdentityHash: voteTwo,
        },
      ],
    };
    await expect(
      read(authorization, {
        ...snapshot,
        reviewers: [snapshot.reviewers[0], snapshot.reviewers[0]],
      } as ReviewRunRuntimeSnapshot),
    ).resolves.toBeUndefined();
    await expect(read(authorization, multi)).resolves.toBeUndefined();
    await expect(
      read(
        {
          ...multiAuth,
          providerVoteLanes: [
            multiAuth.providerVoteLanes[0]!,
            multiAuth.providerVoteLanes[0]!,
          ],
        },
        multi,
      ),
    ).resolves.toBeUndefined();
    await expect(
      read(multiAuth, {
        ...multi,
        reviewers: [
          multi.reviewers[0]!,
          { ...second, agentProfile: { ...agent, agentKind: "codex" } },
        ],
      } as ReviewRunRuntimeSnapshot),
    ).resolves.toBeUndefined();
    await expect(
      read(multiAuth, {
        ...multi,
        reviewers: [
          multi.reviewers[0]!,
          {
            ...second,
            agentProfile: { ...agent, binarySha256: "d".repeat(64) },
          },
        ],
      } as ReviewRunRuntimeSnapshot),
    ).resolves.toBeUndefined();
  });
});
