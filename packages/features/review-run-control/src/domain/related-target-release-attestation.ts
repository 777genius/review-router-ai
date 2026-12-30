import {
  canonicalJson,
  ProducerReleaseState,
  ReviewProviderKind,
} from "./review-run-control-types";
import {
  assertRelatedTargetProfileAgents,
  type ProducerRelatedTargetProfile,
} from "./producer-release";
import type { ReviewAgentProfile } from "./review-agent-profile";
import type { ReviewRunAuthorization } from "./review-run-authorization";
import type { ReviewRunRuntimeSnapshotV4 } from "./review-run-runtime-snapshot";

export type RelatedTargetAuthorization = Pick<
  ReviewRunAuthorization,
  "producerReleaseId" | "schemaDigest" | "providerVoteLanes"
>;
export type RelatedTargetAttestationRelease = Readonly<{
  producerReleaseId: string;
  state: string;
  schemaDigest: string;
  actionCommitSha: string;
  runtimeCommitSha: string;
  relatedTargetProfile?: ProducerRelatedTargetProfile | null;
  agentProfiles: readonly ReviewAgentProfile[] | null;
}>;
export type RelatedTargetAttestationExpectation = Readonly<{
  schemaDigest: string;
  /** Required only for the legacy OCR V1 profile. */
  extensionId?: string;
  canonicalizerDigest?: string;
  /** Required for V2 OCR entries; omit until that descriptor is qualified. */
  ocrCapabilityDigest?: string;
  /** Required for V2 Codex entries; omit until that descriptor is qualified. */
  codexCapabilityDigest?: string;
  /** Independently generated per-agent manifest canonicalizer digests. */
  ocrManifestCanonicalizerDigest?: string;
  codexManifestCanonicalizerDigest?: string;
}>;

/** Checks the complete captured roster, including authorized votes and exact
 * release profiles. V2 agents require caller-supplied qualified digests; never
 * derive these expectations from the release being checked. */
export function relatedTargetAttestedReviewerVotes(
  authorization: RelatedTargetAuthorization,
  snapshot: ReviewRunRuntimeSnapshotV4,
  release: RelatedTargetAttestationRelease,
  expected: RelatedTargetAttestationExpectation,
): readonly string[] | undefined {
  const profile = release.relatedTargetProfile;
  const reviewers = snapshot.reviewers;
  const lanes = authorization.providerVoteLanes;
  if (
    !Array.isArray(reviewers) ||
    reviewers.length === 0 ||
    reviewers.length > 16 ||
    !Array.isArray(lanes) ||
    lanes.length !== reviewers.length ||
    snapshot.primaryReviewerId !== reviewers[0]?.reviewerId ||
    release.state !== ProducerReleaseState.Registered ||
    release.producerReleaseId !== authorization.producerReleaseId ||
    release.producerReleaseId !== snapshot.producer.producerReleaseId ||
    release.schemaDigest !== authorization.schemaDigest ||
    release.schemaDigest !== expected.schemaDigest ||
    release.actionCommitSha !== snapshot.producer.actionCommitSha ||
    release.runtimeCommitSha !== snapshot.producer.runtimeCommitSha ||
    !profile ||
    !release.agentProfiles ||
    (!("version" in profile) &&
      (profile.extensionId !== expected.extensionId ||
        profile.canonicalizerDigest !== expected.canonicalizerDigest))
  )
    return undefined;
  try {
    assertRelatedTargetProfileAgents(profile, release.agentProfiles);
  } catch {
    return undefined;
  }
  const votes = new Set<string>();
  const ids = new Set<string>();
  for (const reviewer of reviewers) {
    const vote = reviewer.providerVoteIdentityHash;
    const agentKind = reviewer.agentProfile.agentKind;
    const providerKind =
      agentKind === "ocr"
        ? ReviewProviderKind.Ocr
        : agentKind === "codex"
          ? ReviewProviderKind.Codex
          : undefined;
    const expectedDigest =
      agentKind === "ocr"
        ? expected.ocrCapabilityDigest
        : agentKind === "codex"
          ? expected.codexCapabilityDigest
          : undefined;
    const expectedContract =
      agentKind === "ocr"
        ? "ocr-related-target.v1"
        : agentKind === "codex"
          ? "codex-related-target.v1"
          : undefined;
    const expectedManifestDigest =
      agentKind === "ocr"
        ? expected.ocrManifestCanonicalizerDigest
        : agentKind === "codex"
          ? expected.codexManifestCanonicalizerDigest
          : undefined;
    const expectedManifestVersion =
      agentKind === "ocr" ? 2 : agentKind === "codex" ? 3 : undefined;
    const expectedManifestExtension =
      agentKind === "ocr"
        ? "related-target-context.v1"
        : agentKind === "codex"
          ? "related-target-codex-context.v1"
          : undefined;
    if (
      typeof vote !== "string" ||
      !/^[a-f0-9]{64}$/.test(vote) ||
      votes.has(vote) ||
      !reviewer.reviewerId ||
      ids.has(reviewer.reviewerId) ||
      providerKind === undefined ||
      !("version" in profile
        ? profile.agents.some(
            (entry) =>
              entry.agentKind === agentKind &&
              entry.capabilityContract === expectedContract &&
              expectedDigest !== undefined &&
              entry.capabilityDigest === expectedDigest &&
              entry.manifestVersion === expectedManifestVersion &&
              entry.manifestExtensionId === expectedManifestExtension &&
              expectedManifestDigest !== undefined &&
              entry.manifestCanonicalizerDigest === expectedManifestDigest &&
              entry.profileRef === reviewer.agentProfile.profileRef &&
              entry.binarySha256 === reviewer.agentProfile.binarySha256 &&
              entry.packageVersion === reviewer.agentProfile.packageVersion,
          )
        : agentKind === "ocr" &&
          reviewer.agentProfile.binarySha256 === profile.binarySha256) ||
      lanes.filter(
        (lane) =>
          lane.providerKind === providerKind &&
          lane.providerVoteIdentityHash === vote,
      ).length !== 1 ||
      !release.agentProfiles.some(
        (agent) =>
          agent.agentKind === agentKind &&
          canonicalJson(agent) === canonicalJson(reviewer.agentProfile),
      )
    )
      return undefined;
    votes.add(vote);
    ids.add(reviewer.reviewerId);
  }
  return Object.freeze([...votes].sort());
}
