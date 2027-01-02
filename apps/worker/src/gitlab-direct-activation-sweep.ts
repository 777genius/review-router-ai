import type { PrismaClient } from "@reviewrouter/platform-db";
import type { GitLabDirectActivation } from "./gitlab-direct-activation";
import type { GitLabWorkerInstances } from "./gitlab-worker-instances";

/** Discover uninitialized projects without repeatedly delaying unrelated work. */
export class GitLabDirectActivationSweep {
  private after = "";
  private readonly retryAfter = new Map<string, number>();
  constructor(
    private readonly prisma: Pick<PrismaClient, "$queryRaw">,
    private readonly activation: Pick<GitLabDirectActivation, "activate">,
    private readonly now: () => Date,
    private readonly instances: Pick<GitLabWorkerInstances, "baseUrls">,
  ) {}

  async run(
    limit: number,
  ): Promise<{ scanned: number; created: number; failed: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new Error("gitlab_activation_batch_invalid");
    const baseUrls = await this.instances.baseUrls();
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        projectId: string;
        sourceBaseUrl: string;
        scmRepositoryIdentityId: string;
      }>
    >`
      SELECT r."id", r."externalRepositoryId" AS "projectId", r."sourceBaseUrl", r."scmRepositoryIdentityId"
      FROM "RepositoryConnection" r
      JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
      JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
      LEFT JOIN "ReviewMutationAuthority" a ON a."scmRepositoryIdentityId" = r."scmRepositoryIdentityId" AND a."laneKind"::text = 'hosted_reviewrouter_app'
      WHERE r."id" > ${this.after} AND r."retiredAt" IS NULL AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = ANY(${baseUrls}::text[])
        AND r."selected" AND NOT r."archived" AND r."scmRepositoryIdentityId" IS NOT NULL
        AND g."status"::text = 'active' AND g."sourceKind" = 'project' AND p."phase" = 'completed'
        AND a."scmRepositoryIdentityId" IS NULL
      ORDER BY r."id" ASC LIMIT ${limit}
    `;
    if (!rows.length) {
      this.after = "";
      return { scanned: 0, created: 0, failed: 0 };
    }
    this.after = rows.at(-1)!.id;
    let created = 0,
      failed = 0;
    const now = this.now().getTime();
    for (const row of rows) {
      if ((this.retryAfter.get(row.id) ?? 0) > now) continue;
      try {
        const result = await this.activation.activate({
          projectId: row.projectId,
          sourceBaseUrl: row.sourceBaseUrl,
          scmRepositoryIdentityId: row.scmRepositoryIdentityId,
        });
        if (result === "created") created++;
        if (result === "blocked") {
          if (this.retryAfter.size >= 1000)
            this.retryAfter.delete(this.retryAfter.keys().next().value!);
          this.retryAfter.set(row.id, now + 300_000);
        } else this.retryAfter.delete(row.id);
      } catch {
        if (this.retryAfter.size >= 1000)
          this.retryAfter.delete(this.retryAfter.keys().next().value!);
        this.retryAfter.set(row.id, now + 300_000);
        failed++;
      }
    }
    return { scanned: rows.length, created, failed };
  }
}
