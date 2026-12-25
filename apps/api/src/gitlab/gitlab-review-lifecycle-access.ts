import {
  canonicalJson,
  reviewRunGatewayOwnedIdentity,
  type ManageReviewRunAuthorizations,
  type ReviewRunAuthorization,
} from "@reviewrouter/features-review-run-control";
import {
  LiveReviewPublicationLifecycleStatus,
  type ReviewPublicationScope,
} from "@reviewrouter/features-review-publishing/v2";
import type { GitLabReviewPublicationLifecycleAdapter } from "@reviewrouter/features-review-publishing/v2/composition";
import type { GitLabRuntimeConfigTarget } from "../review-run-gateway-checkout";

/** Return bot-owned discussion facts only to the currently authorized GitLab run. */
export function createGitLabReviewLifecycleAccess(input: {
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
  readonly readInventory: (
    scope: ReviewPublicationScope,
  ) => ReturnType<GitLabReviewPublicationLifecycleAdapter["resolveForReview"]>;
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
    throw new Error("gitlab_review_lifecycle_policy_invalid");
  return Object.freeze({
    modelTransport: "gitlab_lifecycle" as const,
    maxInFlight: input.maxInFlight,
    timeoutMs: input.timeoutMs,
    async issue(token: string, signal: AbortSignal) {
      const deadline = performance.now() + input.timeoutMs;
      const checked = async <T>(operation: () => Promise<T>): Promise<T> => {
        if (signal.aborted || performance.now() >= deadline)
          throw new Error("gitlab_review_lifecycle_unavailable");
        const value = await operation();
        if (signal.aborted || performance.now() >= deadline)
          throw new Error("gitlab_review_lifecycle_unavailable");
        return value;
      };
      const resolve = () =>
        checked(() =>
          input.authorizations.resolveReviewRunAuthorizationToken({ token }),
        );
      const first = await resolve();
      if (first.status !== "valid")
        throw new Error("gitlab_review_lifecycle_unavailable");
      const auth = first.authorization;
      const target = await checked(() => input.readTarget(auth));
      if (
        !target ||
        !(await checked(() => input.confirmAuthority(token, auth, target)))
      )
        throw new Error("gitlab_review_lifecycle_unavailable");
      const inventory = await checked(() =>
        input.readInventory({
          workspaceId: auth.workspaceId,
          repositoryConnectionId: auth.repositoryConnectionId,
          scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
          pullRequestNumber: auth.pullRequestNumber,
        }),
      );
      if (
        inventory.status !== LiveReviewPublicationLifecycleStatus.Available ||
        inventory.reviewedHeadSha !== auth.headSha ||
        inventory.targets.length !== inventory.observations.length
      )
        throw new Error("gitlab_review_lifecycle_unavailable");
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
        throw new Error("gitlab_review_lifecycle_unavailable");
      const observations = new Map(
        inventory.observations.map((item) => [item.targetId, item]),
      );
      if (observations.size !== inventory.targets.length)
        throw new Error("gitlab_review_lifecycle_unavailable");
      const targets = inventory.targets.map((item) => {
        const observation = observations.get(item.targetId);
        if (!observation)
          throw new Error("gitlab_review_lifecycle_unavailable");
        return {
          ...item,
          ...observation,
          parentCreatedAt: item.parentCreatedAt.toISOString(),
          lastRelevantChangeAt: item.lastRelevantChangeAt.toISOString(),
        };
      });
      const result = {
        protocolVersion: 1 as const,
        reviewedHeadSha: inventory.reviewedHeadSha,
        commandLedgerWatermark: inventory.commandLedgerWatermark.toString(),
        targets,
      };
      if (Buffer.byteLength(JSON.stringify(result), "utf8") > 4_000_000)
        throw new Error("gitlab_review_lifecycle_unavailable");
      return result;
    },
  });
}
