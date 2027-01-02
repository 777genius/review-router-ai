import { scmProviderCapability } from "@reviewrouter/shared/scm";
import type { PrismaClient } from "@prisma/client";
import type { NativeIdentityLinkResult } from "../../domain/authenticated-principal";
import type {
  WorkspaceMembership,
  WorkspaceMembershipRepositoryPort,
} from "../../application/ports/workspace-membership-repository-port";
import { ensurePersonalWorkspaceOwner } from "./personal-workspace";

export class PrismaWorkspaceMembershipRepository implements WorkspaceMembershipRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  async ensurePersonalWorkspaceOwner(
    principal: NativeIdentityLinkResult,
  ): Promise<WorkspaceMembership> {
    const githubLogin = scmProviderCapability(
      principal.provider,
      "installationScopedReview",
    )
      ? (principal.githubLogin ?? null)
      : null;
    return this.prisma.$transaction((transaction) =>
      ensurePersonalWorkspaceOwner(transaction, {
        userId: principal.userId,
        githubLogin,
        name: `@${principal.login}`,
      }),
    );
  }

  async ensureGitHubUserInstallationWorkspaceOwners(
    principal: NativeIdentityLinkResult,
  ): Promise<readonly WorkspaceMembership[]> {
    if (
      !scmProviderCapability(principal.provider, "installationScopedReview") ||
      !principal.githubLogin
    ) {
      return [];
    }
    const installations = await this.prisma.gitHubInstallation.findMany({
      where: {
        accountType: "User",
        status: "active",
        accountLogin: {
          equals: principal.githubLogin,
          mode: "insensitive",
        },
      },
      select: {
        workspace: {
          select: {
            id: true,
            slug: true,
            members: {
              where: { userId: principal.userId },
              select: { role: true },
            },
          },
        },
      },
    });

    const memberships: WorkspaceMembership[] = [];
    for (const installation of installations) {
      // Login is a read of stable-User membership, never installation enrollment.
      const member = installation.workspace.members[0];
      if (!member) continue;
      memberships.push({
        workspaceId: installation.workspace.id,
        workspaceSlug: installation.workspace.slug,
        role: member.role,
        source: "github_user_installation",
      });
    }

    return memberships;
  }
}
