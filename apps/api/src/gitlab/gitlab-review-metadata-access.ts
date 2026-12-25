import {
  canonicalJson,
  reviewRunGatewayOwnedIdentity,
  type ManageReviewRunAuthorizations,
  type ReviewRunAuthorization,
} from "@reviewrouter/features-review-run-control";
import type { GitLabCurrentReviewRevision } from "./gitlab-current-review-revision";
import type { GitLabRuntimeConfigTarget } from "../review-run-gateway-checkout";

/** Protect metadata with the same authority and frozen-snapshot gate as runtime configuration. */
export function createGitLabReviewMetadataAccess(input: {
  readonly authorizations: Pick<
    ManageReviewRunAuthorizations,
    "resolveReviewRunAuthorizationToken"
  >;
  readonly readTarget: (
    authorization: ReviewRunAuthorization,
  ) => Promise<GitLabRuntimeConfigTarget | null>;
  readonly confirmAuthority: (
    token: string,
    authorization: ReviewRunAuthorization,
    target: GitLabRuntimeConfigTarget,
  ) => Promise<boolean>;
  readonly readMetadata: GitLabCurrentReviewRevision["readReviewMetadata"];
  readonly maxInFlight: number;
  readonly timeoutMs: number;
}) {
  if (
    !Number.isInteger(input.maxInFlight) ||
    input.maxInFlight < 1 ||
    input.maxInFlight > 4 ||
    !Number.isInteger(input.timeoutMs) ||
    input.timeoutMs < 1 ||
    input.timeoutMs > 30_000
  )
    throw new Error("gitlab_review_metadata_policy_invalid");
  return Object.freeze({
    modelTransport: "gitlab_metadata" as const,
    maxInFlight: input.maxInFlight,
    timeoutMs: input.timeoutMs,
    async issue(token: string, signal: AbortSignal) {
      const deadline = performance.now() + input.timeoutMs;
      const checked = async <T>(operation: () => Promise<T>): Promise<T> => {
        if (signal.aborted || performance.now() >= deadline)
          throw new Error("gitlab_review_metadata_unavailable");
        const value = await operation();
        if (signal.aborted || performance.now() >= deadline)
          throw new Error("gitlab_review_metadata_unavailable");
        return value;
      };
      const resolve = () =>
        checked(() =>
          input.authorizations.resolveReviewRunAuthorizationToken({ token }),
        );
      const first = await resolve();
      if (first.status !== "valid")
        throw new Error("gitlab_review_metadata_unavailable");
      const auth = first.authorization;
      const target = await checked(() => input.readTarget(auth));
      if (
        !target ||
        !(await checked(() => input.confirmAuthority(token, auth, target)))
      )
        throw new Error("gitlab_review_metadata_unavailable");
      const metadata = await checked(() =>
        input.readMetadata({
          workspaceId: auth.workspaceId,
          repositoryConnectionId: auth.repositoryConnectionId,
          scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
          pullRequestNumber: auth.pullRequestNumber,
        }),
      );
      if (
        !metadata ||
        metadata.number !== auth.pullRequestNumber ||
        metadata.baseSha !== auth.baseSha ||
        metadata.mergeBaseSha !== auth.mergeBaseSha ||
        metadata.headSha !== auth.headSha
      )
        throw new Error("gitlab_review_metadata_unavailable");
      const fresh = await resolve();
      if (
        fresh.status !== "valid" ||
        fresh.authorization.authorizationId !== auth.authorizationId ||
        fresh.authorization.version !== auth.version ||
        fresh.authorization.runtimeSnapshotCanonicalJson !==
          auth.runtimeSnapshotCanonicalJson ||
        canonicalJson(reviewRunGatewayOwnedIdentity(fresh.authorization)) !==
          canonicalJson(reviewRunGatewayOwnedIdentity(auth)) ||
        canonicalJson(
          await checked(() => input.readTarget(fresh.authorization)),
        ) !== canonicalJson(target) ||
        !(await checked(() => input.confirmAuthority(token, auth, target)))
      )
        throw new Error("gitlab_review_metadata_unavailable");
      return metadata;
    },
  });
}
