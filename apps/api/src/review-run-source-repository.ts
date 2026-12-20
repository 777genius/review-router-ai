import type { ReviewRunAuthorization } from "@reviewrouter/features-review-run-control";
import type {
  GitLabRuntimeConfigTarget,
  ReviewRunGatewayCheckoutTarget,
} from "./review-run-gateway-checkout";

/** The run's current source repository, proven only by server-held bindings.
 * Nothing supplied by the runtime request (base URL, project, repository name)
 * takes part in this decision. */
export type ReviewRunSourceRepository =
  | Readonly<{ provider: "github"; target: ReviewRunGatewayCheckoutTarget }>
  | Readonly<{ provider: "gitlab"; target: GitLabRuntimeConfigTarget }>;

type SourceAuthorization = Pick<
  ReviewRunAuthorization,
  "workspaceId" | "repositoryConnectionId" | "scmRepositoryIdentityId"
>;

/** One provider-neutral gate over the existing strict per-provider readers.
 * Each reader pins its own provider, trusted source base URL, current identity
 * binding, selected/non-archived repository and active installation; a row the
 * reader returns must still belong to the authorized repository identity. */
export function createReviewRunSourceRepositoryResolver<
  A extends SourceAuthorization,
>(readers: {
  readonly github: (
    authorization: A,
  ) => Promise<ReviewRunGatewayCheckoutTarget | null>;
  readonly gitlab: (
    authorization: A,
  ) => Promise<GitLabRuntimeConfigTarget | null>;
}): (authorization: A) => Promise<ReviewRunSourceRepository | null> {
  return async (authorization) => {
    const github = await readers.github(authorization);
    if (github) return { provider: "github", target: github };
    const gitlab = await readers.gitlab(authorization);
    if (
      !gitlab ||
      gitlab.repositoryConnectionId !== authorization.repositoryConnectionId ||
      gitlab.scmRepositoryIdentityId !== authorization.scmRepositoryIdentityId
    )
      return null;
    return { provider: "gitlab", target: gitlab };
  };
}
