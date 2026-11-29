import type { PrismaClient } from "@prisma/client";
import { resolveGitHubUserAuthorizationAppSlug } from "@reviewrouter/features-auth";
import { getPrisma } from "./prisma";

/** SCM metadata comes from the user's grant, without relabeling their sign-in identity. */
export async function readDashboardUserBySource(
  sourceProvider: "github" | "gitlab",
  externalUserId: string,
  prisma: Pick<PrismaClient, "userExternalIdentity"> = getPrisma(),
) {
  const identity = await prisma.userExternalIdentity.findUnique({
    where: {
      provider_externalUserId: { provider: sourceProvider, externalUserId },
    },
    select: {
      user: {
        select: {
          id: true,
          githubUserId: true,
          githubLogin: true,
          githubAuthorizations: {
            where: { appSlug: resolveGitHubUserAuthorizationAppSlug() },
            select: { githubUserId: true, githubLogin: true },
          },
        },
      },
    },
  });
  if (identity === null) return null;
  const association = identity.user.githubAuthorizations?.[0];
  if (
    association &&
    identity.user.githubUserId !== null &&
    association.githubUserId !== identity.user.githubUserId
  )
    throw new Error("github_connection_owner_conflict");
  const githubUserId = association?.githubUserId ?? identity.user.githubUserId;
  return {
    id: identity.user.id,
    githubUserId: githubUserId?.toString() ?? null,
    githubLogin:
      association?.githubLogin ??
      (githubUserId === identity.user.githubUserId
        ? identity.user.githubLogin
        : null),
  };
}
