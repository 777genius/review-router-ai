import type { Prisma } from "@prisma/client";

export type GitLabPublisherResumeIdentity = Readonly<{
  projectId: string;
  fullName: string;
  workspaceId: string;
  userId: string;
  authorizationId: string;
  authorizationRevision: number;
}>;

/** A final database transition must observe the same active grant revision. */
export async function lockCurrentAuthorization(
  tx: Prisma.TransactionClient,
  input: Pick<
    GitLabPublisherResumeIdentity,
    "authorizationId" | "userId" | "authorizationRevision"
  > & { readonly sourceBaseUrl: string },
): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "GitLabUserAuthorization"
    WHERE "id" = ${input.authorizationId} AND "userId" = ${input.userId}
      AND "sourceBaseUrl" = ${input.sourceBaseUrl} AND "scope" = 'api'
      AND "status" = 'active' AND "revision" = ${input.authorizationRevision}
      AND "accessTokenExpiresAt" > clock_timestamp()
    FOR UPDATE
  `;
  if (rows.length !== 1) throw new Error("gitlab_connection_changed");
}

export async function assertSelectedInventory(
  tx: Pick<Prisma.TransactionClient, "repositoryConnection">,
  input: GitLabPublisherResumeIdentity & { readonly sourceBaseUrl: string },
  installationId?: string,
): Promise<string> {
  const repo = await tx.repositoryConnection.findUnique({
    where: {
      provider_externalRepositoryId_sourceBaseUrl: {
        provider: "gitlab",
        externalRepositoryId: input.projectId,
        sourceBaseUrl: input.sourceBaseUrl,
      },
    },
    select: {
      workspaceId: true,
      fullName: true,
      selected: true,
      gitlabInstallationId: true,
      gitlabInstallation: {
        select: {
          workspaceId: true,
          status: true,
          namespacePath: true,
          sourceBaseUrl: true,
        },
      },
    },
  });
  if (
    !repo ||
    !repo.selected ||
    repo.workspaceId !== input.workspaceId ||
    repo.fullName !== input.fullName ||
    !repo.gitlabInstallationId ||
    (installationId !== undefined &&
      repo.gitlabInstallationId !== installationId) ||
    repo.gitlabInstallation?.status !== "active" ||
    repo.gitlabInstallation.workspaceId !== input.workspaceId ||
    repo.gitlabInstallation.namespacePath !== input.fullName ||
    repo.gitlabInstallation.sourceBaseUrl !== input.sourceBaseUrl
  ) {
    throw new Error("gitlab_project_setup_repair_required");
  }
  return repo.gitlabInstallationId;
}
