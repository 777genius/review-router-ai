import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";
import type { PrismaClient } from "@reviewrouter/platform-db";
import type { ReviewRequestedIntent } from "@reviewrouter/features-review-executions";

type DispatchScope = {
  readonly projectId: string;
  readonly sourceBaseUrl: string;
  readonly fullName: string;
  readonly userId: string;
  readonly authorizationId: string;
  readonly authorizationRevision: number;
  readonly externalUserId: string;
  readonly targetBranch: string | null;
  readonly managedBranchName?: string | null;
  readonly managedBranchCommitSha?: string | null;
  readonly managedBranchState?: string | null;
  readonly managedBranchRuntimeImage?: string | null;
  readonly managedBranchRunnerTag?: string | null;
};

/** Resolve durable ownership only. A separate fenced credential lease must
 * still authorize and recheck every provider call. Never return tokens here. */
export class GitLabReviewDispatchScope {
  constructor(
    private readonly prisma: PrismaClient,
    /** The product app, which every GitLab.com grant must belong to. */
    private readonly dotComClientId: string,
  ) {}

  async read(input: { readonly intent: ReviewRequestedIntent }) {
    return this.query(input, false);
  }

  /** Recheck durable ownership after the dispatcher advances its own intent.
   * This does not replace the independently fenced OAuth credential lease. */
  async assertCurrent(input: {
    readonly intent: ReviewRequestedIntent;
    readonly expected: DispatchScope;
    readonly purpose?: "active" | "cleanup" | undefined;
  }): Promise<void> {
    const current = await this.query(input, input.purpose !== "cleanup");
    const expected = input.expected;
    if (
      current.projectId !== expected.projectId ||
      current.sourceBaseUrl !== expected.sourceBaseUrl ||
      current.fullName !== expected.fullName ||
      current.userId !== expected.userId ||
      current.authorizationId !== expected.authorizationId ||
      current.authorizationRevision !== expected.authorizationRevision ||
      current.externalUserId !== expected.externalUserId ||
      current.managedBranchName !== expected.managedBranchName ||
      current.managedBranchCommitSha !== expected.managedBranchCommitSha ||
      current.managedBranchState !== expected.managedBranchState ||
      current.managedBranchRuntimeImage !==
        expected.managedBranchRuntimeImage ||
      current.managedBranchRunnerTag !== expected.managedBranchRunnerTag ||
      (expected.targetBranch !== null &&
        current.targetBranch !== expected.targetBranch)
    )
      throw new Error("gitlab_review_scope_changed");
  }

  private async query(
    input: {
      readonly intent: ReviewRequestedIntent;
    },
    allowTransition: boolean,
  ): Promise<DispatchScope> {
    const i = input.intent;
    const rows = await this.prisma.$queryRaw<DispatchScope[]>`
      SELECT r."externalRepositoryId" AS "projectId", r."sourceBaseUrl", r."fullName", p."userId",
        u."id" AS "authorizationId", u."revision" AS "authorizationRevision",
        u."externalUserId", c."targetBranch", p."managedBranchName", p."managedBranchCommitSha", p."managedBranchState", p."managedBranchRuntimeImage", p."managedBranchRunnerTag"
      FROM "ReviewRequestedIntent" i
      JOIN "RepositoryConnection" r ON r."id" = i."repositoryConnectionId"
        AND r."workspaceId" = i."workspaceId" AND r."scmRepositoryIdentityId" = i."scmRepositoryIdentityId"
      JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
      JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
      JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
      LEFT JOIN "GitLabProtectedReviewConfig" c ON c."requestId" = i."requestId"
      WHERE i."requestId" = ${i.requestId}
        AND ((NOT ${allowTransition} AND i."version" = ${i.version} AND i."state"::text = ${i.state})
          OR (${allowTransition} AND i."state"::text IN ('dispatching', 'reconciling_dispatch', 'awaiting_authorization', 'dispatched') AND i."supersededByRequestId" IS NULL))
        AND i."workspaceId" = ${i.workspaceId} AND i."repositoryConnectionId" = ${i.repositoryConnectionId}
        AND i."scmRepositoryIdentityId" = ${i.scmRepositoryIdentityId} AND i."pullRequestNumber" = ${i.pullRequestNumber}
        AND r."retiredAt" IS NULL AND r."provider" = 'gitlab'
        AND r."selected" AND NOT r."archived" AND g."status" = 'active'
        AND p."phase" = 'completed' AND p."accountId" IS NOT NULL
        AND u."sourceBaseUrl" = r."sourceBaseUrl" AND (r."sourceBaseUrl" <> ${gitLabDotComBaseUrl} OR u."clientId" = ${this.dotComClientId})
        AND u."status" IN ('active', 'refreshing') AND u."scope" = 'api'
    `;
    if (rows.length !== 1) throw new Error("gitlab_review_scope_unavailable");
    return rows[0]!;
  }
}
