import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import { withGitLabConnection } from "@reviewrouter/features-auth/gitlab-connection";
import { listGitLabProjectPermissions } from "@reviewrouter/features-gitlab-integration";
import {
  repositoryPermissionAllowsDirectConfig,
  repositoryPermissionAllowsRepoManagement,
} from "../../../auth/server";
import { repositoryAccessCacheTtlMs } from "../../../workspace-access/server";
import {
  createGitLabAccountConnectionDependencies,
  isGitLabAccountConnectionConfigured,
} from "./gitlab-account-connection";
import { gitLabDotCom, gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";

const gitLabSource = gitLabDotComBaseUrl;
// A check that matched no connected project has no rows to cache. The browser
// keeps this note instead: it only stops repeated automatic checks and grants
// nothing, so it needs no signature.
const emptyCheckCookie = "rr_gitlab_access_empty";

export type GitLabRepositoryAccessState =
  /** No usable GitLab connection: the user can connect one. */
  "not_connected" | "check_needed" | "checked";

export type GitLabRepositoryAccess = {
  readonly state: GitLabRepositoryAccessState | null;
  readonly workspaceIds: readonly string[];
  readonly repositoryIds: ReadonlySet<string>;
  readonly directConfigRepositoryIds: ReadonlySet<string>;
  readonly checkedAt: Date | null;
};

/**
 * Cached GitLab rows that still count: the user's authorization must be live
 * and unchanged, so disconnecting or switching accounts ends access at once.
 */
export async function freshGitLabPermissionWhere(
  prisma: PrismaClient,
  userId: string,
  now: Date,
): Promise<Prisma.RepositoryPermissionCacheWhereInput | null> {
  const authorization = await prisma.gitLabUserAuthorization.findUnique({
    where: { userId_sourceBaseUrl: { userId, sourceBaseUrl: gitLabSource } },
    select: { revision: true, status: true },
  });
  if (
    !authorization ||
    !["active", "refreshing"].includes(authorization.status)
  )
    return null;
  return {
    userId,
    githubInstallationId: null,
    authorizationRevision: authorization.revision,
    expiresAt: { gt: now },
  };
}

/** Database only; safe to call while rendering. */
export async function readGitLabRepositoryAccess(input: {
  readonly prisma: PrismaClient;
  readonly userId: string;
  readonly excludedWorkspaceIds: readonly string[];
  readonly now?: Date;
}): Promise<GitLabRepositoryAccess> {
  const empty = {
    workspaceIds: [],
    repositoryIds: new Set<string>(),
    directConfigRepositoryIds: new Set<string>(),
    checkedAt: null,
  };
  if (!isGitLabAccountConnectionConfigured()) return { ...empty, state: null };
  const now = input.now ?? new Date();
  const where = await freshGitLabPermissionWhere(
    input.prisma,
    input.userId,
    now,
  );
  if (!where) return { ...empty, state: "not_connected" };
  const rows = await input.prisma.repositoryPermissionCache.findMany({
    where: {
      ...where,
      repository: {
        provider: "gitlab",
        selected: true,
        archived: false,
        gitlabInstallation: { status: "active" },
      },
    },
    select: {
      checkedAt: true,
      canManage: true,
      permission: true,
      repositoryId: true,
      repository: { select: { workspaceId: true } },
    },
  });
  const visible = rows.filter(
    (row) =>
      row.canManage &&
      !input.excludedWorkspaceIds.includes(row.repository.workspaceId),
  );
  const checkedEmpty =
    rows.length === 0 &&
    (await cookies()).get(emptyCheckCookie)?.value ===
      emptyCheckValue(input.userId, where);
  return {
    state: rows.length || checkedEmpty ? "checked" : "check_needed",
    workspaceIds: [
      ...new Set(visible.map((row) => row.repository.workspaceId)),
    ],
    repositoryIds: new Set(visible.map((row) => row.repositoryId)),
    directConfigRepositoryIds: new Set(
      visible
        .filter((row) =>
          repositoryPermissionAllowsDirectConfig({
            permission: row.permission,
          }),
        )
        .map((row) => row.repositoryId),
    ),
    checkedAt: rows[0]?.checkedAt ?? null,
  };
}

/**
 * Ask GitLab with the user's own token and publish the result. Never call this
 * while rendering: a failed token refresh clears the GitLab connection.
 */
export async function refreshGitLabRepositoryAccess(input: {
  readonly prisma: PrismaClient;
  readonly request: NextRequest;
  readonly userId: string;
}): Promise<void> {
  const { prisma, userId } = input;
  const emptyCheck = await withGitLabConnection(
    createGitLabAccountConnectionDependencies(input.request),
    async (lease, assertCurrent) => {
      if (lease.userId !== userId)
        throw new Error("gitlab_connection_requires_sign_in");
      const permissions = await listGitLabProjectPermissions({
        accessToken: lease.accessToken,
        assertCurrent,
        instance: gitLabDotCom(),
      });
      const now = new Date();
      return prisma.$transaction(async (tx) => {
        const current = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "GitLabUserAuthorization"
          WHERE "id" = ${lease.authorizationId} AND "userId" = ${userId}
            AND "status" = 'active' AND "revision" = ${lease.revision}
          FOR UPDATE
        `;
        if (current.length !== 1) throw new Error("gitlab_connection_changed");
        const repositories = await tx.repositoryConnection.findMany({
          where: {
            provider: "gitlab",
            sourceBaseUrl: gitLabSource,
            externalRepositoryId: { in: [...permissions.keys()] },
            selected: true,
            archived: false,
            gitlabInstallation: { status: "active" },
          },
          select: { id: true, externalRepositoryId: true },
        });
        await tx.repositoryPermissionCache.deleteMany({
          where: {
            userId,
            githubInstallationId: null,
            repository: { sourceBaseUrl: gitLabSource },
          },
        });
        await tx.repositoryPermissionCache.createMany({
          data: repositories.map((repository) => {
            const permission = permissions.get(
              repository.externalRepositoryId,
            )!;
            return {
              userId,
              repositoryId: repository.id,
              authorizationRevision: lease.revision,
              permission,
              canManage: repositoryPermissionAllowsRepoManagement({
                permission,
              }),
              checkedAt: now,
              expiresAt: new Date(now.getTime() + repositoryAccessCacheTtlMs),
            };
          }),
        });
        return repositories.length === 0
          ? emptyCheckValue(userId, { authorizationRevision: lease.revision })
          : null;
      });
    },
  );
  const jar = await cookies();
  if (emptyCheck)
    jar.set(emptyCheckCookie, emptyCheck, {
      httpOnly: true,
      maxAge: repositoryAccessCacheTtlMs / 1000,
      path: "/",
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });
  else jar.delete(emptyCheckCookie);
}

function emptyCheckValue(
  userId: string,
  where: Pick<
    Prisma.RepositoryPermissionCacheWhereInput,
    "authorizationRevision"
  >,
): string {
  return `${userId}.${String(where.authorizationRevision)}`;
}
