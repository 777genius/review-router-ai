"use client";

import { useCallback, useMemo } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  PullRequestPage,
  PullRequestSnapshot,
  ReaderResult,
} from "@pr-monitor/core";
import type { usePrivateQueryScope } from "../../../private-query-scope";
import {
  fetchPrMonitorList,
  fetchPrMonitorSnapshot,
  prMonitorListKey,
  prMonitorPollDelay,
  prMonitorRepositoryKey,
  prMonitorRetryDelay,
  prMonitorSnapshotKey,
  PrMonitorRequestError,
  safePrMonitorError,
  type PrMonitorScope,
} from "./pr-monitor-api";
import { usePrMonitorEvents } from "./use-pr-monitor-events";

// Only sanitized retry metadata survives a private seed remount. Each client
// and actor/repository scope has independent provider deadlines.
const cooldowns = new WeakMap<
  QueryClient,
  Map<string, PrMonitorRequestError>
>();

function activeCooldown(client: QueryClient, key: string) {
  const entries = cooldowns.get(client);
  if (!entries) return null;
  for (const [id, error] of entries)
    if (prMonitorRetryDelay(error) === 0) entries.delete(id);
  return entries.get(key) ?? null;
}

function rememberCooldown(client: QueryClient, key: string, error: unknown) {
  if (!(error instanceof PrMonitorRequestError) || !error.readerError) return;
  if (
    prMonitorRetryDelay(error) <=
    prMonitorRetryDelay(activeCooldown(client, key))
  )
    return;
  let entries = cooldowns.get(client);
  if (!entries) {
    entries = new Map();
    cooldowns.set(client, entries);
  }
  entries.set(key, new PrMonitorRequestError(502, safePrMonitorError(error)));
}

export function usePrMonitorQueries(options: {
  scope: PrMonitorScope;
  seedId: string;
  selectedNumber: number | null;
  initialPage: ReaderResult<PullRequestPage> | null;
  access: ReturnType<typeof usePrivateQueryScope>;
}) {
  const client = useQueryClient();
  const { actorId, workspaceId, repositoryId } = options.scope;
  const { seedId, selectedNumber, access, initialPage } = options;
  const scope = useMemo(
    () => ({ actorId, workspaceId, repositoryId }),
    [actorId, workspaceId, repositoryId],
  );
  const repositoryKey = useMemo(
    () => prMonitorRepositoryKey(scope, seedId),
    [scope, seedId],
  );
  const initialError = useMemo(
    () =>
      initialPage && !initialPage.ok
        ? new PrMonitorRequestError(502, initialPage.error)
        : null,
    [initialPage],
  );
  const cooldownKey = JSON.stringify([actorId, workspaceId, repositoryId]);
  const blockedError = useCallback(() => {
    const candidates = [
      activeCooldown(client, cooldownKey),
      initialError,
      ...client
        .getQueryCache()
        .findAll({ queryKey: repositoryKey })
        .map((entry) => entry.state.error),
      ...client
        .getQueriesData<PullRequestSnapshot>({
          queryKey: [...repositoryKey, "snapshot"],
        })
        .flatMap(([, value]) => partialRateLimitErrors(value)),
    ];
    let blocked: unknown = null;
    for (const error of candidates)
      if (prMonitorRetryDelay(error) > prMonitorRetryDelay(blocked))
        blocked = error;
    return blocked;
  }, [client, repositoryKey, initialError, cooldownKey]);
  const read = useCallback(
    async <T>(operation: () => Promise<T>): Promise<T> => {
      const blocked = blockedError();
      if (blocked) throw blocked;
      try {
        return await access.request(operation);
      } catch (error) {
        rememberCooldown(client, cooldownKey, error);
        throw error;
      }
    },
    [blockedError, access.request, client, cooldownKey],
  );
  const list = useInfiniteQuery({
    queryKey: prMonitorListKey(scope, seedId),
    queryFn: ({ pageParam, signal }) =>
      read(() => fetchPrMonitorList(scope, pageParam, signal)),
    initialPageParam: 1,
    getNextPageParam: (page) => page.nextPage ?? undefined,
    ...(access.seedTrusted && initialPage?.ok
      ? {
          initialData: { pages: [initialPage.value], pageParams: [1] },
          initialDataUpdatedAt: Date.parse(initialPage.value.fetchedAt),
        }
      : {}),
    enabled: !access.denied,
    staleTime: 30_000,
    // The parent private scope removes this seed on unmount or access loss.
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: () => !blockedError(),
    refetchInterval: (query) =>
      prMonitorPollDelay(blockedError() ?? query.state.error ?? initialError),
    refetchIntervalInBackground: false,
  });
  const snapshot = useQuery({
    queryKey: prMonitorSnapshotKey(scope, seedId, selectedNumber),
    queryFn: async ({ signal }) => {
      if (selectedNumber === null) throw new PrMonitorRequestError(400);
      const value = await read(() =>
        fetchPrMonitorSnapshot(scope, selectedNumber, signal),
      );
      for (const error of partialRateLimitErrors(value)) {
        rememberCooldown(client, cooldownKey, error);
      }
      return value;
    },
    enabled: !access.denied && selectedNumber !== null,
    staleTime: 30_000,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: () => !blockedError(),
    refetchInterval: (query) =>
      prMonitorPollDelay(blockedError() ?? query.state.error),
    refetchIntervalInBackground: false,
  });
  const refresh = useCallback(() => {
    if (!access.isActive() || blockedError()) return;
    // Burst events share the in-flight read; a reconnect must not repeatedly
    // cancel a slower provider request. Periodic reconciliation catches later changes.
    return client.invalidateQueries(
      { queryKey: repositoryKey },
      { cancelRefetch: false },
    );
  }, [client, repositoryKey, access.isActive, blockedError]);
  const reconcile = useCallback(async () => {
    if (!access.isActive() || blockedError()) return false;
    // Let reads already in flight finish without aborting the provider.
    // Then request a fresh observation for this invalidation.
    await client.refetchQueries(
      { queryKey: repositoryKey, type: "active", fetchStatus: "fetching" },
      { cancelRefetch: false, throwOnError: true },
    );
    if (!access.isActive() || blockedError()) return false;
    await client.invalidateQueries(
      { queryKey: repositoryKey },
      { cancelRefetch: false, throwOnError: true },
    );
    const active = client
      .getQueryCache()
      .findAll({ queryKey: repositoryKey, type: "active" });
    return (
      access.isActive() &&
      !blockedError() &&
      active.length > 0 &&
      active.every(
        (query) =>
          query.state.status === "success" &&
          query.state.fetchStatus === "idle",
      )
    );
  }, [client, repositoryKey, access.isActive, blockedError]);
  const { state: live, reconciledRevision } = usePrMonitorEvents(
    scope,
    !access.denied,
    reconcile,
    access.rejectAccess,
  );
  const error =
    blockedError() ??
    list.error ??
    snapshot.error ??
    (!list.data ? initialError : null);
  return {
    list,
    snapshot,
    error,
    live,
    reconciledRevision,
    refresh,
    loadMore: () => {
      if (
        access.isActive() &&
        !blockedError() &&
        !list.isFetching &&
        list.hasNextPage
      )
        void list.fetchNextPage();
    },
  };
}

function partialRateLimitErrors(snapshot: PullRequestSnapshot | undefined) {
  return (snapshot?.issues ?? [])
    .filter((issue) => issue.code === "rate_limited")
    .map(
      (issue) =>
        new PrMonitorRequestError(502, {
          kind: "rate_limited",
          message: "",
          retryAt: issue.retryAt,
        }),
    );
}
