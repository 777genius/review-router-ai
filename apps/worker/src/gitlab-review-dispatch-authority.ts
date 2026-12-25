import {
  GitLabInstallationGateway,
  GitLabProtectedReviewJobGateway,
  GitLabProtectedReviewPipelineGateway,
  GitLabProtectedReviewRevisionGateway,
} from "@reviewrouter/features-gitlab-integration";
import {
  ReviewRequestedIntentState,
  type ReviewRequestedIntent,
} from "@reviewrouter/features-review-executions";
import type { GitLabReviewDispatchScope } from "./gitlab-review-dispatch-scope";
import type { GitLabReviewDispatchAuthority } from "./gitlab-review-requested-dispatch-gateway";
import { resolveGitLabManagedBranch } from "./gitlab-managed-branch-scope";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

type Scope = Awaited<ReturnType<GitLabReviewDispatchScope["read"]>>;

/** Implementations own OAuth refresh fencing and must never return a token
 * outside the server worker. */
export interface GitLabDispatchCredentialLeases {
  acquire(input: {
    readonly intent: ReviewRequestedIntent;
    readonly scope: Scope;
    readonly signal?: AbortSignal | undefined;
  }): Promise<{
    readonly userId: string;
    readonly authorizationId: string;
    readonly revision: number;
    readonly externalUserId: string;
    readonly accessToken: string;
    readonly assertCurrent: () => Promise<void>;
  }>;
}

export class GitLabReviewDispatchAuthorityAdapter implements GitLabReviewDispatchAuthority {
  constructor(
    private readonly scopes: Pick<
      GitLabReviewDispatchScope,
      "read" | "assertCurrent"
    >,
    private readonly leases: GitLabDispatchCredentialLeases,
    private readonly clientId: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async open(intent: ReviewRequestedIntent, signal?: AbortSignal) {
    signal?.throwIfAborted();
    let scope = await this.scopes.read({ intent, clientId: this.clientId });
    signal?.throwIfAborted();
    const lease = await this.leases.acquire({ intent, scope, signal });
    // A successful rotating refresh advances the authorization revision.
    // Re-read durable ownership before accepting the newly issued lease.
    if (lease.revision !== scope.authorizationRevision)
      scope = await this.scopes.read({ intent, clientId: this.clientId });
    if (
      lease.userId !== scope.userId ||
      lease.authorizationId !== scope.authorizationId ||
      lease.revision !== scope.authorizationRevision ||
      lease.externalUserId !== scope.externalUserId ||
      !lease.accessToken ||
      lease.accessToken !== lease.accessToken.trim()
    )
      throw new Error("gitlab_review_grant_scope_mismatch");
    const purpose =
      intent.state === ReviewRequestedIntentState.Superseded ||
      intent.state === ReviewRequestedIntentState.Terminal
        ? ("cleanup" as const)
        : ("active" as const);
    const assertCurrent = async () => {
      signal?.throwIfAborted();
      await lease.assertCurrent();
      await this.scopes.assertCurrent({
        intent,
        clientId: this.clientId,
        expected: scope,
        purpose,
      });
      await lease.assertCurrent();
      signal?.throwIfAborted();
    };
    await assertCurrent();
    const managedBranch = resolveGitLabManagedBranch(scope);
    return {
      projectId: scope.projectId,
      fullName: scope.fullName,
      expectedTargetBranch: scope.targetBranch ?? undefined,
      ...(managedBranch ? { managedBranch } : {}),
      managedBranchRuntimeImage: scope.managedBranchRuntimeImage,
      installation: new GitLabInstallationGateway({
        token: lease.accessToken,
        tokenAuthMode: "bearer",
        instance: gitLabDotCom(this.fetchImpl),
        assertCurrent,
      }),
      revisions: new GitLabProtectedReviewRevisionGateway(
        lease.accessToken,
        gitLabDotCom(this.fetchImpl),
      ),
      pipelines: new GitLabProtectedReviewPipelineGateway(
        lease.accessToken,
        gitLabDotCom(this.fetchImpl),
      ),
      jobs: new GitLabProtectedReviewJobGateway(
        lease.accessToken,
        gitLabDotCom(this.fetchImpl),
      ),
      assertCurrent,
    };
  }
}
