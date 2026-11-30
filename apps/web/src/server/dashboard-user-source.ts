import type { Prisma, PrismaClient } from "@prisma/client";
import { cache } from "react";
import { resolveGitHubUserAuthorizationAppSlug } from "@reviewrouter/features-auth";
import { getPrisma } from "./prisma";

// Preserve the existing RSC request cache with the complete native identity key.
const findDashboardUserBySource = cache(readDashboardUserBySource);

export function readDashboardUserBySourceIdentity(
  input: {
    readonly sourceProvider: "github" | "gitlab";
    readonly sourceInstance: string | null;
    readonly externalUserId: string;
  },
  prisma?: Pick<PrismaClient, "userExternalIdentity">,
): ReturnType<typeof readDashboardUserBySource> {
  return prisma
    ? readDashboardUserBySource(
        input.sourceProvider,
        input.externalUserId,
        input.sourceInstance,
        prisma,
      )
    : findDashboardUserBySource(
        input.sourceProvider,
        input.externalUserId,
        input.sourceInstance,
      );
}

/** SCM metadata comes from the user's grant, without relabeling their sign-in identity. */
export async function readDashboardUserBySource(
  sourceProvider: "github" | "gitlab",
  externalUserId: string,
  sourceInstance: string | null,
  prisma?: Pick<PrismaClient, "userExternalIdentity">,
) {
  if (
    sourceProvider === "gitlab" &&
    (typeof sourceInstance !== "string" || sourceInstance.trim().length === 0)
  )
    return null;
  const identity = await (prisma ?? getPrisma()).userExternalIdentity.findUnique({
    where: {
      provider_externalUserId: { provider: sourceProvider, externalUserId },
      ...(sourceProvider === "gitlab"
        ? { providerInstance: sourceInstance }
        : {}),
    },
    select: { user: { select: dashboardUserSelection() } },
  });
  if (identity === null) return null;
  return dashboardUser(identity.user);
}

function dashboardUserSelection() {
  return {
    id: true,
    githubUserId: true,
    githubLogin: true,
    githubAuthorizations: {
      where: { appSlug: resolveGitHubUserAuthorizationAppSlug() },
      select: { githubUserId: true, githubLogin: true },
    },
  } as const;
}

function dashboardUser(
  user: Prisma.UserGetPayload<{ select: ReturnType<typeof dashboardUserSelection> }>,
) {
  const association = user.githubAuthorizations?.[0];
  if (
    association &&
    user.githubUserId !== null &&
    association.githubUserId !== user.githubUserId
  )
    throw new Error("github_connection_owner_conflict");
  const githubUserId = association?.githubUserId ?? user.githubUserId;
  return {
    id: user.id,
    githubUserId: githubUserId?.toString() ?? null,
    githubLogin:
      association?.githubLogin ??
      (githubUserId === user.githubUserId
        ? user.githubLogin
        : null),
  };
}

/** A central session already proves this local owner; SCM remains separate metadata. */
export async function readDashboardUserByLocalId(
  userId: string,
  prisma?: Pick<PrismaClient, "user">,
) {
  const user = await (prisma ?? getPrisma()).user.findUnique({
    where: { id: userId },
    select: dashboardUserSelection(),
  });
  return user === null ? null : dashboardUser(user);
}
