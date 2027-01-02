import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import { withGitLabConnection } from "@reviewrouter/features-auth/gitlab-connection";
import {
  gitLabInstanceId,
  listGitLabProjectPermissions,
} from "@reviewrouter/features-gitlab-integration";
import {
  repositoryPermissionAllowsDirectConfig,
  repositoryPermissionAllowsRepoManagement,
} from "../../../auth/server";
import { repositoryAccessCacheTtlMs } from "../../../workspace-access/server";
import { isGitLabAccountConnectionConfigured } from "./gitlab-account-connection";
import { gitLabInstancesConfiguration } from "./gitlab-instance-registry";
import {
  createGitLabInstanceProjectContext,
  dotComProjectContext,
} from "./gitlab-project-context";
import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";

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

/** The user's grants: GitLab.com and, while enabled for them, own instances. */
async function readGitLabSources(prisma: PrismaClient, userId: string) {
  const rows = await prisma.gitLabUserAuthorization.findMany({
    where: { userId },
    select: { sourceBaseUrl: true, revision: true, status: true },
    orderBy: { sourceBaseUrl: "asc" },
  });
  const instances = gitLabInstancesConfiguration(userId) !== null;
  return rows.filter(
    (row) => instances || row.sourceBaseUrl === gitLabDotComBaseUrl,
  );
}

/**
 * Cached GitLab rows that still count: the user's authorization must be live
 * and unchanged, so disconnecting or switching accounts ends access at once.
 * Revisions repeat across instances, so each is bound to its own URL.
 */
export async function freshGitLabPermissionWhere(
  prisma: PrismaClient,
  userId: string,
  now: Date,
): Promise<Prisma.RepositoryPermissionCacheWhereInput | null> {
  const live = (await readGitLabSources(prisma, userId)).filter((row) =>
    ["active", "refreshing"].includes(row.status),
  );
  if (live.length === 0) return null;
  // `AND` so that a caller's own `repository` filter cannot replace these.
  return {
    userId,
    githubInstallationId: null,
    expiresAt: { gt: now },
    AND: [
      {
        OR: live.map((row) => ({
          authorizationRevision: row.revision,
          repository: { sourceBaseUrl: row.sourceBaseUrl },
        })),
      },
    ],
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
  if (
    !isGitLabAccountConnectionConfigured() &&
    gitLabInstancesConfiguration(input.userId) === null
  )
    return { ...empty, state: null };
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
 * Ask each GitLab with the user's own token and publish the result. Never call
 * this while rendering: a failed token refresh clears that GitLab connection.
 * One unreachable instance keeps its cache until expiry and affects no other.
 */
export async function refreshGitLabRepositoryAccess(input: {
  readonly prisma: PrismaClient;
  readonly request: NextRequest;
  readonly userId: string;
}): Promise<void> {
  const sources = await readGitLabSources(input.prisma, input.userId);
  if (sources.length === 0) throw new Error("gitlab_connection_unavailable");
  const results = await Promise.allSettled(
    sources.map((source) => refreshSourceAccess(input, source.sourceBaseUrl)),
  );
  const matched = results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
  if (matched.length === 0) throw (results[0] as PromiseRejectedResult).reason;
  const where = await freshGitLabPermissionWhere(
    input.prisma,
    input.userId,
    new Date(),
  );
  const jar = await cookies();
  if (where && matched.every((count) => count === 0))
    jar.set(emptyCheckCookie, emptyCheckValue(input.userId, where), {
      httpOnly: true,
      maxAge: repositoryAccessCacheTtlMs / 1000,
      path: "/",
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });
  else jar.delete(emptyCheckCookie);
}

/** Replaces the cache of one GitLab; returns how many projects matched. */
async function refreshSourceAccess(
  input: {
    readonly prisma: PrismaClient;
    readonly request: NextRequest;
    readonly userId: string;
  },
  sourceBaseUrl: string,
): Promise<number> {
  const { prisma, userId } = input;
  const context =
    sourceBaseUrl === gitLabDotComBaseUrl
      ? await dotComProjectContext(input.request)
      : await createGitLabInstanceProjectContext(input.request, {
          params: Promise.resolve({
            instanceId: gitLabInstanceId(sourceBaseUrl),
          }),
        });
  return withGitLabConnection(
    context.connection,
    async (lease, assertCurrent) => {
      if (lease.userId !== userId)
        throw new Error("gitlab_connection_requires_sign_in");
      const permissions = await listGitLabProjectPermissions({
        accessToken: lease.accessToken,
        assertCurrent,
        instance: context.instance,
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
            retiredAt: null,
            provider: "gitlab",
            sourceBaseUrl,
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
            repository: { sourceBaseUrl },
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
        return repositories.length;
      });
    },
  );
}

/** Changes whenever any of the user's live grants does. */
function emptyCheckValue(
  userId: string,
  where: Prisma.RepositoryPermissionCacheWhereInput,
): string {
  const grants = createHash("sha256").update(JSON.stringify(where.AND));
  return `${userId}.${grants.digest("hex").slice(0, 16)}`;
}
