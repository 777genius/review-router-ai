import { GitLabProtectedReviewRevisionGateway } from "@reviewrouter/features-gitlab-integration";
import type { GitLabReviewIngressAuthority } from "./gitlab-review-request-ingress";
import type {
  GitLabReviewIngressScope,
  GitLabReviewIngressScopes,
} from "./gitlab-review-ingress-scope";
import type { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

/** Bound to one project, its current identity epoch and its server-side grant. */
export class GitLabReviewIngressAuthorityAdapter implements GitLabReviewIngressAuthority {
  constructor(
    private readonly scopes: Pick<
      GitLabReviewIngressScopes,
      "read" | "canRequest"
    >,
    private readonly leases: Pick<
      GitLabAutomationCredentialLeases,
      "acquireProject"
    >,
    private readonly clientId: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async open(projectId: string) {
    const initial = await this.scopes.read(projectId, this.clientId);
    const lease = await this.leases.acquireProject({
      purpose: "ingress",
      projectId,
      workspaceId: initial.workspaceId,
      repositoryConnectionId: initial.repositoryConnectionId,
      scmRepositoryIdentityId: initial.scmRepositoryIdentityId,
      userId: initial.userId,
      authorizationId: initial.authorizationId,
      externalUserId: initial.externalUserId,
    });
    const scope = await this.scopes.read(projectId, this.clientId);
    if (
      !sameScope(initial, scope, false) ||
      lease.userId !== scope.userId ||
      lease.authorizationId !== scope.authorizationId ||
      lease.externalUserId !== scope.externalUserId ||
      lease.revision !== scope.authorizationRevision
    )
      throw new Error("gitlab_review_ingress_scope_changed");
    const assertCurrent = async () => {
      await lease.assertCurrent();
      const current = await this.scopes.read(projectId, this.clientId);
      if (!sameScope(scope, current, true))
        throw new Error("gitlab_review_ingress_scope_changed");
      await lease.assertCurrent();
    };
    await assertCurrent();
    const revisions = new GitLabProtectedReviewRevisionGateway(
      lease.accessToken,
      gitLabDotCom(this.fetchImpl),
    );
    return {
      projectId,
      workspaceId: scope.workspaceId,
      repositoryConnectionId: scope.repositoryConnectionId,
      scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
      fullName: scope.fullName,
      assertCurrent,
      canRequest: async () => {
        await assertCurrent();
        return this.scopes.canRequest(scope);
      },
      readMergeRequest: (iid: number) =>
        revisions.readForIngress({ projectId, mergeRequestIid: String(iid) }),
      readRevision: (iid: number) =>
        revisions.read({ projectId, mergeRequestIid: String(iid) }),
    };
  }
}

function sameScope(
  a: GitLabReviewIngressScope,
  b: GitLabReviewIngressScope,
  checkRevision: boolean,
) {
  return (
    a.projectId === b.projectId &&
    a.workspaceId === b.workspaceId &&
    a.repositoryConnectionId === b.repositoryConnectionId &&
    a.scmRepositoryIdentityId === b.scmRepositoryIdentityId &&
    a.fullName === b.fullName &&
    a.archived === b.archived &&
    a.userId === b.userId &&
    a.authorizationId === b.authorizationId &&
    a.externalUserId === b.externalUserId &&
    a.bindingVersion === b.bindingVersion &&
    (!checkRevision || a.authorizationRevision === b.authorizationRevision)
  );
}
