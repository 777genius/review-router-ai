import { createHash } from "node:crypto";
import {
  GitLabReviewDiffFacts,
  GitLabReviewDiffFactsTransportError,
} from "@reviewrouter/features-gitlab-integration";
import {
  CurrentReviewRevisionStatus,
  type ReviewExecutionScope,
} from "@reviewrouter/features-review-executions";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import type { PrismaClient } from "@reviewrouter/platform-db";
import { PrismaGitLabProtectedReviewDispatch } from "./prisma-gitlab-protected-review-dispatch";
import { PrismaGitLabProtectedPublisherCredentialReader } from "./prisma-gitlab-protected-publisher-credential";
import {
  GitLabApiInstances,
  readGitLabApiBaseUrls,
} from "./gitlab-api-instances";

type Candidate = Readonly<{
  requestId: string;
  accountId: string;
  authorizationId: string;
  reviewRevisionHash: string;
  sourceBaseUrl: string;
}>;

/** Reuse window for a successful GitLab revision proof; see `resolve`. */
const verifiedRevisionTtlMs = 10_000;
const maxVerifiedRevisions = 1_024;

/** Current revision for a GitLab run with an existing, active authorization. */
export class GitLabCurrentReviewRevision {
  private readonly dispatches: PrismaGitLabProtectedReviewDispatch;
  private readonly credentials: PrismaGitLabProtectedPublisherCredentialReader;
  /** sha256(bound tuple + credential) -> monotonic ms until which it is proven. */
  private readonly verified = new Map<string, number>();
  private readonly inFlight = new Map<
    string,
    Promise<{ readonly key: string; readonly until: number }>
  >();

  private readonly instances: GitLabApiInstances;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: Readonly<Record<string, string | undefined>>,
    fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.dispatches = new PrismaGitLabProtectedReviewDispatch(prisma, env);
    this.credentials = new PrismaGitLabProtectedPublisherCredentialReader(
      prisma,
      env,
    );
    this.instances = new GitLabApiInstances(env, fetchImpl);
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
        instance: this.instances.instance(before.candidate.sourceBaseUrl),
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
        this.instances.instance(before.candidate.sourceBaseUrl),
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

  /**
   * Current revision, re-proven against GitLab.
   *
   * The database binding (intent, authorization state and expiry, supersession,
   * protected dispatch, revision hash) and the bot credential are re-read on
   * every call, so a revoked, expired or superseded run is refused at once.
   * Only the GitLab round trip (6 requests) is shared:
   * - single-flight: concurrent checks of the same bound tuple await one read;
   * - a read is reused for `verifiedRevisionTtlMs`, counted from the moment it
   *   started, and stored only after the binding and credential recheck that
   *   follows it still match.
   * Trade-off: a push, close or target-branch move made directly on GitLab that
   * has not yet reached us as a webhook (which supersedes the intent at once),
   * or a bot token revoked on GitLab only, is noticed up to that TTL later.
   * The key covers project, MR, head/target/merge-base SHA, authorization and
   * the credential, so any change there re-reads GitLab. The entry cannot
   * outlive the lease: an expired authorization fails the binding read first.
   * Failures, changed and stale results are never stored; a shared read that
   * fails rejects every waiter and leaves nothing behind.
   */
  async resolve(scope: ReviewExecutionScope) {
    let stage: "binding" | "credential" | "gitlab" | "recheck" = "binding";
    try {
      const before = await this.readBound(scope);
      if (!before) return this.unavailable(scope, stage, "binding_not_current");
      stage = "credential";
      const token = await this.credentials.read(before.candidate);
      stage = "gitlab";
      const proof = await this.verifyOnce(before, token);
      stage = "recheck";
      const after = await this.readBound(scope);
      if (!after || canonicalJson(before) !== canonicalJson(after))
        return this.unavailable(scope, stage, "binding_changed");
      // Recheck bot expiry and custody after network I/O without disclosing it.
      if ((await this.credentials.read(after.candidate)) !== token)
        return this.unavailable(scope, stage, "credential_changed");
      if (proof) this.rememberVerified(proof.key, proof.until);
      return {
        status: CurrentReviewRevisionStatus.Found,
        revision: {
          baseSha: before.dispatch.targetSha,
          mergeBaseSha: before.dispatch.mergeBaseSha,
          headSha: before.dispatch.headSha,
          reviewRevisionHash: before.candidate.reviewRevisionHash,
        },
      } as const;
    } catch (error) {
      if (error instanceof GitLabReviewDiffFactsTransportError)
        return this.unavailable(
          scope,
          stage,
          error.kind,
          error.transient,
          error.httpStatus,
        );
      return this.unavailable(scope, stage, safeErrorCode(error));
    }
  }

  private async verifyOnce(
    bound: NonNullable<
      Awaited<ReturnType<GitLabCurrentReviewRevision["readBound"]>>
    >,
    token: string,
  ): Promise<{ readonly key: string; readonly until: number } | undefined> {
    const key = createHash("sha256")
      .update(canonicalJson({ bound, token }), "utf8")
      .digest("hex");
    const startedAt = this.now();
    const verifiedUntil = this.verified.get(key);
    if (verifiedUntil !== undefined && verifiedUntil > startedAt)
      return undefined;
    this.verified.delete(key);
    const pending = this.inFlight.get(key);
    if (pending) return pending;
    const check = (async () => {
      await new GitLabReviewDiffFacts(
        token,
        this.instances.instance(bound.candidate.sourceBaseUrl),
      ).verifyRevision({
        projectId: bound.dispatch.projectId,
        mergeRequestIid: bound.dispatch.mergeRequestIid,
        headSha: bound.dispatch.headSha,
        targetBranch: bound.dispatch.targetBranch,
        targetSha: bound.dispatch.targetSha,
        mergeBaseSha: bound.dispatch.mergeBaseSha,
      });
      return { key, until: startedAt + verifiedRevisionTtlMs } as const;
    })().finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, check);
    return check;
  }

  private rememberVerified(key: string, until: number) {
    const now = this.now();
    for (const [entry, expiresAt] of this.verified)
      if (expiresAt <= now) this.verified.delete(entry);
    while (this.verified.size >= maxVerifiedRevisions) {
      const oldest = this.verified.keys().next().value;
      if (oldest === undefined) break;
      this.verified.delete(oldest);
    }
    if (until > now) this.verified.set(key, until);
  }

  private unavailable(
    scope: ReviewExecutionScope,
    stage: string,
    reason: string,
    transient = false,
    httpStatus?: number,
  ) {
    try {
      console.warn(
        JSON.stringify({
          event: "gitlab_current_revision_unavailable",
          stage,
          reason,
          transient,
          ...(httpStatus === undefined ? {} : { httpStatus }),
          repositoryConnectionId: scope.repositoryConnectionId,
          pullRequestNumber: scope.pullRequestNumber,
        }),
      );
    } catch {
      // Observation cannot change the authority decision.
    }
    return transient
      ? ({
          status: CurrentReviewRevisionStatus.Unavailable,
          transient: true,
        } as const)
      : unavailable();
  }

  private async readBound(scope: ReviewExecutionScope) {
    const baseUrls = await readGitLabApiBaseUrls(this.prisma, this.env);
    const rows = await this.prisma.$queryRaw<Candidate[]>`
      SELECT i."requestId", p."accountId", a."authorizationId", i."reviewRevisionHash", r."sourceBaseUrl"
      FROM "ReviewRequestedIntent" i
      JOIN "ReviewRunAuthorization" a ON a."workspaceId" = i."workspaceId" AND a."repositoryConnectionId" = i."repositoryConnectionId"
        AND a."scmRepositoryIdentityId" = i."scmRepositoryIdentityId" AND a."pullRequestNumber" = i."pullRequestNumber"
        AND a."sourceRunId" = i."sourceRunId" AND a."sourceRunAttempt" = i."sourceRunAttempt"
        AND a."headSha" = i."headSha" AND a."baseSha" = i."baseSha" AND a."mergeBaseSha" = i."mergeBaseSha"
        AND a."reviewRevisionHash" = i."reviewRevisionHash"
      JOIN "RepositoryConnection" r ON r."id" = i."repositoryConnectionId" AND r."workspaceId" = i."workspaceId"
      JOIN "GitLabProjectProvisioning" p ON p."workspaceId" = r."workspaceId" AND p."projectId" = r."externalRepositoryId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
      WHERE i."workspaceId" = ${scope.workspaceId} AND i."repositoryConnectionId" = ${scope.repositoryConnectionId}
        AND i."scmRepositoryIdentityId" = ${scope.scmRepositoryIdentityId} AND i."pullRequestNumber" = ${scope.pullRequestNumber}
        AND i."admissionState" = 'admitted' AND i."supersededByRequestId" IS NULL
        AND ((i."state" = 'awaiting_authorization' AND i."authorizationId" IS NULL AND i."executionId" IS NULL
          AND i."resolutionDeadlineAt" > clock_timestamp())
          OR (i."state" = 'dispatched' AND i."authorizationId" = a."authorizationId"))
        AND r."retiredAt" IS NULL AND r."provider" = 'gitlab' AND r."sourceBaseUrl" = ANY(${baseUrls}) AND p."accountId" IS NOT NULL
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

/** Closed error codes only; never messages that could carry SQL or payloads. */
function safeErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : undefined;
  return message && /^[a-z][a-z0-9_]{0,79}$/u.test(message) ? message : "error";
}
