import {
  ProducerReleaseState,
  type ProducerReleaseQueryPort,
  type ReviewRunAuthorizationQueryPort,
} from "@reviewrouter/features-review-run-control";
import type { ReviewPublicationPermitIdentity } from "@reviewrouter/features-review-publishing/v2";

/** A registered producer profile is immutable and is the rollout authority. */
export function createRelatedTargetPublicationRequirementReader(
  input: Readonly<{
    authorizations: Pick<
      ReviewRunAuthorizationQueryPort,
      "findReviewRunAuthorizationById"
    >;
    releases: Pick<ProducerReleaseQueryPort, "findProducerReleaseById">;
  }>,
) {
  return async (permit: ReviewPublicationPermitIdentity): Promise<boolean> => {
    const authorization =
      await input.authorizations.findReviewRunAuthorizationById(
        permit.authorizationId,
      );
    if (
      !authorization ||
      authorization.authorizationId !== permit.authorizationId ||
      authorization.workspaceId !== permit.workspaceId ||
      authorization.repositoryConnectionId !== permit.repositoryConnectionId ||
      authorization.scmRepositoryIdentityId !==
        permit.scmRepositoryIdentityId ||
      authorization.pullRequestNumber !== permit.pullRequestNumber ||
      authorization.producerReleaseId !== permit.producerReleaseId ||
      authorization.headSha !== permit.reviewedHeadSha ||
      authorization.reviewRevisionHash !== permit.reviewRevisionHash
    )
      throw new Error("related_target_publication_authorization_unavailable");
    const release = await input.releases.findProducerReleaseById(
      permit.producerReleaseId,
    );
    if (
      !release ||
      release.state !== ProducerReleaseState.Registered ||
      release.producerReleaseId !== permit.producerReleaseId ||
      release.schemaDigest !== authorization.schemaDigest
    )
      throw new Error("related_target_publication_release_unavailable");
    return release.relatedTargetProfile != null;
  };
}
