import type { PrMonitorAccessHost } from "./host";
import { PrMonitorAccessError, requireMonitorId } from "./errors";

/** Fresh local identity and workspace authority on every read and stream tick. */
export async function authorizePrMonitorWorkspace(
  host: PrMonitorAccessHost,
  workspaceId: string,
) {
  requireMonitorId(workspaceId);
  const prisma = host.getPrisma();
  const actor = await host.getSignedInActor({ readOnly: true, prisma });
  if (actor === null) throw new PrMonitorAccessError(401);
  const workspace = await prisma.workspace.findFirst({
    where: {
      id: workspaceId,
      deletionState: "active",
      OR: [
        { personalOwnerUserId: actor.userId },
        {
          personalOwnerUserId: null,
          members: { some: { userId: actor.userId } },
        },
      ],
    },
    select: { id: true },
  });
  if (workspace === null) throw new PrMonitorAccessError(403);
  return { actor, prisma, workspaceId };
}

export async function authorizePrMonitorRepository(
  host: PrMonitorAccessHost,
  workspaceId: string,
  repositoryId: string,
) {
  requireMonitorId(repositoryId);
  const authorized = await authorizePrMonitorWorkspace(host, workspaceId);
  let repository;
  try {
    repository = await host.loadRepository({
      prisma: authorized.prisma,
      workspaceId,
      repositoryId,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "repository_not_found")
      throw new PrMonitorAccessError(403);
    throw error;
  }
  if (
    !repository.selected ||
    repository.archived ||
    repository.installation.status !== "active"
  )
    throw new PrMonitorAccessError(403);
  const installation = await authorized.prisma.gitHubInstallation.findFirst({
    where: {
      githubInstallationId: repository.installation.githubInstallationId,
      workspaceId,
      status: "active",
    },
    select: { id: true },
  });
  if (installation === null) throw new PrMonitorAccessError(403);
  return { ...authorized, repository };
}

export type PrMonitorScope = Awaited<
  ReturnType<typeof authorizePrMonitorRepository>
>;

export function samePrMonitorActor(
  original: PrMonitorScope["actor"],
  current: PrMonitorScope["actor"],
): boolean {
  return (
    current.userId === original.userId &&
    current.sourceProvider === original.sourceProvider &&
    current.externalUserId === original.externalUserId &&
    current.githubUserId === original.githubUserId &&
    current.authorityKey === original.authorityKey
  );
}

export async function revalidatePrMonitorScope(
  host: PrMonitorAccessHost,
  original: PrMonitorScope,
): Promise<void> {
  const current = await authorizePrMonitorRepository(
    host,
    original.workspaceId,
    original.repository.id,
  );
  if (
    !samePrMonitorActor(original.actor, current.actor) ||
    current.repository.githubRepositoryId !==
      original.repository.githubRepositoryId ||
    current.repository.installation.githubInstallationId !==
      original.repository.installation.githubInstallationId ||
    current.repository.owner !== original.repository.owner ||
    current.repository.name !== original.repository.name
  )
    throw new PrMonitorAccessError(403);
}

export function publicPrMonitorScope(scope: PrMonitorScope) {
  return {
    actorId: scope.actor.userId,
    workspaceId: scope.workspaceId,
    repositoryId: scope.repository.id,
  };
}
