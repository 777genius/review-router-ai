import {
  CurrentReviewRevisionStatus,
  type CurrentReviewRevisionPort,
  type ReviewExecutionScope,
} from "@reviewrouter/features-review-executions";
import {
  canonicalJson,
  type ReviewRunAuthorization,
} from "@reviewrouter/features-review-run-control";
import { ReviewRunAuthorityUnavailableError } from "./review-run-gateway-relay";

export function authorizationScope(
  authorization: ReviewRunAuthorization,
): ReviewExecutionScope {
  return {
    workspaceId: authorization.workspaceId,
    repositoryConnectionId: authorization.repositoryConnectionId,
    scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
    pullRequestNumber: authorization.pullRequestNumber,
  };
}

export function authorizationRevision(authorization: ReviewRunAuthorization) {
  return {
    baseSha: authorization.baseSha,
    mergeBaseSha: authorization.mergeBaseSha,
    headSha: authorization.headSha,
    reviewRevisionHash: authorization.reviewRevisionHash,
  };
}

/** Relay `checkAuthority` over the current SCM revision. `false` is a final
 * denial; only a check that could not complete (`transient`) throws the
 * retryable ReviewRunAuthorityUnavailableError. */
export function createReviewRunGatewayCurrentAuthority(
  currentRevision: CurrentReviewRevisionPort & {
    hasCurrentLocalScope(scope: ReviewExecutionScope): Promise<boolean>;
  },
) {
  return async (
    authorization: ReviewRunAuthorization,
    freshness: "full" | "local",
  ): Promise<boolean> => {
    if (freshness === "local")
      return currentRevision.hasCurrentLocalScope(
        authorizationScope(authorization),
      );
    const revision = await currentRevision.resolve(
      authorizationScope(authorization),
    );
    if (
      revision.status === CurrentReviewRevisionStatus.Unavailable &&
      revision.transient
    )
      throw new ReviewRunAuthorityUnavailableError();
    return (
      revision.status === CurrentReviewRevisionStatus.Found &&
      canonicalJson(revision.revision) ===
        canonicalJson(authorizationRevision(authorization))
    );
  };
}
