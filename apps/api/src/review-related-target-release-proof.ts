import {
  parseProducerRelatedTargetProfile,
  parseReviewAgentProfiles,
  parseReviewRunRuntimeSnapshot,
  type ReviewRunAuthorization,
} from "@reviewrouter/features-review-run-control";
import {
  relatedTargetAttestedReviewerVotes,
  type QualifiedRelatedTargetCapabilitiesV2,
  type RelatedTargetAuthorization,
} from "./review-related-target-capability";

type ReleaseRow = Readonly<{
  producerReleaseId: string;
  state: string;
  schemaDigest: string;
  actionCommitSha: string;
  runtimeCommitSha: string;
  relatedTargetProfile: unknown;
  agentProfilesJson: string | null;
}>;

/** Rechecked under the caller's release-row lock at every effect boundary. */
export function isRelatedTargetReleaseAttested(
  release: ReleaseRow,
  authorization: RelatedTargetAuthorization &
    Pick<ReviewRunAuthorization, "runtimeSnapshotCanonicalJson">,
  vote: string,
  qualifiedV2?: QualifiedRelatedTargetCapabilitiesV2,
): boolean {
  try {
    const runtime = parseReviewRunRuntimeSnapshot(
      authorization.runtimeSnapshotCanonicalJson,
    );
    if (!runtime || runtime.snapshotVersion !== 4 || !release.agentProfilesJson)
      return false;
    const profile = parseProducerRelatedTargetProfile(
      release.relatedTargetProfile,
    );
    const agents = parseReviewAgentProfiles(
      JSON.parse(release.agentProfilesJson),
    );
    const votes = relatedTargetAttestedReviewerVotes(
      authorization,
      runtime,
      {
        ...release,
        relatedTargetProfile: profile,
        agentProfiles: agents,
      },
      qualifiedV2,
    );
    return votes?.includes(vote) ?? false;
  } catch {
    return false;
  }
}
