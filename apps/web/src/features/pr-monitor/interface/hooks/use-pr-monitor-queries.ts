"use client";

import { useCallback, useMemo, useRef, useState } from "react";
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
} from "../../adapters/outbound-http/pr-monitor-api";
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

/** Host-owned private-cache lifetime; the monitor consumes only these operations. */
export interface PrMonitorQueryAccess {
  readonly denied: boolean;
  readonly seedTrusted: boolean;
  isActive(): boolean;
  rejectAccess(): boolean;
  request<T>(operation: () => Promise<T>): Promise<T>;
}

export function usePrMonitorQueries(options: {
  scope: PrMonitorScope;
  seedId: string;
  selectedNumber: number | null;
  initialPage: ReaderResult<PullRequestPage> | null;
  access: PrMonitorQueryAccess;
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
      return retainPartialSnapshot(
        client.getQueryData<PullRequestSnapshot>(
          prMonitorSnapshotKey(scope, seedId, selectedNumber),
        ),
        value,
      );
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
  const reconciling = useRef(0);
  const [isReconciling, setIsReconciling] = useState(false);
  const refresh = useCallback(() => {
    if (!access.isActive() || blockedError() || reconciling.current > 0) return;
    // Burst events share the in-flight read; a reconnect must not repeatedly
    // cancel a slower provider request. Periodic reconciliation catches later changes.
    return client.invalidateQueries(
      { queryKey: repositoryKey },
      { cancelRefetch: false },
    );
  }, [client, repositoryKey, access.isActive, blockedError]);
  const reconcile = useCallback(async () => {
    if (!access.isActive() || blockedError()) return false;
    reconciling.current++;
    setIsReconciling(true);
    try {
      // Let reads already in flight finish without aborting the provider.
      // Then request a fresh observation for this invalidation.
      await client.refetchQueries(
        { queryKey: repositoryKey, type: "active", fetchStatus: "fetching" },
        { cancelRefetch: false },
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
    } finally {
      reconciling.current--;
      if (reconciling.current === 0) setIsReconciling(false);
    }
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
    listError: list.error ?? (!list.data ? initialError : null),
    isReconciling,
    live,
    reconciledRevision,
    refresh,
    loadMore: () => {
      if (
        access.isActive() &&
        !blockedError() &&
        reconciling.current === 0 &&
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

/** Keep only same-head observations within the exact authorized query key. */
function retainPartialSnapshot(
  previous: PullRequestSnapshot | undefined,
  current: PullRequestSnapshot,
): PullRequestSnapshot {
  if (
    !previous ||
    previous.pullRequest.number !== current.pullRequest.number ||
    previous.pullRequest.headSha !== current.pullRequest.headSha ||
    current.issues.some((issue) => issue.code === "head_changed")
  )
    return current;

  // Fresh observations win; incomplete coverage and issues are never upgraded.
  const retain = <T>(
    saved: readonly T[],
    fresh: readonly T[],
    key: (value: T) => string | number,
  ): readonly T[] => [
    ...new Map(
      [...saved, ...fresh].map((value) => [key(value), value]),
    ).values(),
  ];
  const runKey = (run: PullRequestSnapshot["runs"][number]) =>
    `${run.id}:${run.attempt}`;
  const previousRuns = new Map(previous.runs.map((run) => [runKey(run), run]));
  const runs =
    current.coverage.jobs === "complete"
      ? current.runs
      : current.runs.map((run) => ({
          ...run,
          jobs: retain(
            previousRuns.get(runKey(run))?.jobs ?? [],
            run.jobs,
            (job) => job.id,
          ),
        }));
  const observedRunIds = new Set(runs.map((run) => run.id));
  const savedRuns =
    current.coverage.workflows === "complete" ||
    current.issues.some(
      (issue) => issue.section === "workflows" && issue.code === "truncated",
    )
      ? previous.runs.filter((run) => observedRunIds.has(run.id))
      : previous.runs;
  return {
    ...current,
    checks:
      current.coverage.checks === "complete"
        ? current.checks
        : retain(previous.checks, current.checks, (check) =>
            check.source === "status"
              ? `status:${check.context}`
              : `check:${check.id}`,
          ),
    runs:
      current.issues.some(
        (issue) => issue.section === "workflows" && issue.code !== "truncated",
      ) ||
      (current.coverage.workflows !== "complete" &&
        !current.issues.some((issue) => issue.section === "workflows"))
        ? retain(savedRuns, runs, runKey)
        : runs,
    reviews:
      current.coverage.reviews === "complete"
        ? current.reviews
        : retain(previous.reviews, current.reviews, (review) => review.id),
  };
}
