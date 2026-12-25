import type { PrismaClient } from "@reviewrouter/platform-db";
import { GitLabProtectedReviewRevisionGateway } from "@reviewrouter/features-gitlab-integration";
import type { ReviewPublicationScope } from "@reviewrouter/features-review-publishing/v2";
import type {
  GitLabReviewIngressScope,
  GitLabReviewIngressScopes,
} from "./gitlab-review-ingress-scope";
import type { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import { gitLabDotCom, gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";

/** Read GitLab lifecycle facts under the existing fenced server-side OAuth lease. */
export class GitLabPublicationLifecycleAuthority {
  constructor(
    private readonly prisma: Pick<
      PrismaClient,
      "repositoryConnection" | "$queryRaw"
    >,
    private readonly scopes: Pick<GitLabReviewIngressScopes, "read">,
    private readonly leases: Pick<
      GitLabAutomationCredentialLeases,
      "acquireProject"
    >,
    private readonly clientId: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async open(scope: ReviewPublicationScope) {
    const repository = await this.prisma.repositoryConnection.findFirst({
      where: {
        id: scope.repositoryConnectionId,
        workspaceId: scope.workspaceId,
        scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
        provider: "gitlab",
        sourceBaseUrl: gitLabDotComBaseUrl,
        selected: true,
        archived: false,
      },
      select: { externalRepositoryId: true },
    });
    if (!repository) throw new Error("gitlab_publication_scope_unavailable");
    const projectId = repository.externalRepositoryId;
    const initial = await this.scopes.read(projectId, this.clientId);
    if (!matchesPublicationScope(initial, scope))
      throw new Error("gitlab_publication_scope_unavailable");
    const lease = await this.leases.acquireProject({
      purpose: "inventory",
      projectId,
      workspaceId: initial.workspaceId,
      repositoryConnectionId: initial.repositoryConnectionId,
      scmRepositoryIdentityId: initial.scmRepositoryIdentityId,
      userId: initial.userId,
      authorizationId: initial.authorizationId,
      externalUserId: initial.externalUserId,
    });
    const current = await this.scopes.read(projectId, this.clientId);
    if (
      !sameIdentity(initial, current) ||
      !matchesPublicationScope(current, scope) ||
      lease.userId !== current.userId ||
      lease.authorizationId !== current.authorizationId ||
      lease.externalUserId !== current.externalUserId ||
      lease.revision !== current.authorizationRevision
    )
      throw new Error("gitlab_publication_scope_unavailable");
    const readBot = async () => {
      const rows = await this.prisma.$queryRaw<Array<{ accountId: string }>>`
        SELECT p."accountId" FROM "GitLabProjectProvisioning" p
        WHERE p."sourceBaseUrl" = ${gitLabDotComBaseUrl} AND p."projectId" = ${projectId} AND p."workspaceId" = ${current.workspaceId}
          AND p."userId" = ${current.userId} AND p."authorizationId" = ${current.authorizationId}
          AND p."phase" = 'completed' AND p."accountId" IS NOT NULL
      `;
      if (
        rows.length !== 1 ||
        !/^[1-9][0-9]{0,15}$/u.test(rows[0]!.accountId) ||
        !Number.isSafeInteger(Number(rows[0]!.accountId))
      )
        throw new Error("gitlab_publication_scope_unavailable");
      return rows[0]!.accountId;
    };
    const botUserId = await readBot();
    const assertCurrent = async () => {
      await lease.assertCurrent();
      const fresh = await this.scopes.read(projectId, this.clientId);
      if (
        !sameIdentity(current, fresh) ||
        fresh.authorizationRevision !== lease.revision ||
        (await readBot()) !== botUserId
      )
        throw new Error("gitlab_publication_scope_unavailable");
      await lease.assertCurrent();
    };
    await assertCurrent();
    const gateway = new GitLabProtectedReviewRevisionGateway(
      lease.accessToken,
      gitLabDotCom(this.fetchImpl),
    );
    const request = {
      projectId,
      mergeRequestIid: String(scope.pullRequestNumber),
    };
    const fenced = async <T>(read: () => Promise<T>): Promise<T> => {
      await assertCurrent();
      const value = await read();
      await assertCurrent();
      return value;
    };
    // The caller compares every field with the permit, so a change during the
    // read already fails there. A second full read would only cost requests.
    const readCurrentRevision = () => fenced(() => gateway.read(request));
    return {
      projectId,
      botUserId,
      token: lease.accessToken,
      credentialUserId: lease.externalUserId,
      credentialMode: "bearer" as const,
      assertCurrent,
      readCurrentRevision,
      /** Head of the open merge request only; the base needs the full revision. */
      readCurrentHead: () => fenced(() => gateway.readHead(request)),
    };
  }
}

function matchesPublicationScope(
  identity: GitLabReviewIngressScope,
  scope: ReviewPublicationScope,
): boolean {
  return (
    identity.workspaceId === scope.workspaceId &&
    identity.repositoryConnectionId === scope.repositoryConnectionId &&
    identity.scmRepositoryIdentityId === scope.scmRepositoryIdentityId
  );
}
function sameIdentity(
  a: GitLabReviewIngressScope,
  b: GitLabReviewIngressScope,
): boolean {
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
    a.bindingVersion === b.bindingVersion
  );
}
