import {
  ProducerReleaseState,
  ScmProvider,
  type ProducerReleaseQueryPort,
  type ReviewRunAuthorizationQueryPort,
  type ScmRepositoryIdentityQueryPort,
} from "@reviewrouter/features-review-run-control";
import {
  ReviewV2ScmProvider,
  type ReviewPublicationPermitIdentity,
} from "@reviewrouter/features-review-publishing/v2";

/** A registered producer profile is immutable and is the rollout authority. */
export function createRelatedTargetPublicationRequirementReader(
  input: Readonly<{
    authorizations: Pick<
      ReviewRunAuthorizationQueryPort,
      "findReviewRunAuthorizationById"
    >;
    releases: Pick<ProducerReleaseQueryPort, "findProducerReleaseById">;
    identities: Pick<
      ScmRepositoryIdentityQueryPort,
      "findScmRepositoryIdentityById"
    >;
  }>,
) {
  return async (
    permit: ReviewPublicationPermitIdentity,
    provider: ReviewV2ScmProvider,
  ): Promise<boolean> => {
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
    const identity = await input.identities.findScmRepositoryIdentityById(
      permit.scmRepositoryIdentityId,
    );
    if (
      !identity ||
      identity.scmRepositoryIdentityId !== permit.scmRepositoryIdentityId ||
      identity.currentWorkspaceId !== permit.workspaceId ||
      identity.currentRepositoryConnectionId !==
        permit.repositoryConnectionId ||
      (identity.provider === ScmProvider.GitHub &&
        provider !== ReviewV2ScmProvider.GitHub) ||
      (identity.provider === ScmProvider.GitLab &&
        provider !== ReviewV2ScmProvider.GitLab) ||
      (identity.provider !== ScmProvider.GitHub &&
        identity.provider !== ScmProvider.GitLab)
    )
      throw new Error("related_target_publication_identity_unavailable");
    return (
      identity.provider === ScmProvider.GitLab &&
      release.relatedTargetProfile != null
    );
  };
}
