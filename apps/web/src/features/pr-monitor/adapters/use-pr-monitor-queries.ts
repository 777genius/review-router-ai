"use client";

import { useCallback, useMemo, useRef } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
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
  type PrMonitorScope,
} from "./pr-monitor-api";
import { usePrMonitorEvents } from "./use-pr-monitor-events";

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
  const cooldown = useRef<unknown>(null);
  const blockedError = useCallback(() => {
    const candidates = [
      cooldown.current,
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
  }, [client, repositoryKey, initialError]);
  const read = useCallback(
    async <T>(operation: () => Promise<T>): Promise<T> => {
      const blocked = blockedError();
      if (blocked) throw blocked;
      try {
        return await access.request(operation);
      } catch (error) {
        if (prMonitorRetryDelay(error) > prMonitorRetryDelay(cooldown.current))
          cooldown.current = error;
        throw error;
      }
    },
    [blockedError, access.request],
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
        if (prMonitorRetryDelay(error) > prMonitorRetryDelay(cooldown.current))
          cooldown.current = error;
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
    void client.invalidateQueries(
      { queryKey: repositoryKey },
      { cancelRefetch: false },
    );
  }, [client, repositoryKey, access.isActive, blockedError]);
  const live = usePrMonitorEvents(
    scope,
    !access.denied,
    refresh,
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
