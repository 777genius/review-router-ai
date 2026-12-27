import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  GitLabInstallationGateway,
  GitLabManagedReviewBranchGateway,
  GitLabProtectedBranchPolicyGateway,
} from "@reviewrouter/features-gitlab-integration";
import type { GitLabActivationRelease } from "./gitlab-activation-release";
import type { GitLabWorkerInstances } from "./gitlab-worker-instances";
import type { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import {
  sameGitLabReviewIngressScope,
  type GitLabReviewIngressScope,
  type GitLabReviewIngressScopes,
} from "./gitlab-review-ingress-scope";
import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";

/** Longer than a GitLab request can run, so a refused retry also settles any
 * earlier attempt with an unknown outcome. */
const retryDelayMs = 120_000;
/** After GitLab or the branch policy refused the update, reviews continue on
 * the previous image and only an owner can change the outcome. */
const refusedRetryDelayMs = 6 * 60 * 60_000;
const providerBudgetMs = 60_000;

/** `baseUrl/projectId` of projects whose branches may start an update. Empty
 * means none. */
export type GitLabBranchUpdateProjects = "all" | readonly string[];

export function parseGitLabBranchUpdateProjects(
  raw: string | undefined,
): GitLabBranchUpdateProjects {
  const value = raw?.trim() ?? "";
  if (value === "" || value === "all") return value === "all" ? "all" : [];
  const projects = value.split(",").map((item) => item.trim());
  return projects.map((item) => {
    // `host/projectId`; a bare id means GitLab.com.
    const match = /^(?:([a-z0-9.-]+)\/)?([1-9][0-9]{0,15})$/u.exec(item);
    if (!match) throw new Error("gitlab_branch_update_projects_invalid");
    const base = match[1] ? `https://${match[1]}` : gitLabDotComBaseUrl;
    return `${base}/${match[2]}`;
  });
}

const refusals = new Set([
  GitLabManagedReviewBranchGateway.rejected,
  "gitlab_protected_branch_push_denied",
]);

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
      readonly instances: Pick<GitLabWorkerInstances, "baseUrls">;
      readonly currentImage: string;
      /** Images whose job supports a self-managed instance. */
      readonly selfManagedImages: ReadonlySet<string>;
      readonly projects: GitLabBranchUpdateProjects;
      readonly now: () => Date;
    },
  ) {}

  async run(
    limit: number,
  ): Promise<{ scanned: number; updated: number; failed: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new Error("gitlab_managed_branch_batch_invalid");
    const all = this.d.projects === "all";
    const projects = this.d.projects === "all" ? [] : [...this.d.projects];
    const baseUrls = await this.d.instances.baseUrls();
    // A claimed update pauses the project, so it is finished in any case.
    const rows = await this.d.prisma.$queryRaw<
      Array<{ id: string; projectId: string; sourceBaseUrl: string }>
    >`
      SELECT r."id", r."externalRepositoryId" AS "projectId", r."sourceBaseUrl"
      FROM "RepositoryConnection" r
      JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
      JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
      WHERE r."id" > ${this.after} AND r."retiredAt" IS NULL AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = ANY(${baseUrls}::text[])
        AND r."selected" AND NOT r."archived" AND g."status"::text = 'active' AND p."phase" = 'completed'
        AND (p."managedBranchState" = 'update_pending'
          OR (p."managedBranchState" = 'ready' AND p."managedBranchRuntimeImage" <> ${this.d.currentImage}
            AND (${all}::boolean OR p."sourceBaseUrl" || '/' || p."projectId" = ANY(${projects}::text[]))))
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
      let delay = retryDelayMs;
      try {
        if (await this.update(row)) {
          updated++;
          continue;
        }
      } catch (error) {
        failed++;
        if (error instanceof Error && refusals.has(error.message))
          delay = refusedRetryDelayMs;
      }
      if (this.retryAfter.size >= 1000)
        this.retryAfter.delete(this.retryAfter.keys().next().value!);
      this.retryAfter.set(row.id, now + delay);
    }
    return { scanned: rows.length, updated, failed };
  }

  /** False means the project is busy or its grant is about to expire. */
  private async update(candidate: {
    readonly id: string;
    readonly projectId: string;
    readonly sourceBaseUrl: string;
  }): Promise<boolean> {
    const { d } = this;
    const deadline = AbortSignal.timeout(providerBudgetMs);
    const initial = await d.scopes.read(
      candidate.projectId,
      candidate.sourceBaseUrl,
    );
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
      sourceBaseUrl: initial.sourceBaseUrl,
    });
    const instance = {
      ...lease.instance,
      fetch: ((url, init) =>
        lease.instance.fetch(url, {
          ...init,
          signal: init?.signal
            ? AbortSignal.any([init.signal, deadline])
            : deadline,
        })) satisfies typeof fetch,
    };
    const scope = await d.scopes.read(
      candidate.projectId,
      candidate.sourceBaseUrl,
    );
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
    // An image without self-managed support must not reach such a branch.
    if (
      candidate.sourceBaseUrl !== gitLabDotComBaseUrl &&
      !d.selfManagedImages.has(targetImage)
    )
      return false;
    const { projectId, fullName } = scope;
    const runnerTag = scope.managedBranchRunnerTag ?? undefined;
    const receipt = { branch, commitSha, targetImage };
    // A pending claim fixes the target, but its release binding can be
    // revoked between attempts, including after a lost commit response.
    await d.release.inspect(targetImage);
    await lease.assertCurrent();
    if (scope.managedBranchState === "ready") {
      await new GitLabProtectedBranchPolicyGateway(
        lease.accessToken,
        instance,
      ).inspect({
        projectId,
        fullName,
        managedBranch: { name: branch, commitSha },
        requirePush: true,
      });
      deadline.throwIfAborted();
      if (!(await this.change(scope, "claim", receipt))) return false;
    }
    const updated = await new GitLabManagedReviewBranchGateway(
      lease.accessToken,
      lease.assertCurrent,
      instance,
    )
      .updateRuntimeImage({
        projectId,
        branch,
        commitSha,
        runtimeImage: targetImage,
        runnerTag,
      })
      .catch(async (error: unknown) => {
        if (
          error instanceof Error &&
          error.message === GitLabManagedReviewBranchGateway.rejected &&
          !(await this.change(scope, "release", receipt))
        )
          throw new Error("gitlab_managed_branch_scope_changed");
        throw error;
      });
    const setup = await new GitLabInstallationGateway({
      token: lease.accessToken,
      tokenAuthMode: "bearer",
      assertCurrent: lease.assertCurrent,
      instance: instance,
    }).prepareProtectedReviewSetup({
      projectId,
      fullName,
      runtimeImage: targetImage,
      managedBranch: { name: branch, commitSha: updated.commitSha, runnerTag },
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
    action: "claim" | "complete" | "release",
    data: object,
  ): Promise<boolean> {
    const target = JSON.stringify({
      ...scope,
      purpose: "inventory",
    });
    const payload = JSON.stringify(data);
    const rows = await this.d.prisma.$queryRaw<Array<{ changed: boolean }>>`
      SELECT public.rr_gitlab_managed_branch_update(${target}::jsonb, ${action}, ${payload}::jsonb) AS changed
    `;
    return rows.length === 1 && rows[0]?.changed === true;
  }
}
