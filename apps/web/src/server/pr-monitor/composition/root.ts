import type { PullRequestPage, ReaderResult } from "@pr-monitor/core";
import type { PrMonitorHost } from "../adapters/host";
import {
  authorizePrMonitorRepository,
  authorizePrMonitorWorkspace,
  publicPrMonitorScope,
  revalidatePrMonitorScope,
  samePrMonitorActor,
  type PrMonitorScope,
} from "../adapters/access";
import { PrMonitorAccessError, requireMonitorId } from "../adapters/errors";
import { createInstallationTransport } from "../adapters/installation-transport";
import { createPrMonitorReader } from "./pr-monitor-reader.root.ts";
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
  expectedActor?: PrMonitorScope["actor"],
) {
  const scope = await authorizePrMonitorRepository(
    host,
    workspaceId,
    repositoryId,
    signal,
  );
  if (expectedActor && !samePrMonitorActor(expectedActor, scope.actor))
    throw new PrMonitorAccessError(403);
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
  await revalidatePrMonitorScope(host, scope, signal);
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
    signal,
  );
  const reader = await createPrMonitorReader(
    await createInstallationTransport(host, scope),
  );
  let result = await reader.get({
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
  // A pull-specific 404 is indistinguishable from repository loss at GitHub.
  // Only preserve the repository scope after a fresh authorized list probe.
  if (!result.ok && result.error.kind === "not_found") {
    const probe = await reader.list({
      repository: {
        provider: "github",
        owner: scope.repository.owner,
        repo: scope.repository.name,
      },
      ...(signal ? { signal } : {}),
    });
    if (!probe.ok) {
      if (["not_found", "unauthorized", "forbidden"].includes(probe.error.kind))
        throw new PrMonitorAccessError(403);
      result = { ok: false, error: probe.error };
    }
  }
  await revalidatePrMonitorScope(host, scope, signal);
  return { scope: publicPrMonitorScope(scope), result };
}

async function bootstrapRepositories(
  prisma: ReturnType<PrMonitorHost["getPrisma"]>,
  workspaceId: string,
  requestedRepositoryId?: string,
) {
  const where = {
    workspaceId,
    provider: "github",
    selected: true,
    archived: false,
    installation: { workspaceId, status: "active" },
    githubRepositoryId: { not: null },
  } as const;
  const select = { id: true, owner: true, name: true, fullName: true } as const;
  const repositories = await prisma.repositoryConnection.findMany({
    where,
    orderBy: { fullName: "asc" },
    take: 100,
    select,
  });
  if (
    requestedRepositoryId &&
    !repositories.some((item) => item.id === requestedRepositoryId)
  ) {
    const requested = await prisma.repositoryConnection.findFirst({
      where: { ...where, id: requestedRepositoryId },
      select,
    });
    if (requested === null) throw new PrMonitorAccessError(403);
    repositories.push(requested);
  }
  return repositories;
}

export async function loadPrMonitorBootstrap(
  host: PrMonitorHost,
  workspaceId: string,
  requestedRepositoryId?: string,
): Promise<PrMonitorBootstrap> {
  if (requestedRepositoryId) requireMonitorId(requestedRepositoryId);
  const authorized = await authorizePrMonitorWorkspace(host, workspaceId);
  const candidates = await bootstrapRepositories(
    authorized.prisma,
    workspaceId,
    requestedRepositoryId,
  );
  const initialRepositoryId =
    requestedRepositoryId || candidates[0]?.id || null;
  const initial =
    initialRepositoryId === null
      ? null
      : await loadPrMonitorList(
          host,
          workspaceId,
          initialRepositoryId,
          1,
          undefined,
          authorized.actor,
        );
  // Refresh every returned row after the provider await, including an explicit
  // selection beyond the bounded chooser, before checking the final actor.
  const repositories = await bootstrapRepositories(
    authorized.prisma,
    workspaceId,
    initialRepositoryId ?? undefined,
  );
  const current = await authorizePrMonitorWorkspace(host, workspaceId);
  if (
    !samePrMonitorActor(authorized.actor, current.actor) ||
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
