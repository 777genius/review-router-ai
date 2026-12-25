import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  GitLabInstallationGateway,
  GitLabManagedReviewBranchGateway,
  GitLabProtectedBranchPolicyGateway,
} from "@reviewrouter/features-gitlab-integration";
import type { GitLabActivationRelease } from "./gitlab-activation-release";
import type { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import {
  sameGitLabReviewIngressScope,
  type GitLabReviewIngressScope,
  type GitLabReviewIngressScopes,
} from "./gitlab-review-ingress-scope";

const retryDelayMs = 60_000;

/** Move idle managed branches to the current runtime image. A claimed update
 * is resumed from the provider's branch state, never assumed to have failed. */
export class GitLabManagedBranchUpdateSweep {
  private after = "";
  private readonly retryAfter = new Map<string, number>();
  constructor(
    private readonly d: {
      readonly prisma: Pick<PrismaClient, "$queryRaw">;
      readonly scopes: Pick<GitLabReviewIngressScopes, "read">;
      readonly leases: Pick<GitLabAutomationCredentialLeases, "acquireProject">;
      readonly release: Pick<GitLabActivationRelease, "inspect">;
      readonly clientId: string;
      readonly currentImage: string;
      readonly now: () => Date;
      readonly fetchImpl?: typeof fetch;
    },
  ) {}

  async run(
    limit: number,
  ): Promise<{ scanned: number; updated: number; failed: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new Error("gitlab_managed_branch_batch_invalid");
    const rows = await this.d.prisma.$queryRaw<
      Array<{ id: string; projectId: string }>
    >`
      SELECT r."id", r."externalRepositoryId" AS "projectId"
      FROM "RepositoryConnection" r
      JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
      JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId"
      WHERE r."id" > ${this.after} AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com'
        AND r."selected" AND NOT r."archived" AND g."status"::text = 'active' AND p."phase" = 'completed'
        AND (p."managedBranchState" = 'update_pending'
          OR (p."managedBranchState" = 'ready' AND p."managedBranchRuntimeImage" <> ${this.d.currentImage}))
      ORDER BY r."id" ASC LIMIT ${limit}
    `;
    if (!rows.length) {
      this.after = "";
      return { scanned: 0, updated: 0, failed: 0 };
    }
    this.after = rows.at(-1)!.id;
    let updated = 0;
    let failed = 0;
    const now = this.d.now().getTime();
    for (const row of rows) {
      if ((this.retryAfter.get(row.id) ?? 0) > now) continue;
      this.retryAfter.delete(row.id);
      try {
        if (await this.update(row)) {
          updated++;
          continue;
        }
      } catch {
        failed++;
      }
      if (this.retryAfter.size >= 1000)
        this.retryAfter.delete(this.retryAfter.keys().next().value!);
      this.retryAfter.set(row.id, now + retryDelayMs);
    }
    return { scanned: rows.length, updated, failed };
  }

  /** False means the project is busy or its grant is about to expire. */
  private async update(candidate: {
    readonly id: string;
    readonly projectId: string;
  }): Promise<boolean> {
    const { d } = this;
    const initial = await d.scopes.read(candidate.projectId, d.clientId);
    if (initial.repositoryConnectionId !== candidate.id)
      throw new Error("gitlab_managed_branch_scope_changed");
    const lease = await d.leases.acquireProject({
      purpose: "inventory",
      projectId: initial.projectId,
      workspaceId: initial.workspaceId,
      repositoryConnectionId: initial.repositoryConnectionId,
      scmRepositoryIdentityId: initial.scmRepositoryIdentityId,
      userId: initial.userId,
      authorizationId: initial.authorizationId,
      externalUserId: initial.externalUserId,
    });
    const scope = await d.scopes.read(candidate.projectId, d.clientId);
    if (
      !sameGitLabReviewIngressScope(initial, scope) ||
      lease.userId !== scope.userId ||
      lease.authorizationId !== scope.authorizationId ||
      lease.externalUserId !== scope.externalUserId ||
      lease.revision !== scope.authorizationRevision
    )
      throw new Error("gitlab_managed_branch_scope_changed");
    if (lease.accessTokenExpiresAt.getTime() <= d.now().getTime() + 120_000)
      return false;
    const branch = scope.managedBranchName;
    const commitSha = scope.managedBranchCommitSha;
    const targetImage = scope.managedBranchTargetImage ?? d.currentImage;
    if (!branch || !commitSha)
      throw new Error("gitlab_managed_branch_scope_changed");
    const { projectId, fullName } = scope;
    const receipt = { branch, commitSha, targetImage };
    if (scope.managedBranchState === "ready") {
      // Check everything that can fail before the claim pauses dispatch.
      await d.release.inspect(targetImage);
      await lease.assertCurrent();
      await new GitLabProtectedBranchPolicyGateway(
        lease.accessToken,
        d.fetchImpl,
      ).inspect({
        projectId,
        fullName,
        managedBranch: { name: branch, commitSha },
      });
      if (!(await this.change(scope, "claim", receipt))) return false;
    }
    const updated = await new GitLabManagedReviewBranchGateway(
      lease.accessToken,
      lease.assertCurrent,
      d.fetchImpl,
    ).updateRuntimeImage({
      projectId,
      branch,
      commitSha,
      runtimeImage: targetImage,
    });
    const setup = await new GitLabInstallationGateway({
      token: lease.accessToken,
      tokenAuthMode: "bearer",
      assertCurrent: lease.assertCurrent,
      fetchImpl: d.fetchImpl,
    }).prepareProtectedReviewSetup({
      projectId,
      fullName,
      runtimeImage: targetImage,
      managedBranch: { name: branch, commitSha: updated.commitSha },
    });
    if (setup.changed || setup.configSha !== updated.commitSha)
      throw new Error("gitlab_managed_branch_attestation_invalid");
    if (
      !(await this.change(scope, "complete", {
        ...receipt,
        updatedCommitSha: updated.commitSha,
      }))
    )
      throw new Error("gitlab_managed_branch_scope_changed");
    return true;
  }

  private async change(
    scope: GitLabReviewIngressScope,
    action: "claim" | "complete",
    data: object,
  ): Promise<boolean> {
    const target = JSON.stringify({
      ...scope,
      purpose: "inventory",
      clientId: this.d.clientId,
    });
    const payload = JSON.stringify(data);
    const rows = await this.d.prisma.$queryRaw<Array<{ changed: boolean }>>`
      SELECT public.rr_gitlab_managed_branch_update(${target}::jsonb, ${action}, ${payload}::jsonb) AS changed
    `;
    return rows.length === 1 && rows[0]?.changed === true;
  }
}
