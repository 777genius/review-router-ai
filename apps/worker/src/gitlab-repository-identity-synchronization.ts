import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  ScmProvider,
  ScmRepositoryIdentityBindingStatus,
  type ManageScmRepositoryIdentities,
} from "@reviewrouter/features-review-run-control";
import type { GitLabWorkerInstances } from "./gitlab-worker-instances";

/** Bind the inventory projection through the existing fenced identity owner.
 * A cursor prevents a conflicting project from starving later projects. */
export class GitLabRepositoryIdentitySynchronizer {
  private after = "";
  constructor(
    private readonly prisma: Pick<PrismaClient, "repositoryConnection">,
    private readonly identities: Pick<
      ManageScmRepositoryIdentities,
      "resolveOrRegisterScmRepositoryIdentity" | "bindScmRepositoryIdentity"
    >,
    private readonly instances: Pick<GitLabWorkerInstances, "baseUrls">,
  ) {}

  async synchronize(
    limit: number,
  ): Promise<{ scanned: number; bound: number; failed: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new Error("gitlab_repository_identity_limit_invalid");
    const rows = await this.prisma.repositoryConnection.findMany({
      where: {
        retiredAt: null,
        id: { gt: this.after },
        provider: "gitlab",
        sourceBaseUrl: { in: await this.instances.baseUrls() },
        selected: true,
        archived: false,
        scmRepositoryIdentityId: null,
        gitlabInstallation: { status: "active" },
      },
      orderBy: { id: "asc" },
      take: limit,
      select: {
        id: true,
        workspaceId: true,
        sourceBaseUrl: true,
        externalRepositoryId: true,
      },
    });
    if (!rows.length) {
      this.after = "";
      return { scanned: 0, bound: 0, failed: 0 };
    }
    this.after = rows.at(-1)!.id;
    let bound = 0;
    let failed = 0;
    for (const row of rows) {
      try {
        if (
          !/^[1-9][0-9]{0,15}$/u.test(row.externalRepositoryId) ||
          !Number.isSafeInteger(Number(row.externalRepositoryId))
        )
          throw new Error("gitlab_repository_identity_invalid");
        const resolved =
          await this.identities.resolveOrRegisterScmRepositoryIdentity({
            provider: ScmProvider.GitLab,
            sourceBaseUrl: row.sourceBaseUrl,
            externalRepositoryId: row.externalRepositoryId,
          });
        const result = await this.identities.bindScmRepositoryIdentity({
          scmRepositoryIdentityId: resolved.identity.scmRepositoryIdentityId,
          expectedVersion: resolved.identity.version,
          workspaceId: row.workspaceId,
          repositoryConnectionId: row.id,
        });
        if (
          result.status !== ScmRepositoryIdentityBindingStatus.Bound &&
          result.status !== ScmRepositoryIdentityBindingStatus.Restored
        )
          throw new Error("gitlab_repository_identity_conflict");
        bound++;
      } catch {
        failed++;
      }
    }
    return { scanned: rows.length, bound, failed };
  }
}
