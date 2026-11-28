import type { PullRequestPage, ReaderResult } from "@pr-monitor/core";
import type { PrMonitorHost } from "../adapters/host";
import {
  authorizePrMonitorRepository,
  authorizePrMonitorWorkspace,
  publicPrMonitorScope,
  revalidatePrMonitorScope,
} from "../adapters/access";
import { PrMonitorAccessError } from "../adapters/errors";
import { createInstallationTransport } from "../adapters/installation-transport";
import { createPrMonitorReader } from "./pr-monitor-reader.root.js";
export { prMonitorErrorStatus } from "../adapters/errors";

export interface PrMonitorBootstrap {
  readonly actorId: string;
  readonly workspaceId: string;
  readonly repositories: readonly {
    readonly id: string;
    readonly owner: string;
    readonly name: string;
    readonly fullName: string;
  }[];
  readonly initialRepositoryId: string | null;
  readonly initialPage: ReaderResult<PullRequestPage> | null;
}

export async function loadPrMonitorList(
  host: PrMonitorHost,
  workspaceId: string,
  repositoryId: string,
  page = 1,
  signal?: AbortSignal,
) {
  const scope = await authorizePrMonitorRepository(
    host,
    workspaceId,
    repositoryId,
  );
  const reader = await createPrMonitorReader(
    await createInstallationTransport(host, scope),
  );
  const result = await reader.list({
    repository: {
      provider: "github",
      owner: scope.repository.owner,
      repo: scope.repository.name,
    },
    page,
    ...(signal ? { signal } : {}),
  });
  await revalidatePrMonitorScope(host, scope);
  return { scope: publicPrMonitorScope(scope), result };
}

export async function loadPrMonitorSnapshot(
  host: PrMonitorHost,
  workspaceId: string,
  repositoryId: string,
  number: number,
  signal?: AbortSignal,
) {
  const scope = await authorizePrMonitorRepository(
    host,
    workspaceId,
    repositoryId,
  );
  const reader = await createPrMonitorReader(
    await createInstallationTransport(host, scope),
  );
  const result = await reader.get({
    pullRequest: {
      repository: {
        provider: "github",
        owner: scope.repository.owner,
        repo: scope.repository.name,
      },
      number,
    },
    ...(signal ? { signal } : {}),
  });
  await revalidatePrMonitorScope(host, scope);
  return { scope: publicPrMonitorScope(scope), result };
}

export async function loadPrMonitorBootstrap(
  host: PrMonitorHost,
  workspaceId: string,
  requestedRepositoryId?: string,
): Promise<PrMonitorBootstrap> {
  const authorized = await authorizePrMonitorWorkspace(host, workspaceId);
  const repositories = await authorized.prisma.repositoryConnection.findMany({
    where: {
      workspaceId,
      provider: "github",
      selected: true,
      archived: false,
      installation: { workspaceId, status: "active" },
      githubRepositoryId: { not: null },
    },
    orderBy: { fullName: "asc" },
    take: 100,
    select: { id: true, owner: true, name: true, fullName: true },
  });
  const initialRepositoryId =
    requestedRepositoryId || repositories[0]?.id || null;
  if (
    initialRepositoryId !== null &&
    !repositories.some((item) => item.id === initialRepositoryId)
  )
    throw new PrMonitorAccessError(403);
  const initial =
    initialRepositoryId === null
      ? null
      : await loadPrMonitorList(host, workspaceId, initialRepositoryId);
  const current = await authorizePrMonitorWorkspace(host, workspaceId);
  if (
    current.actor.userId !== authorized.actor.userId ||
    (initial !== null && initial.scope.actorId !== authorized.actor.userId)
  )
    throw new PrMonitorAccessError(403);
  return {
    actorId: authorized.actor.userId,
    workspaceId,
    repositories,
    initialRepositoryId,
    initialPage: initial?.result ?? null,
  };
}
