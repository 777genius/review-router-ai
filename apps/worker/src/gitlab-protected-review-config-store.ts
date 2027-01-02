import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";
import type { PrismaClient } from "@reviewrouter/platform-db";

/**
 * Persists already-attested configuration under the existing dispatch claim.
 * This adapter does not inspect GitLab or attest the producer; callers must
 * establish those facts before capture and recheck them before submission.
 */
export class GitLabProtectedReviewConfigStore {
  constructor(private readonly prisma: PrismaClient) {}

  /** Record a returned pipeline before any job lookup. Never use this as proof
   * that an uncertain POST had no effect or may safely be repeated. */
  async recordPipeline(input: {
    readonly requestId: string;
    readonly claimId: string;
    readonly ownerIdHash: string;
    readonly fencingToken: bigint;
    readonly pipelineId: string;
  }): Promise<void> {
    if (!isPositiveId(input.pipelineId))
      throw new Error("gitlab_protected_submission_invalid");
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ submittedPipelineId: string | null }>
      >`
        SELECT c."submittedPipelineId" FROM "ReviewRequestedIntent" i
        JOIN "GitLabProtectedReviewConfig" c ON c."requestId" = i."requestId"
        WHERE i."requestId" = ${input.requestId} AND i."state" = 'reconciling_dispatch'
          AND i."submissionStartedAt" IS NOT NULL AND i."supersededByRequestId" IS NULL
          AND i."claimId" = ${input.claimId} AND i."claimOwnerIdHash" = ${input.ownerIdHash}
          AND i."claimFencingToken" = ${input.fencingToken}
        FOR UPDATE OF i, c
      `;
      if (rows.length !== 1)
        throw new Error("gitlab_protected_submission_claim_stale");
      if (
        rows[0]!.submittedPipelineId !== null &&
        rows[0]!.submittedPipelineId !== input.pipelineId
      )
        throw new Error("gitlab_protected_submission_conflict");
      if (rows[0]!.submittedPipelineId === null)
        await tx.$executeRaw`UPDATE "GitLabProtectedReviewConfig" SET "submittedPipelineId" = ${input.pipelineId} WHERE "requestId" = ${input.requestId}`;
    });
  }

  /** Inspect an acknowledged POST only while its existing intent can reconcile. */
  async readPipeline(input: {
    readonly requestId: string;
  }): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<Array<{ pipelineId: string }>>`
      SELECT c."submittedPipelineId" AS "pipelineId"
      FROM "ReviewRequestedIntent" i
      JOIN "GitLabProtectedReviewConfig" c ON c."requestId" = i."requestId"
      WHERE i."requestId" = ${input.requestId} AND i."state" = 'reconciling_dispatch'
        AND i."submissionStartedAt" IS NOT NULL AND i."supersededByRequestId" IS NULL
        AND c."submittedPipelineId" IS NOT NULL
    `;
    return rows[0]?.pipelineId ?? null;
  }

  async capture(input: {
    readonly requestId: string;
    readonly expectedVersion: bigint;
    readonly claimId: string;
    readonly ownerIdHash: string;
    readonly fencingToken: bigint;
    readonly projectId: string;
    readonly headSha: string;
    readonly targetBranch: string;
    readonly targetSha: string;
    readonly mergeBaseSha: string;
    readonly protectedBranch: string;
    readonly configSha: string;
    readonly configRefUri: string;
    readonly runtimeImage: string;
  }): Promise<void> {
    if (
      !/^[1-9][0-9]{0,15}$/u.test(input.projectId) ||
      !/^[a-f0-9]{40}$/u.test(input.headSha) ||
      !/^[a-f0-9]{40}$/u.test(input.targetSha) ||
      !/^[a-f0-9]{40}$/u.test(input.mergeBaseSha) ||
      !isSafeBranch(input.targetBranch) ||
      !/^[a-f0-9]{40}$/u.test(input.configSha) ||
      !/^ghcr\.io\/777genius\/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$/u.test(
        input.runtimeImage,
      ) ||
      !isSafeBranch(input.protectedBranch)
    )
      throw new Error("gitlab_protected_config_invalid");

    await this.prisma.$transaction(async (tx) => {
      const repository = await tx.$queryRaw<Array<{ sourceBaseUrl: string }>>`
        SELECT r."sourceBaseUrl" FROM "ReviewRequestedIntent" i
        JOIN "RepositoryConnection" r ON r."id" = i."repositoryConnectionId" AND r."workspaceId" = i."workspaceId"
        WHERE i."requestId" = ${input.requestId} AND r."retiredAt" IS NULL AND r."provider" = 'gitlab'
      `;
      const sourceBaseUrl = repository[0]?.sourceBaseUrl;
      if (!sourceBaseUrl)
        throw new Error("gitlab_protected_config_claim_stale");
      // Same key as the routine: project ids repeat across instances.
      const lockScope =
        sourceBaseUrl === gitLabDotComBaseUrl ? "" : `${sourceBaseUrl}:`;
      // Serializes with rr_gitlab_managed_branch_update. A separate statement
      // so the checks below see a branch claim that committed first.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended('gitlab-managed-branch-v1:' || ${lockScope + input.projectId}::text, 0))`;
      const rows = await tx.$queryRaw<Array<{ fullName: string }>>`
        SELECT r."fullName"
        FROM "ReviewRequestedIntent" i
        JOIN "RepositoryConnection" r ON r."id" = i."repositoryConnectionId"
          AND r."workspaceId" = i."workspaceId"
          AND r."scmRepositoryIdentityId" = i."scmRepositoryIdentityId"
        JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId"
          AND g."workspaceId" = r."workspaceId"
        JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId"
          AND p."workspaceId" = r."workspaceId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
        JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId"
          AND u."userId" = p."userId"
        WHERE i."requestId" = ${input.requestId} AND i."version" = ${input.expectedVersion}
          AND i."state" = 'dispatching' AND i."submissionStartedAt" IS NULL
          AND i."claimId" = ${input.claimId} AND i."claimOwnerIdHash" = ${input.ownerIdHash}
          AND i."claimFencingToken" = ${input.fencingToken} AND i."claimUntil" > clock_timestamp()
          AND i."headSha" = ${input.headSha} AND i."baseSha" = ${input.targetSha}
          AND i."mergeBaseSha" = ${input.mergeBaseSha} AND i."supersededByRequestId" IS NULL
          AND r."retiredAt" IS NULL AND r."provider" = 'gitlab' AND r."sourceBaseUrl" = ${sourceBaseUrl}
          AND r."externalRepositoryId" = ${input.projectId}
          AND ((p."managedBranchState" IS NULL AND r."defaultBranch" = ${input.protectedBranch})
            OR (p."managedBranchState" = 'ready' AND p."managedBranchName" = ${input.protectedBranch}
              AND p."managedBranchCommitSha" = ${input.configSha}))
          AND r."selected" AND NOT r."archived" AND g."status" = 'active'
          AND p."phase" = 'completed' AND p."accountId" IS NOT NULL
          AND u."status" = 'active' AND u."scope" = 'api'
        FOR UPDATE OF i
      `;
      const row = rows[0];
      if (
        !row ||
        input.configRefUri !==
          `${new URL(sourceBaseUrl).host}/${row.fullName}//.gitlab-ci.yml@refs/heads/${input.protectedBranch}`
      )
        throw new Error("gitlab_protected_config_claim_stale");
      await tx.$executeRaw`
        INSERT INTO "GitLabProtectedReviewConfig" ("requestId", "protectedBranch", "targetBranch", "configSha", "configRefUri", "runtimeImage")
        VALUES (${input.requestId}, ${input.protectedBranch}, ${input.targetBranch}, ${input.configSha}, ${input.configRefUri}, ${input.runtimeImage})
        ON CONFLICT ("requestId") DO NOTHING
      `;
      const existing = await tx.$queryRaw<
        Array<{
          protectedBranch: string;
          targetBranch: string;
          configSha: string;
          configRefUri: string;
          runtimeImage: string | null;
        }>
      >`
        SELECT "protectedBranch", "targetBranch", "configSha", "configRefUri", "runtimeImage"
        FROM "GitLabProtectedReviewConfig" WHERE "requestId" = ${input.requestId}
      `;
      if (
        existing.length !== 1 ||
        existing[0]?.protectedBranch !== input.protectedBranch ||
        existing[0]?.targetBranch !== input.targetBranch ||
        existing[0]?.configSha !== input.configSha ||
        existing[0]?.configRefUri !== input.configRefUri ||
        existing[0]?.runtimeImage !== input.runtimeImage
      )
        throw new Error("gitlab_protected_config_conflict");
    });
  }
}

function isPositiveId(value: string): boolean {
  return (
    /^[1-9][0-9]{0,15}$/u.test(value) && Number.isSafeInteger(Number(value))
  );
}

function isSafeBranch(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 255 &&
    !value.startsWith("-") &&
    !/[\p{Cc}\u0020~^:?*[\\]/u.test(value) &&
    !value.endsWith(".") &&
    !value.includes("..") &&
    !value.includes("@{") &&
    !value
      .split("/")
      .some((part) => !part || part.startsWith(".") || part.endsWith(".lock"))
  );
}
