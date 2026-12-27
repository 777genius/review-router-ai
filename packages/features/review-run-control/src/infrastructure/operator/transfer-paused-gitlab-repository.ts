import type { Prisma } from "@prisma/client";
import {
  acquireCurrentScopeGuards,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import { lockReviewRunControlKey } from "../prisma/prisma-review-run-control-utils";

export interface PausedGitLabTransfer {
  readonly scmRepositoryIdentityId: string;
  readonly repositoryConnectionId: string;
  readonly workspaceId: string;
  readonly targetWorkspaceId: string;
  readonly targetInstallationId: string;
  readonly sourceBaseUrl: string;
  readonly projectId: string;
  readonly fullName: string;
  readonly expectedBindingVersion: number;
  readonly expectedAuthorityVersion: number;
}

/**
 * Operator-only, after both owners approved and previous provider resources
 * were decommissioned. No credentials or configuration are copied. The new
 * connection is unselected and its mutation authority stays paused.
 */
export async function transferPausedGitLabRepository(
  db: PrismaClient,
  input: PausedGitLabTransfer,
) {
  if (
    input.workspaceId === input.targetWorkspaceId ||
    !Number.isSafeInteger(input.expectedBindingVersion) ||
    !Number.isSafeInteger(input.expectedAuthorityVersion) ||
    !/^[1-9][0-9]{0,15}$/u.test(input.projectId)
  )
    throw new Error("gitlab_transfer_invalid");

  return db.$transaction(
    async (tx) => {
      const [role] = await tx.$queryRaw<
        { authorized: boolean; enabled: boolean }[]
      >`
      SELECT current_user = pg_get_userbyid(relowner) AS authorized,
             relrowsecurity AND relforcerowsecurity
             AND to_regclass('public."RepositoryConnection_provider_externalRepositoryId_sourceBaseUr"') IS NULL
             AND to_regclass('public."RepositoryConnection_workspaceId_provider_fullName_sourceBaseUr"') IS NULL
             AND EXISTS (SELECT 1 FROM pg_policy WHERE polrelid=oid_ref.oid AND polname='repository_current_only')
             AS enabled
      FROM pg_class oid_ref WHERE oid_ref.oid='public."RepositoryConnection"'::regclass
    `;
      if (!role?.authorized)
        throw new Error("gitlab_transfer_operator_required");
      if (!role.enabled) throw new Error("gitlab_transfer_not_enabled");
      await acquireCurrentScopeGuards(tx, [
        { scope: "global", mode: "exclusive" },
      ]);
      const {
        scmRepositoryIdentityId,
        repositoryConnectionId,
        workspaceId,
        targetWorkspaceId,
      } = input;
      await lockReviewRunControlKey(
        tx,
        "scm-identity",
        scmRepositoryIdentityId,
      );
      await lockReviewRunControlKey(
        tx,
        "mutation-authority",
        scmRepositoryIdentityId + ":hosted_reviewrouter_app",
      );
      await lockReviewRunControlKey(
        tx,
        "repository-binding",
        repositoryConnectionId,
      );
      const rows = await tx.$queryRaw<
        {
          owner: string;
          name: string;
          defaultBranch: string;
          visibility: "public" | "private" | "internal";
        }[]
      >`
      SELECT r."owner", r."name", r."defaultBranch", r."visibility"::text AS visibility
      FROM "ScmRepositoryIdentity" s
      JOIN "RepositoryConnection" r ON r."id" = s."currentRepositoryConnectionId"
        AND r."scmRepositoryIdentityId" = s."scmRepositoryIdentityId" AND r."workspaceId" = s."currentWorkspaceId"
        AND r."provider" = 'gitlab' AND r."retiredAt" IS NULL AND r."githubRepositoryId" IS NULL
        AND r."externalRepositoryId" = s."externalRepositoryId" AND r."sourceBaseUrl" = s."normalizedSourceBaseUrl"
      JOIN "ReviewMutationAuthority" a ON a."scmRepositoryIdentityId" = s."scmRepositoryIdentityId"
        AND a."laneKind" = 'hosted_reviewrouter_app' AND a."mode" = 'paused' AND a."pausedAt" IS NOT NULL
        AND a."version" = ${input.expectedAuthorityVersion}
      JOIN "GitLabInstallation" g ON g."id" = ${input.targetInstallationId}
        AND g."workspaceId" = ${targetWorkspaceId} AND g."status" = 'active'
        AND g."sourceBaseUrl" = r."sourceBaseUrl" AND g."sourceKind" = 'project'
        AND g."namespacePath" = r."fullName"
      WHERE s."scmRepositoryIdentityId" = ${scmRepositoryIdentityId} AND s."version" = ${input.expectedBindingVersion}
        AND s."provider" = 'gitlab' AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
        AND r."id" = ${repositoryConnectionId} AND r."workspaceId" = ${workspaceId}
        AND r."sourceBaseUrl" = ${input.sourceBaseUrl} AND r."externalRepositoryId" = ${input.projectId}
        AND r."fullName" = ${input.fullName}
      FOR UPDATE OF s,r,a,g
    `;
      const source = rows[0];
      if (!source) throw new Error("gitlab_transfer_scope_conflict");
      await assertDrained(tx, input);

      await tx.$queryRaw`SELECT set_config('reviewrouter.retiring_repository_id', ${repositoryConnectionId}, true)`;
      const retired = await tx.$executeRaw`
      UPDATE "RepositoryConnection" SET "selected"=false,"retiredAt"=clock_timestamp(),"updatedAt"=clock_timestamp()
      WHERE id=${repositoryConnectionId} AND "workspaceId"=${workspaceId}
        AND "scmRepositoryIdentityId"=${scmRepositoryIdentityId} AND "retiredAt" IS NULL
    `;
      if (retired !== 1) throw new Error("gitlab_transfer_scope_conflict");
      const destination = await tx.repositoryConnection.create({
        data: {
          ...source,
          provider: "gitlab",
          workspaceId: targetWorkspaceId,
          gitlabInstallationId: input.targetInstallationId,
          scmRepositoryIdentityId,
          sourceBaseUrl: input.sourceBaseUrl,
          externalRepositoryId: input.projectId,
          fullName: input.fullName,
          selected: false,
        },
        select: { id: true },
      });
      const updated = await tx.$executeRaw`
      UPDATE "ScmRepositoryIdentity" SET "currentRepositoryConnectionId"=${destination.id},
        "currentWorkspaceId"=${targetWorkspaceId}, "version"="version"+1,
        "boundAt"=GREATEST("boundAt",clock_timestamp() AT TIME ZONE 'UTC') + interval '1 millisecond'
      WHERE "scmRepositoryIdentityId"=${scmRepositoryIdentityId} AND "version"=${input.expectedBindingVersion}
        AND "currentRepositoryConnectionId"=${repositoryConnectionId} AND "currentWorkspaceId"=${workspaceId}
    `;
      if (updated !== 1) throw new Error("gitlab_transfer_scope_conflict");
      const fenced = await tx.reviewMutationAuthority.updateMany({
        where: {
          scmRepositoryIdentityId,
          laneKind: "hosted_reviewrouter_app",
          mode: "paused",
          version: input.expectedAuthorityVersion,
        },
        data: { version: { increment: 1 } },
      });
      if (fenced.count !== 1) throw new Error("gitlab_transfer_scope_conflict");
      return {
        repositoryConnectionId: destination.id,
        bindingVersion: input.expectedBindingVersion + 1,
      };
    },
    { isolationLevel: "ReadCommitted" },
  );
}

async function assertDrained(
  tx: Prisma.TransactionClient,
  input: PausedGitLabTransfer,
) {
  // Provisioning can start before an identity exists. Fence even the
  // absent-row case until commit, aborting if an installer is writing.
  const [fence] = await tx.$queryRaw<{ acquired: boolean }[]>`
    SELECT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(
      'rr:gitlab:provision:' || ${input.sourceBaseUrl}::text || ':' || ${input.projectId}::text, 0
    )) AS acquired
    FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'public."GitLabProjectProvisioning"'::regclass
      AND tgname = 'gitlab_project_transfer_fence' AND tgenabled = 'O' AND tgtype = 23
      AND tgfoid = 'public.guard_gitlab_project_transfer()'::regprocedure
  `;
  if (!fence?.acquired) throw new Error("gitlab_transfer_not_drained");
  const id = input.scmRepositoryIdentityId;
  const [result] = await tx.$queryRaw<{ busy: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "GitLabProjectProvisioning" WHERE "projectId"=${input.projectId} AND "sourceBaseUrl"=${input.sourceBaseUrl}
      UNION ALL SELECT 1 FROM "ReviewRequestedIntent" WHERE "scmRepositoryIdentityId"=${id}
        AND ("state" NOT IN ('terminal','superseded','dispatched') OR "terminalReason"='dispatch_outcome_unknown'
          OR ("state"='dispatched' AND "executionId" IS NULL))
      UNION ALL SELECT 1 FROM "ReviewRunAuthorization" WHERE "scmRepositoryIdentityId"=${id} AND "state"='active'
      UNION ALL SELECT 1 FROM "ReviewExecutionV2" WHERE "scmRepositoryIdentityId"=${id} AND "state" IN ('planned','running')
      UNION ALL SELECT 1 FROM "ReviewInvocationLeaseV2" WHERE "scmRepositoryIdentityId"=${id} AND "state"='active'
      UNION ALL SELECT 1 FROM "ReviewCompletionProcess" c JOIN "ReviewExecutionV2" e USING ("executionId")
        WHERE e."scmRepositoryIdentityId"=${id} AND c."state" IN ('pending_publication','awaiting_publication','pending_snapshot','blocked_publication_unknown')
      UNION ALL SELECT 1 FROM "ReviewPublicationAttemptV2" WHERE "scmRepositoryIdentityId"=${id}
        AND ("state" <> 'terminal' OR "terminalOutcome" IS NULL OR "terminalOutcome"='terminal_unknown')
    ) AS busy
  `;
  if (result?.busy !== false) throw new Error("gitlab_transfer_not_drained");
}
