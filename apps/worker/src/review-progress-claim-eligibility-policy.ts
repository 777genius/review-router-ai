import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { Prisma } from "@prisma/client";
import type { ClaimedReviewProgress } from "./review-progress-store";

/** Validate a candidate against the exact active progress generation. */
export function matchesActiveProgressIdentity(
  progress: {
    readonly generation: bigint;
    readonly headSha: string;
    readonly planHash: string;
    readonly desiredVersion: bigint;
  },
  publication: {
    readonly activeGeneration: bigint;
    readonly activeHeadSha: string;
    readonly activePlanHash: string;
    readonly desiredVersion: bigint;
  },
): boolean {
  return (
    progress.generation === publication.activeGeneration &&
    progress.headSha === publication.activeHeadSha &&
    progress.planHash === publication.activePlanHash &&
    progress.desiredVersion === publication.desiredVersion
  );
}

/** Keep GitHub repository eligibility separate from the claim write. */
export function isPublishableGitHubRepository(
  repository: {
    readonly workspaceId: string;
    readonly scmRepositoryIdentityId: string | null;
    readonly selected: boolean;
    readonly archived: boolean;
    readonly provider: string;
  },
  installationStatus: string,
  publication: {
    readonly workspaceId: string;
    readonly scmRepositoryIdentityId: string;
  },
): boolean {
  return (
    repository.workspaceId === publication.workspaceId &&
    repository.scmRepositoryIdentityId ===
      publication.scmRepositoryIdentityId &&
    installationStatus === "active" &&
    repository.selected === true &&
    repository.archived === false &&
    scmProviderCapability(repository.provider, "installationScopedReview")
  );
}

/** Keep the optimistic claim fence identical across progress mutations. */
export function claimedPublicationFence(publication: ClaimedReviewProgress) {
  return {
    ...publication.scope,
    activeExecutionId: publication.executionId,
    activeGeneration: publication.generation,
    activeHeadSha: publication.headSha,
    activePlanHash: publication.planHash,
    desiredVersion: publication.desiredVersion,
    claimId: publication.claim.claimId,
    claimOwnerIdHash: publication.claim.ownerIdHash,
    // A stale repair rotates this marker while leaving successor claims alive.
    ...(publication.lastErrorCode === undefined
      ? {}
      : { lastErrorCode: publication.lastErrorCode }),
  };
}

/** Project an already-fenced publication into its immutable worker claim. */
export function buildClaimedReviewProgress(input: {
  readonly candidate: ClaimedReviewProgress["scope"];
  readonly publication: Pick<
    ClaimedReviewProgress,
    | "publishedVersion"
    | "commentId"
    | "publishedBodyHash"
    | "failureCount"
    | "lastErrorCode"
  >;
  readonly progress: Pick<
    ClaimedReviewProgress,
    "executionId" | "generation" | "headSha" | "planHash" | "desiredVersion"
  > & {
    readonly snapshotJson: unknown;
    readonly terminalOutcome: string | null;
  };
  readonly repository: Pick<
    ClaimedReviewProgress["repository"],
    "owner" | "name"
  >;
  readonly installation: Pick<
    ClaimedReviewProgress["repository"],
    "githubInstallationId"
  >;
  readonly claim: ClaimedReviewProgress["claim"];
}): ClaimedReviewProgress {
  const { candidate, publication, progress, repository, installation, claim } =
    input;
  return {
    scope: candidate,
    executionId: progress.executionId,
    generation: progress.generation,
    headSha: progress.headSha,
    planHash: progress.planHash,
    desiredVersion: progress.desiredVersion,
    publishedVersion: publication.publishedVersion,
    commentId: publication.commentId,
    publishedBodyHash: publication.publishedBodyHash,
    failureCount: publication.failureCount,
    ...(publication.lastErrorCode === undefined
      ? {}
      : { lastErrorCode: publication.lastErrorCode }),
    snapshot: progress.snapshotJson,
    terminal: progress.terminalOutcome !== null,
    repository: {
      owner: repository.owner,
      name: repository.name,
      githubInstallationId: installation.githubInstallationId,
    },
    claim,
  };
}

/** Build the optional hosted repository cohort fence outside claim orchestration. */
export function repositoryCohortPredicate(
  allowedRepositoryFullNames: ReadonlySet<string> | null,
): Prisma.Sql {
  if (!allowedRepositoryFullNames) return Prisma.empty;
  // An explicitly empty cohort must reject all claims without Prisma.join([]).
  if (allowedRepositoryFullNames.size === 0) return Prisma.sql`AND FALSE`;
  return Prisma.sql`
          AND EXISTS (
            SELECT 1 FROM "RepositoryConnection" repository
            WHERE repository."id" = publication."repositoryConnectionId"
              AND LOWER(repository."fullName") IN (${Prisma.join([
                ...allowedRepositoryFullNames,
              ])})
          )`;
}
