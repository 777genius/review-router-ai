import { createHash } from "node:crypto";
import { GitLabReviewDiffFacts } from "@reviewrouter/features-gitlab-integration";
import {
  CurrentReviewRevisionStatus,
  type ReviewExecutionScope,
} from "@reviewrouter/features-review-executions";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import type { PrismaClient } from "@reviewrouter/platform-db";
import { PrismaGitLabProtectedReviewDispatch } from "./prisma-gitlab-protected-review-dispatch";
import { PrismaGitLabProtectedPublisherCredentialReader } from "./prisma-gitlab-protected-publisher-credential";

type Candidate = Readonly<{
  requestId: string;
  accountId: string;
  authorizationId: string;
  reviewRevisionHash: string;
}>;

/** Current revision for a GitLab run with an existing, active authorization. */
export class GitLabCurrentReviewRevision {
  private readonly dispatches: PrismaGitLabProtectedReviewDispatch;
  private readonly credentials: PrismaGitLabProtectedPublisherCredentialReader;

  constructor(
    private readonly prisma: PrismaClient,
    env: Readonly<Record<string, string | undefined>>,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.dispatches = new PrismaGitLabProtectedReviewDispatch(prisma);
    this.credentials = new PrismaGitLabProtectedPublisherCredentialReader(
      prisma,
      env,
    );
  }

  async hasCurrentLocalScope(scope: ReviewExecutionScope): Promise<boolean> {
    return (await this.readBound(scope)) !== null;
  }

  /** API-process-only credential for the publication lifecycle reader. */
  async readLifecycleTarget(scope: ReviewExecutionScope) {
    try {
      const before = await this.readBound(scope);
      if (!before) return null;
      const token = await this.credentials.read(before.candidate);
      const after = await this.readBound(scope);
      if (!after || canonicalJson(before) !== canonicalJson(after)) return null;
      return {
        projectId: before.dispatch.projectId,
        botUserId: before.candidate.accountId,
        token,
      };
    } catch {
      return null;
    }
  }

  /** Metadata is returned only while the exact protected dispatch remains live. */
  async readReviewMetadata(scope: ReviewExecutionScope) {
    try {
      const before = await this.readBound(scope);
      if (!before) return null;
      const token = await this.credentials.read(before.candidate);
      const metadata = await new GitLabReviewDiffFacts(
        token,
        this.fetchImpl,
      ).readReviewMetadata({
        projectId: before.dispatch.projectId,
        mergeRequestIid: before.dispatch.mergeRequestIid,
        headSha: before.dispatch.headSha,
        targetBranch: before.dispatch.targetBranch,
        targetSha: before.dispatch.targetSha,
        mergeBaseSha: before.dispatch.mergeBaseSha,
      });
      const after = await this.readBound(scope);
      if (
        !after ||
        canonicalJson(before) !== canonicalJson(after) ||
        (await this.credentials.read(after.candidate)) !== token
      )
        return null;
      return metadata;
    } catch {
      return null;
    }
  }

  async resolve(scope: ReviewExecutionScope) {
    try {
      const before = await this.readBound(scope);
      if (!before) return unavailable();
      const token = await this.credentials.read(before.candidate);
      await new GitLabReviewDiffFacts(token, this.fetchImpl).verifyRevision({
        projectId: before.dispatch.projectId,
        mergeRequestIid: before.dispatch.mergeRequestIid,
        headSha: before.dispatch.headSha,
        targetBranch: before.dispatch.targetBranch,
        targetSha: before.dispatch.targetSha,
        mergeBaseSha: before.dispatch.mergeBaseSha,
      });
      const after = await this.readBound(scope);
      if (!after || canonicalJson(before) !== canonicalJson(after))
        return unavailable();
      // Recheck bot expiry and custody after network I/O without disclosing it.
      if ((await this.credentials.read(after.candidate)) !== token)
        return unavailable();
      return {
        status: CurrentReviewRevisionStatus.Found,
        revision: {
          baseSha: before.dispatch.targetSha,
          mergeBaseSha: before.dispatch.mergeBaseSha,
          headSha: before.dispatch.headSha,
          reviewRevisionHash: before.candidate.reviewRevisionHash,
        },
      } as const;
    } catch {
      return unavailable();
    }
  }

  private async readBound(scope: ReviewExecutionScope) {
    const rows = await this.prisma.$queryRaw<Candidate[]>`
      SELECT i."requestId", p."accountId", a."authorizationId", i."reviewRevisionHash"
      FROM "ReviewRequestedIntent" i
      JOIN "ReviewRunAuthorization" a ON a."workspaceId" = i."workspaceId" AND a."repositoryConnectionId" = i."repositoryConnectionId"
        AND a."scmRepositoryIdentityId" = i."scmRepositoryIdentityId" AND a."pullRequestNumber" = i."pullRequestNumber"
        AND a."sourceRunId" = i."sourceRunId" AND a."sourceRunAttempt" = i."sourceRunAttempt"
        AND a."headSha" = i."headSha" AND a."baseSha" = i."baseSha" AND a."mergeBaseSha" = i."mergeBaseSha"
        AND a."reviewRevisionHash" = i."reviewRevisionHash"
      JOIN "RepositoryConnection" r ON r."id" = i."repositoryConnectionId" AND r."workspaceId" = i."workspaceId"
      JOIN "GitLabProjectProvisioning" p ON p."workspaceId" = r."workspaceId" AND p."projectId" = r."externalRepositoryId"
      WHERE i."workspaceId" = ${scope.workspaceId} AND i."repositoryConnectionId" = ${scope.repositoryConnectionId}
        AND i."scmRepositoryIdentityId" = ${scope.scmRepositoryIdentityId} AND i."pullRequestNumber" = ${scope.pullRequestNumber}
        AND i."admissionState" = 'admitted' AND i."supersededByRequestId" IS NULL
        AND ((i."state" = 'awaiting_authorization' AND i."authorizationId" IS NULL AND i."executionId" IS NULL
          AND i."resolutionDeadlineAt" > clock_timestamp())
          OR (i."state" = 'dispatched' AND i."authorizationId" = a."authorizationId"))
        AND r."provider" = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com' AND p."accountId" IS NOT NULL
        AND a."state" = 'active' AND a."expiresAt" > clock_timestamp() AND a."maxExpiresAt" > clock_timestamp()
      ORDER BY a."createdAt" DESC, a."authorizationId" ASC LIMIT 1
    `;
    const candidate = rows[0];
    if (!candidate) return null;
    const dispatch = await this.dispatches.findActive(candidate);
    if (
      !dispatch ||
      dispatch.workspaceId !== scope.workspaceId ||
      dispatch.repositoryId !== scope.repositoryConnectionId ||
      dispatch.mergeRequestIid !== String(scope.pullRequestNumber)
    )
      return null;
    const expectedHash = createHash("sha256")
      .update(
        canonicalJson({
          workspaceId: scope.workspaceId,
          repositoryConnectionId: scope.repositoryConnectionId,
          scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
          pullRequestNumber: scope.pullRequestNumber,
          baseSha: dispatch.targetSha,
          mergeBaseSha: dispatch.mergeBaseSha,
          headSha: dispatch.headSha,
        }),
        "utf8",
      )
      .digest("hex");
    if (candidate.reviewRevisionHash !== expectedHash) return null;
    return { candidate, dispatch };
  }
}

function unavailable() {
  return { status: CurrentReviewRevisionStatus.Unavailable } as const;
}
