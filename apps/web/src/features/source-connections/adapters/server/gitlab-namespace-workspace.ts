import {
  ensureSourceWorkspace,
  ensureWorkspaceOwner,
} from "@reviewrouter/features-auth";
import {
  gitLabWebhookInstanceId,
  type GitLabInstallationGateway,
  type GitLabRootNamespace,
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

/** Namespace ids repeat across instances; GitLab.com keeps its slug. */
export function gitLabNamespaceWorkspaceSlug(
  sourceBaseUrl: string,
  namespaceId: string,
): string {
  const instanceId = gitLabWebhookInstanceId(sourceBaseUrl);
  return instanceId ? `gl-${instanceId}-${namespaceId}` : `gl-${namespaceId}`;
}

/** Read-only: where connecting this project would put it. */
export async function readGitLabConnectionTarget(
  prisma: PrismaClient,
  gateway: NamespaceGateway,
  input: {
    readonly projectId: string;
    readonly userId: string;
    readonly externalUserId: string;
    readonly sourceBaseUrl: string;
  },
): Promise<GitLabConnectionTarget> {
  const namespace = await gateway.resolveProjectRootNamespace(input);
  const slug = gitLabNamespaceWorkspaceSlug(input.sourceBaseUrl, namespace.id);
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
  const { provisioning, repository } = await readProjectRecords(prisma, input);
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
    readonly sourceBaseUrl: string;
  },
): Promise<{ readonly workspaceId: string }> {
  const { lease, projectId, sourceBaseUrl } = input;
  const namespace = await gateway.resolveProjectRootNamespace({ projectId });
  const slug = gitLabNamespaceWorkspaceSlug(input.sourceBaseUrl, namespace.id);
  const existing = await prisma.workspace.findUnique({
    where: { slug },
    select: { id: true },
  });
  await assertProjectAvailable(prisma, {
    projectId,
    sourceBaseUrl,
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
    sourceBaseUrl,
  });
}

async function assertProjectAvailable(
  prisma: PrismaClient,
  input: {
    readonly projectId: string;
    readonly sourceBaseUrl: string;
    readonly userId: string;
    readonly workspaceId: string | undefined;
  },
): Promise<void> {
  const { provisioning, repository } = await readProjectRecords(prisma, input);
  // The other workspace is never named: the caller may have no access to it.
  if (
    (provisioning && provisioning.workspaceId !== input.workspaceId) ||
    (repository && repository.workspaceId !== input.workspaceId)
  )
    throw new Error("gitlab_project_setup_repair_required");
  if (provisioning && provisioning.userId !== input.userId)
    throw new Error("gitlab_project_already_connected");
}

async function readProjectRecords(
  prisma: PrismaClient,
  {
    projectId,
    sourceBaseUrl,
  }: { readonly projectId: string; readonly sourceBaseUrl: string },
) {
  const provisioning = await prisma.gitLabProjectProvisioning.findUnique({
    where: {
      sourceBaseUrl_projectId: {
        sourceBaseUrl,
        projectId,
      },
    },
    select: { workspaceId: true, userId: true },
  });
  const repository = await prisma.repositoryConnection.findFirst({
    where: {
      retiredAt: null,
      provider: "gitlab",
      externalRepositoryId: projectId,
      sourceBaseUrl,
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
    readonly sourceBaseUrl: string;
  },
): Promise<{ readonly workspaceId: string }> {
  const { lease, namespace, sourceBaseUrl } = input;
  return prisma.$transaction(
    async (tx) => {
      await lockCurrentAuthorization(tx, {
        authorizationId: lease.authorizationId,
        userId: lease.userId,
        authorizationRevision: lease.revision,
        sourceBaseUrl,
      });
      const { workspaceId, created } = await ensureSourceWorkspace(tx, {
        slug: gitLabNamespaceWorkspaceSlug(sourceBaseUrl, namespace.id),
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
      // An omitted field means the GitLab response did not report an avatar;
      // keep the previous value. An explicit null clears a removed avatar.
      if (namespace.avatarUrl !== undefined) {
        await tx.workspace.update({
          where: { id: workspaceId },
          data: { gitLabNamespaceAvatarUrl: namespace.avatarUrl },
        });
      }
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
