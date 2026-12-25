import { createHash } from "node:crypto";
import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  GitLabInstallationGateway,
  type GitLabRuntimeImages,
} from "@reviewrouter/features-gitlab-integration";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import type { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import type {
  GitLabReviewIngressScope,
  GitLabReviewIngressScopes,
} from "./gitlab-review-ingress-scope";
import {
  resolveGitLabManagedBranch,
  resolveGitLabManagedRuntimeImage,
} from "./gitlab-managed-branch-scope";

/** Evidence for direct V2 initialization, captured from the protected project. */
export class GitLabProtectedActivationInventory {
  constructor(
    private readonly prisma: Pick<PrismaClient, "$queryRaw">,
    private readonly scopes: Pick<GitLabReviewIngressScopes, "read">,
    private readonly leases: Pick<
      GitLabAutomationCredentialLeases,
      "acquireProject"
    >,
    private readonly clientId: string,
    private readonly runtimeImages: GitLabRuntimeImages,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly webhookDigest?: (scope: {
      projectId: string;
      workspaceId: string;
      userId: string;
      authorizationId: string;
    }) => string,
  ) {}

  async inspect(input: {
    readonly projectId: string;
    readonly scmRepositoryIdentityId: string;
  }): Promise<{
    readonly inventoryHash: string;
    readonly runtimeImage: string;
    readonly workspaceId: string;
    readonly repositoryConnectionId: string;
    readonly scmRepositoryIdentityId: string;
    readonly userId: string;
    readonly assertCurrent: () => Promise<void>;
  }> {
    const first = await this.scopes.read(input.projectId, this.clientId);
    if (first.scmRepositoryIdentityId !== input.scmRepositoryIdentityId)
      throw new Error("gitlab_activation_scope_changed");
    const lease = await this.leases.acquireProject({
      purpose: "inventory",
      projectId: first.projectId,
      workspaceId: first.workspaceId,
      repositoryConnectionId: first.repositoryConnectionId,
      scmRepositoryIdentityId: first.scmRepositoryIdentityId,
      userId: first.userId,
      authorizationId: first.authorizationId,
      externalUserId: first.externalUserId,
    });
    const current = await this.scopes.read(input.projectId, this.clientId);
    if (
      !sameIdentity(first, current) ||
      lease.userId !== current.userId ||
      lease.authorizationId !== current.authorizationId ||
      lease.externalUserId !== current.externalUserId ||
      lease.revision !== current.authorizationRevision
    )
      throw new Error("gitlab_activation_scope_changed");
    const assertCurrent = async () => {
      await lease.assertCurrent();
      const latest = await this.scopes.read(input.projectId, this.clientId);
      if (
        !sameIdentity(current, latest) ||
        latest.authorizationRevision !== lease.revision
      )
        throw new Error("gitlab_activation_scope_changed");
      await lease.assertCurrent();
    };
    await assertCurrent();
    const gateway = new GitLabInstallationGateway({
      token: lease.accessToken,
      tokenAuthMode: "bearer",
      assertCurrent,
      fetchImpl: this.fetchImpl,
    });
    const managedBranch = resolveGitLabManagedBranch(current);
    const runtimeImage = resolveGitLabManagedRuntimeImage(
      current.managedBranchRuntimeImage,
      this.runtimeImages,
    );
    const setup = await gateway.prepareProtectedReviewSetup({
      projectId: current.projectId,
      fullName: current.fullName,
      runtimeImage,
      ...(managedBranch ? { managedBranch } : {}),
    });
    if (setup.changed) throw new Error("gitlab_activation_setup_not_merged");
    await assertCurrent();
    const publisherScope = JSON.stringify({
      ...current,
      purpose: "inventory",
      clientId: this.clientId,
      webhookConfigDigest: this.webhookDigest?.(current) ?? "",
    });
    const assertReady = async () => {
      await assertCurrent();
      const publisher = await this.prisma.$queryRaw<Array<{ ready: boolean }>>`
        SELECT public.rr_gitlab_activation_publisher_ready(${publisherScope}::jsonb) AS ready
      `;
      if (publisher.length !== 1 || publisher[0]?.ready !== true)
        throw new Error("gitlab_activation_publisher_unavailable");
      await assertCurrent();
    };
    await assertReady();
    const inventory = {
      version: "gitlab-protected-activation-inventory-v1",
      projectId: current.projectId,
      workspaceId: current.workspaceId,
      repositoryConnectionId: current.repositoryConnectionId,
      scmRepositoryIdentityId: current.scmRepositoryIdentityId,
      userId: current.userId,
      bindingVersion: current.bindingVersion,
      authorizationId: current.authorizationId,
      authorizationRevision: current.authorizationRevision,
      fullName: current.fullName,
      runtimeImage,
      protectedBranch: setup.protectedBranch,
      configSha: setup.configSha,
      configRefUri: setup.configRefUri,
    };
    return {
      inventoryHash: createHash("sha256")
        .update(canonicalJson(inventory))
        .digest("hex"),
      runtimeImage,
      workspaceId: current.workspaceId,
      repositoryConnectionId: current.repositoryConnectionId,
      scmRepositoryIdentityId: current.scmRepositoryIdentityId,
      userId: current.userId,
      assertCurrent: assertReady,
    };
  }
}

function sameIdentity(
  a: GitLabReviewIngressScope,
  b: GitLabReviewIngressScope,
) {
  return (
    a.projectId === b.projectId &&
    a.workspaceId === b.workspaceId &&
    a.repositoryConnectionId === b.repositoryConnectionId &&
    a.scmRepositoryIdentityId === b.scmRepositoryIdentityId &&
    a.bindingVersion === b.bindingVersion &&
    a.fullName === b.fullName &&
    a.archived === b.archived &&
    a.userId === b.userId &&
    a.authorizationId === b.authorizationId &&
    a.externalUserId === b.externalUserId &&
    a.managedBranchName === b.managedBranchName &&
    a.managedBranchCommitSha === b.managedBranchCommitSha &&
    a.managedBranchState === b.managedBranchState &&
    a.managedBranchRuntimeImage === b.managedBranchRuntimeImage
  );
}
