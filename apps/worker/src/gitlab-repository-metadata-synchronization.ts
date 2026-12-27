import type { PrismaClient } from "@reviewrouter/platform-db";
import { GitLabInstallationGateway } from "@reviewrouter/features-gitlab-integration";
import type { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import type { GitLabReviewIngressScopes } from "./gitlab-review-ingress-scope";
import type { GitLabWorkerInstances } from "./gitlab-worker-instances";

/** Refresh an already selected project's metadata under its owner's OAuth lease. */
export class GitLabRepositoryMetadataSynchronizer {
  private after = "";
  private readonly retryAfter = new Map<string, number>();

  constructor(
    private readonly prisma: Pick<
      PrismaClient,
      "repositoryConnection" | "$executeRaw" | "$queryRaw"
    >,
    private readonly scopes: Pick<GitLabReviewIngressScopes, "read">,
    private readonly leases: Pick<
      GitLabAutomationCredentialLeases,
      "acquireProject"
    >,
    private readonly instances: Pick<GitLabWorkerInstances, "baseUrls">,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async synchronize(
    limit: number,
  ): Promise<{ scanned: number; updated: number; failed: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new Error("gitlab_repository_metadata_limit_invalid");
    const now = this.now();
    const rows = await this.prisma.repositoryConnection.findMany({
      where: {
        retiredAt: null,
        id: { gt: this.after },
        provider: "gitlab",
        sourceBaseUrl: { in: await this.instances.baseUrls() },
        selected: true,
        scmRepositoryIdentityId: { not: null },
        gitlabInstallation: { status: "active", sourceKind: "project" },
        OR: [
          { lastSyncedAt: null },
          { lastSyncedAt: { lt: new Date(now.getTime() - 300_000) } },
        ],
      },
      orderBy: { id: "asc" },
      take: limit,
      select: {
        id: true,
        externalRepositoryId: true,
        sourceBaseUrl: true,
        lastSyncedAt: true,
      },
    });
    if (!rows.length) {
      this.after = "";
      return { scanned: 0, updated: 0, failed: 0 };
    }
    this.after = rows.at(-1)!.id;
    let updated = 0;
    let failed = 0;
    for (const row of rows) {
      if ((this.retryAfter.get(row.id) ?? 0) > now.getTime()) continue;
      try {
        const initial = await this.scopes.read(
          row.externalRepositoryId,
          row.sourceBaseUrl,
          true,
        );
        if (initial.repositoryConnectionId !== row.id)
          throw new Error("gitlab_repository_metadata_scope_changed");
        const lease = await this.leases.acquireProject({
          purpose: "inventory",
          projectId: initial.projectId,
          workspaceId: initial.workspaceId,
          repositoryConnectionId: initial.repositoryConnectionId,
          scmRepositoryIdentityId: initial.scmRepositoryIdentityId,
          userId: initial.userId,
          authorizationId: initial.authorizationId,
          externalUserId: initial.externalUserId,
          sourceBaseUrl: initial.sourceBaseUrl,
        });
        const scope = await this.scopes.read(
          row.externalRepositoryId,
          row.sourceBaseUrl,
          true,
        );
        if (
          scope.repositoryConnectionId !== row.id ||
          scope.workspaceId !== initial.workspaceId ||
          scope.scmRepositoryIdentityId !== initial.scmRepositoryIdentityId ||
          scope.bindingVersion !== initial.bindingVersion ||
          scope.fullName !== initial.fullName ||
          scope.archived !== initial.archived ||
          scope.userId !== lease.userId ||
          scope.authorizationId !== lease.authorizationId ||
          scope.externalUserId !== lease.externalUserId ||
          scope.authorizationRevision !== lease.revision
        )
          throw new Error("gitlab_repository_metadata_scope_changed");
        const gateway = new GitLabInstallationGateway({
          token: lease.accessToken,
          tokenAuthMode: "bearer",
          assertCurrent: lease.assertCurrent,
          instance: lease.instance,
        });
        let archived = false;
        let project:
          | Awaited<ReturnType<typeof gateway.resolveSelectedAccountProject>>
          | undefined;
        try {
          project = await gateway.resolveSelectedAccountProject({
            projectId: scope.projectId,
            externalUserId: scope.externalUserId,
          });
        } catch (error) {
          if (!(error instanceof Error)) throw error;
          if (error.message === "gitlab_project_archived") {
            archived = true;
          } else if (
            [
              "gitlab_project_permission_required",
              "gitlab_api_error_403",
              "gitlab_api_error_404",
            ].includes(error.message)
          ) {
            await lease.assertCurrent();
            const scopeJson = JSON.stringify({
              ...scope,
              purpose: "inventory",
            });
            const result = await this.prisma.$queryRaw<
              Array<{ changed: boolean }>
            >`
              SELECT public.rr_gitlab_project_suspend(${scopeJson}::jsonb, ${row.lastSyncedAt}::timestamp) AS changed
            `;
            if (result.length !== 1 || !result[0]?.changed)
              throw new Error("gitlab_repository_metadata_scope_changed", {
                cause: error,
              });
            this.retryAfter.delete(row.id);
            updated++;
            continue;
          } else {
            throw error;
          }
        }
        await lease.assertCurrent();
        if (!archived && (!project?.defaultBranch || !project.visibility))
          throw new Error("gitlab_repository_metadata_invalid");
        if (project && project.fullName !== scope.fullName) {
          if (!project.defaultBranch || !project.visibility)
            throw new Error("gitlab_repository_metadata_invalid");
          const scopeJson = JSON.stringify({
            ...scope,
            purpose: "inventory",
          });
          const renamed = await this.prisma.$queryRaw<
            Array<{ changed: boolean }>
          >`
            SELECT public.rr_gitlab_inventory_rename(${scopeJson}::jsonb, ${row.lastSyncedAt}::timestamp,
              ${project.fullName}, ${project.name}, ${project.defaultBranch}, ${project.visibility}) AS changed
          `;
          if (renamed.length !== 1 || !renamed[0]?.changed)
            throw new Error("gitlab_repository_metadata_scope_changed");
          this.retryAfter.delete(row.id);
          updated++;
          continue;
        }
        const affected = await this.prisma.$executeRaw`
          UPDATE "RepositoryConnection" r SET
            "name" = CASE WHEN ${archived} THEN r."name" ELSE ${project?.name ?? null} END,
            "defaultBranch" = CASE WHEN ${archived} THEN r."defaultBranch" ELSE ${project?.defaultBranch ?? null} END,
            "visibility" = CASE WHEN ${archived} THEN r."visibility" ELSE ${project?.visibility ?? null}::"RepositoryVisibility" END,
            "archived" = ${archived}, "lastSyncedAt" = clock_timestamp(), "updatedAt" = clock_timestamp()
          WHERE r."id" = ${row.id} AND r."workspaceId" = ${scope.workspaceId}
            AND r."retiredAt" IS NULL AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = ${scope.sourceBaseUrl}
            AND r."externalRepositoryId" = ${scope.projectId} AND r."scmRepositoryIdentityId" = ${scope.scmRepositoryIdentityId}
            AND r."fullName" = ${scope.fullName} AND r."selected" AND r."archived" = ${scope.archived}
            AND r."lastSyncedAt" IS NOT DISTINCT FROM ${row.lastSyncedAt}
            AND EXISTS (SELECT 1 FROM "GitLabInstallation" g JOIN "GitLabProjectProvisioning" p
              ON p."workspaceId" = r."workspaceId" AND p."projectId" = r."externalRepositoryId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
              JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
              JOIN "ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
              WHERE g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
                AND g."status"::text = 'active' AND g."sourceKind" = 'project'
                AND p."phase" = 'completed' AND p."userId" = ${scope.userId} AND p."authorizationId" = ${scope.authorizationId}
                AND u."status" = 'active' AND u."scope" = 'api' AND u."sourceBaseUrl" = r."sourceBaseUrl"
                AND u."clientId" = ${scope.clientId} AND u."externalUserId" = ${scope.externalUserId} AND u."revision" = ${scope.authorizationRevision}
                AND u."accessTokenExpiresAt" > clock_timestamp()
                AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
                AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = r."sourceBaseUrl"
                AND s."externalRepositoryId" = r."externalRepositoryId" AND s."version" = ${scope.bindingVersion}
                AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL)
        `;
        if (affected !== 1)
          throw new Error("gitlab_repository_metadata_scope_changed");
        this.retryAfter.delete(row.id);
        updated++;
      } catch {
        if (this.retryAfter.size >= 1000)
          this.retryAfter.delete(this.retryAfter.keys().next().value!);
        this.retryAfter.set(row.id, now.getTime() + 300_000);
        failed++;
      }
    }
    return { scanned: rows.length, updated, failed };
  }
}
