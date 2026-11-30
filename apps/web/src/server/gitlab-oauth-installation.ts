import type { NextRequest } from "next/server";
import {
  assertWorkspaceAdminAllowed,
  PrismaWorkspaceAccessRepository,
} from "@reviewrouter/features-auth";
import {
  GitLabConnectionFailure,
  withGitLabConnection,
} from "@reviewrouter/features-auth/gitlab-connection";
import { createGitLabConnectionDependencies } from "./gitlab-connection";
import { assertDashboardWorkspaceAdminMutationAllowed } from "./dashboard-mutations";
import { dashboardLocalAdminGithubLogins } from "./dashboard-principal";
import {
  discoverGitLabConnectProjects,
  installGitLabConnectProjects,
} from "./gitlab-connect";

export async function discoverGitLabOAuthProjects(
  request: NextRequest,
  input: {
    readonly workspaceId: string;
    readonly sourceUrl: string;
  },
) {
  const selected = {
    workspaceId: input.workspaceId,
    sourceUrl: input.sourceUrl,
  };
  const dependencies = createGitLabConnectionDependencies(request);
  return withGitLabConnection(
    "inventory",
    { ...selected, projectIds: [] },
    dependencies,
    async (lease, _actor, assertCurrent) =>
      discoverGitLabConnectProjects({
        ...selected,
        token: lease.accessToken,
        oauth: {
          providerInstance: dependencies.configuration.providerInstance,
          beforeRequest: assertCurrent,
          rejected: () => dependencies.store.invalidateLease(lease),
          beforeCommit: async () => {
            throw new GitLabConnectionFailure("permission-required");
          },
        },
      }),
  );
}

export async function installGitLabOAuthProjects(
  request: NextRequest,
  input: {
    readonly workspaceId: string;
    readonly sourceUrl: string;
    readonly reviewToken: string;
    readonly selectedProjectIds: readonly string[];
  },
) {
  const selected = {
    workspaceId: input.workspaceId,
    sourceUrl: input.sourceUrl,
    reviewToken: input.reviewToken,
    selectedProjectIds: [...input.selectedProjectIds],
  };
  const dashboardActor = await assertDashboardWorkspaceAdminMutationAllowed(
    selected.workspaceId,
  );
  const dependencies = createGitLabConnectionDependencies(request);
  return withGitLabConnection(
    "setup",
    {
      workspaceId: selected.workspaceId,
      sourceUrl: selected.sourceUrl,
      projectIds: selected.selectedProjectIds,
    },
    dependencies,
    async (lease, actor, assertCurrent) => {
      if (actor.userId !== dashboardActor.userId)
        throw new GitLabConnectionFailure("sign-in-required");
      return installGitLabConnectProjects({
        ...selected,
        token: lease.accessToken,
        installedByUserId: actor.userId,
        oauth: {
          providerInstance: dependencies.configuration.providerInstance,
          beforeRequest: assertCurrent,
          rejected: () => dependencies.store.invalidateLease(lease),
          async beforeCommit(tx) {
            await dependencies.store.assertLeaseInTransaction(tx, actor, lease);
            await tx.$queryRaw`SELECT "workspaceId" FROM "WorkspaceMember"
            WHERE "workspaceId" = ${selected.workspaceId} AND "userId" = ${actor.userId} FOR SHARE`;
            const local = await tx.user.findUnique({
              where: { id: actor.userId },
              select: { githubUserId: true, githubLogin: true },
            });
            if (local === null)
              throw new GitLabConnectionFailure("sign-in-required");
            await assertWorkspaceAdminAllowed(
              {
                workspaceId: selected.workspaceId,
                userId: actor.userId,
                githubUserId: local.githubUserId?.toString() ?? "",
                githubLogin: local.githubLogin ?? "",
                localAdminGithubLogins:
                  dashboardLocalAdminGithubLogins(dashboardActor),
              },
              { workspaceAccess: new PrismaWorkspaceAccessRepository(tx) },
            );
            if (!actor.valid())
              throw new GitLabConnectionFailure("sign-in-required");
          },
        },
      });
    },
  );
}
