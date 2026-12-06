"use client";

import { useEffect, useRef } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Button } from "@reviewrouter/ui";
import { ChooseForReviewsLink } from "../../features/lifecycle/ui";
import type {
  PersonalAccountsApi,
  PersonalSource,
} from "../../application/personal-accounts";
import {
  errorText,
  isTerminalReceipt,
  receiptText,
} from "../../application/personal-account-receipt";
import { keys, type PairContext } from "../state/personal-account-state";

export function OperationStatus({
  scope,
  nonce,
  api,
  sources,
  pair,
  dismiss,
  refresh,
  markResolved,
}: {
  scope: string;
  nonce: string;
  api: PersonalAccountsApi;
  sources: readonly PersonalSource[];
  pair: PairContext | undefined;
  dismiss(): void;
  refresh(nonce: string): Promise<void>;
  markResolved(nonce: string, resolved: boolean): void;
}) {
  const operation = useQuery({
    queryKey: keys.operation(scope, nonce),
    queryFn: () => api.readOperation(nonce),
    staleTime: 3000,
    retry: false,
  });
  const result = operation.data;
  const useIntentPair =
    pair?.kind === "attach" &&
    result?.status !== "denied" &&
    (result?.status !== "ok" || !result.value.operation.bindingId);
  const source = sources.find(
    (row) =>
      result?.status !== "denied" &&
      row.sourceId ===
        (result?.status === "ok"
          ? (result.value.operation.sourceId ?? pair?.sourceId)
          : pair?.sourceId),
  );
  const pendingOrganizations = useInfiniteQuery({
    queryKey: keys.organizations(scope, source ? [source.sourceId] : []),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listEligibleOrganizations({
        sourceIds: [source!.sourceId],
        ...(pageParam ? { afterWorkspaceId: pageParam } : {}),
        limit: 25,
      }),
    getNextPageParam: (page) =>
      page.status === "ok" ? page.value.nextCursor : null,
    enabled: Boolean(source && pair && useIntentPair),
    staleTime: 15000,
    retry: false,
  });
  const pendingOrganization =
    !useIntentPair ||
    pendingOrganizations.isError ||
    pendingOrganizations.isFetching ||
    pendingOrganizations.data?.pages.some((page) => page.status !== "ok")
      ? undefined
      : pendingOrganizations.data?.pages
          .flatMap((page) =>
            page.status === "ok" ? page.value.organizations : [],
          )
          .find((row) => row.workspaceId === pair?.workspaceId);
  // Reuse authorized grant pages; do not persist display names or guess an
  // organization from an opaque binding. Off-page or hidden names stay hidden.
  const grants = useInfiniteQuery({
    queryKey: keys.grants(scope, source?.sourceId ?? ""),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listOwnGrants({
        sourceId: source!.sourceId,
        ...(pageParam ? { afterBindingId: pageParam } : {}),
        limit: 25,
      }),
    getNextPageParam: (page) =>
      page.status === "ok" ? page.value.nextCursor : null,
    enabled: Boolean(
      source &&
      ((result?.status === "ok" && result.value.operation.bindingId) ||
        pair?.kind === "revoke"),
    ),
    staleTime: 15000,
    retry: false,
  });
  const grantsUnavailable =
    grants.isError ||
    grants.isFetching ||
    grants.data?.pages.some((page) => page.status !== "ok");
  const grant = grantsUnavailable
    ? undefined
    : grants.data?.pages
        .flatMap((page) => (page.status === "ok" ? page.value.grants : []))
        .find(
          (row) =>
            row.sourceId === source?.sourceId &&
            row.bindingId ===
              (result?.status === "ok"
                ? result.value.operation.bindingId
                : pair?.kind === "revoke"
                  ? pair.bindingId
                  : undefined),
        );
  const resolved = result?.status === "ok" && isTerminalReceipt(result.value);
  const terminalTransitionRefreshed = useRef(false);
  useEffect(() => {
    // A denied/unavailable read is not evidence about the original mutation.
    // Once a terminal receipt was observed, later failed reads cannot undo it.
    if (!resolved) return;
    markResolved(nonce, true);
    // Focus and manual status reads may return the same immutable terminal
    // receipt. Notify related caches only once during this nonce's lifecycle.
    if (!terminalTransitionRefreshed.current) {
      terminalTransitionRefreshed.current = true;
      void refresh(nonce);
    }
  }, [nonce, resolved, markResolved, refresh]);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-2">
      <p role="status" className="text-sm text-slate-300">
        {source ? (
          <span className="block font-medium">
            {source.label} ·{" "}
            {grant?.organizationLabel ??
              pendingOrganization?.label ??
              "Workspace unavailable"}
          </span>
        ) : null}
        Request {nonce.slice(0, 8)}:{" "}
        {result?.status === "ok"
          ? receiptText(result.value)
          : result
            ? errorText(result.status)
            : "Checking status..."}
      </p>
      <div className="flex flex-wrap gap-2">
        {result?.status === "ok" &&
        result.value.operation.available &&
        grant?.organizationLabel ? (
          <ChooseForReviewsLink workspaceId={grant.targetWorkspaceId} />
        ) : null}
        <Button
          variant="outline"
          size="sm"
          disabled={
            operation.isFetching ||
            grants.isFetching ||
            pendingOrganizations.isFetching
          }
          onClick={() => {
            void operation.refetch();
            if (
              source &&
              ((result?.status === "ok" && result.value.operation.bindingId) ||
                pair?.kind === "revoke")
            )
              void grants.refetch();
            else if (source && pair && result?.status !== "denied")
              void pendingOrganizations.refetch();
          }}
        >
          Check status
        </Button>
        {resolved ? (
          <Button variant="ghost" size="sm" onClick={dismiss}>
            Hide result
          </Button>
        ) : null}
      </div>
    </div>
  );
}
