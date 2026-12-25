import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";
import {
  ensureSourceWorkspace,
  ensureWorkspaceOwner,
} from "@reviewrouter/features-auth";
import type {
  GitLabInstallationGateway,
  GitLabRootNamespace,
} from "@reviewrouter/features-gitlab-integration";
import type { GitLabConnectionLease } from "@reviewrouter/features-auth/gitlab-connection";
import type { Prisma } from "@prisma/client";
import type { PrismaClient } from "@reviewrouter/platform-db";
import { lockCurrentAuthorization } from "./gitlab-project-publisher-guards";

type NamespaceGateway = Pick<
  GitLabInstallationGateway,
  "resolveProjectRootNamespace" | "isRootNamespaceOwner"
>;

export type GitLabConnectionTarget = Readonly<{
  workspaceName: string;
  workspaceSlug: string;
  exists: boolean;
  /** False only when no workspace exists and the user cannot create it. */
  canConnect: boolean;
  /** Owner or admin now, or the owner this connection will make. */
  canManage: boolean;
  connectedByOther: boolean;
  /** Recorded in another workspace; it is named only for its own members. */
  connectedElsewhere: null | Readonly<{
    workspace: null | Readonly<{ id: string; name: string }>;
  }>;
}>;

/** GitLab.com only, so the slug needs no host. */
export function gitLabNamespaceWorkspaceSlug(namespaceId: string): string {
  return `gl-${namespaceId}`;
}

/** Read-only: where connecting this project would put it. */
export async function readGitLabConnectionTarget(
  prisma: PrismaClient,
  gateway: NamespaceGateway,
  input: {
    readonly projectId: string;
    readonly userId: string;
    readonly externalUserId: string;
  },
): Promise<GitLabConnectionTarget> {
  const namespace = await gateway.resolveProjectRootNamespace(input);
  const slug = gitLabNamespaceWorkspaceSlug(namespace.id);
  const workspace = await prisma.workspace.findUnique({
    where: { slug },
    select: {
      id: true,
      name: true,
      deletionState: true,
      members: { where: { userId: input.userId }, select: { role: true } },
    },
  });
  if (workspace && workspace.deletionState !== "active")
    throw new Error("gitlab_workspace_deleted");
  const { provisioning, repository } = await readProjectRecords(
    prisma,
    input.projectId,
  );
  const otherWorkspaceId = [provisioning, repository].find(
    (record) => record && record.workspaceId !== workspace?.id,
  )?.workspaceId;
  const otherWorkspace = otherWorkspaceId
    ? await prisma.workspace.findFirst({
        where: {
          id: otherWorkspaceId,
          deletionState: "active",
          members: { some: { userId: input.userId } },
        },
        select: { id: true, name: true },
      })
    : null;
  const canCreate =
    !workspace &&
    (await gateway.isRootNamespaceOwner({
      namespace,
      externalUserId: input.externalUserId,
    }));
  const role = workspace?.members[0]?.role;
  return {
    workspaceName: workspace?.name ?? namespace.name,
    workspaceSlug: slug,
    exists: Boolean(workspace),
    canConnect: Boolean(workspace) || canCreate,
    canManage: canCreate || role === "owner" || role === "admin",
    connectedByOther:
      !otherWorkspaceId &&
      provisioning !== null &&
      provisioning.userId !== input.userId,
    connectedElsewhere: otherWorkspaceId ? { workspace: otherWorkspace } : null,
  };
}

/**
 * Choose, or create, the namespace workspace for a project. The caller must
 * have checked Maintainer access on the project first.
 */
export async function ensureGitLabNamespaceWorkspace(
  prisma: PrismaClient,
  gateway: NamespaceGateway,
  input: {
    readonly projectId: string;
    readonly lease: GitLabConnectionLease;
  },
): Promise<{ readonly workspaceId: string }> {
  const { lease, projectId } = input;
  const namespace = await gateway.resolveProjectRootNamespace({ projectId });
  const slug = gitLabNamespaceWorkspaceSlug(namespace.id);
  const existing = await prisma.workspace.findUnique({
    where: { slug },
    select: { id: true },
  });
  await assertProjectAvailable(prisma, {
    projectId,
    userId: lease.userId,
    workspaceId: existing?.id,
  });
  // Proof of control is needed only to create the workspace.
  const provenOwner =
    !existing &&
    (await gateway.isRootNamespaceOwner({
      namespace,
      externalUserId: lease.externalUserId,
    }));
  if (!existing && !provenOwner)
    throw new Error("gitlab_namespace_owner_required");
  return recordNamespaceWorkspace(prisma, {
    namespace,
    lease,
    provenOwner,
  });
}

async function assertProjectAvailable(
  prisma: PrismaClient,
  input: {
    readonly projectId: string;
    readonly userId: string;
    readonly workspaceId: string | undefined;
  },
): Promise<void> {
  const { provisioning, repository } = await readProjectRecords(
    prisma,
    input.projectId,
  );
  // The other workspace is never named: the caller may have no access to it.
  if (
    (provisioning && provisioning.workspaceId !== input.workspaceId) ||
    (repository && repository.workspaceId !== input.workspaceId)
  )
    throw new Error("gitlab_project_setup_repair_required");
  if (provisioning && provisioning.userId !== input.userId)
    throw new Error("gitlab_project_already_connected");
}

async function readProjectRecords(prisma: PrismaClient, projectId: string) {
  const provisioning = await prisma.gitLabProjectProvisioning.findUnique({
    where: {
      sourceBaseUrl_projectId: {
        sourceBaseUrl: gitLabDotComBaseUrl,
        projectId,
      },
    },
    select: { workspaceId: true, userId: true },
  });
  const repository = await prisma.repositoryConnection.findUnique({
    where: {
      provider_externalRepositoryId_sourceBaseUrl: {
        provider: "gitlab",
        externalRepositoryId: projectId,
        sourceBaseUrl: gitLabDotComBaseUrl,
      },
    },
    select: { workspaceId: true },
  });
  return { provisioning, repository };
}

async function recordNamespaceWorkspace(
  prisma: PrismaClient,
  input: {
    readonly namespace: GitLabRootNamespace;
    readonly lease: GitLabConnectionLease;
    readonly provenOwner: boolean;
  },
): Promise<{ readonly workspaceId: string }> {
  const { lease, namespace } = input;
  return prisma.$transaction(
    async (tx) => {
      await lockCurrentAuthorization(tx, {
        authorizationId: lease.authorizationId,
        userId: lease.userId,
        authorizationRevision: lease.revision,
      });
      const { workspaceId, created } = await ensureSourceWorkspace(tx, {
        slug: gitLabNamespaceWorkspaceSlug(namespace.id),
        name: namespace.name,
      });
      if (created) {
        // Never grant ownership without the proof, whatever was read before.
        if (!input.provenOwner)
          throw new Error("gitlab_namespace_owner_required");
        await ensureWorkspaceOwner(tx, {
          workspaceId,
          userId: lease.userId,
          githubLogin: null,
        });
      }
      await assertGitLabWorkspaceActive(tx, workspaceId);
      return { workspaceId };
    },
    { isolationLevel: "ReadCommitted" },
  );
}

/** Row lock: a concurrent workspace deletion waits or is seen. */
export async function assertGitLabWorkspaceActive(
  tx: Prisma.TransactionClient,
  workspaceId: string,
): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "Workspace"
    WHERE "id" = ${workspaceId} AND "deletionState" = 'active'
    FOR SHARE
  `;
  if (rows.length !== 1) throw new Error("gitlab_workspace_deleted");
}
