"use client";

import { removeAccountLimitsForConnection } from "../../features/limits/public";

import { useAccountLifecycleActivities } from "../hooks/use-account-lifecycle-activities";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { readAccountResult } from "../../application/account-read-result";
import type { AccountView } from "../../application/account-views";

import { useCurrentGatewayModelAccountsCache } from "./gateway-model-account-options";
import {
  readOwnAccessSummaries,
  type OwnAccountGrant,
  type PersonalAccountsApi,
  type PersonalAccountsBootstrap,
  type PersonalAccountsResult,
  type PersonalAttachRequest,
  type PersonalMutationReceipt,
  type PersonalRevokeRequest,
  type PersonalSource,
} from "../../application/personal-accounts";
import {
  keys,
  refreshPersonalAccountViews,
  savedPairs,
  workspaceKey,
  type PairContext,
} from "../state/personal-account-state";
import { noncePattern } from "../state/account-gateway-operation-state";
import {
  errorText,
  isTerminalReceipt,
  receiptText,
} from "../../application/personal-account-receipt";

import {
  PersonalAccountAccessView,
  type PersonalWorkspaceList,
} from "./personal-account-access-view";

export type { PersonalWorkspaceList } from "./personal-account-access-view";

// Deliberately inert unless the server supplies both the accepted H gate and
// authenticated actions. This component never discovers or enables the feature.
export function PersonalAccountControls({
  bootstrap,
  api,
  queryClient,
  managementRows = [],
  managementActions,
  managementStatus,
  currentWorkspaceId,
  workspaceList,
}: {
  bootstrap?: PersonalAccountsBootstrap;
  api?: PersonalAccountsApi;
  queryClient?: QueryClient;
  currentWorkspaceId?: string | undefined;
  managementRows?: readonly AccountView[];
  managementActions?: (account: AccountView) => ReactNode;
  managementStatus?: (account: AccountView) => ReactNode;
  workspaceList?: PersonalWorkspaceList | undefined;
}) {
  const [client] = useState(() => queryClient ?? new QueryClient());
  if (!bootstrap?.enabled || !api) return null;
  return (
    <QueryClientProvider client={client}>
      <PersonalControls
        key={bootstrap.scope}
        bootstrap={bootstrap}
        api={api}
        currentWorkspaceId={currentWorkspaceId}
        managementRows={managementRows}
        managementActions={managementActions}
        managementStatus={managementStatus}
        workspaceList={workspaceList}
      />
    </QueryClientProvider>
  );
}

function PersonalControls({
  bootstrap,
  api,
  managementRows,
  managementActions,
  managementStatus,
  currentWorkspaceId,
  workspaceList,
}: {
  bootstrap: PersonalAccountsBootstrap;
  api: PersonalAccountsApi;
  currentWorkspaceId: string | undefined;
  managementRows: readonly AccountView[];
  managementActions: ((account: AccountView) => ReactNode) | undefined;
  managementStatus: ((account: AccountView) => ReactNode) | undefined;
  workspaceList: PersonalWorkspaceList | undefined;
}) {
  const client = useQueryClient();
  const lifecycleActivities = useAccountLifecycleActivities(client);
  const [selected, setSelected] = useState<
    readonly { sourceId: string; metadataRevision: number }[]
  >([]);
  const options = useCurrentGatewayModelAccountsCache();
  const [resolvedNonces, setResolvedNonces] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [nonces, setNonces] = useState<string[]>([]);
  const [storageReady, setStorageReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState("");
  const [sourceMessages, setSourceMessages] = useState<Record<string, string>>(
    {},
  );
  const [pairs, setPairs] = useState<
    Record<string, PairContext & { viewKey: string }>
  >({});
  const currentWorkspace = workspaceKey();

  const storageKey = `rr-personal-account-operations:${bootstrap.scope}`;
  const mutation = useMutation({
    mutationKey: ["personal-accounts", bootstrap.scope, "mutation"] as const,
    mutationFn: (
      request:
        | { kind: "attach"; intent: PersonalAttachRequest }
        | { kind: "revoke"; intent: PersonalRevokeRequest },
    ) =>
      request.kind === "attach"
        ? api.attach(request.intent)
        : api.revoke(request.intent),
    retry: false,
    gcTime: 0,
  });
  const sources = useInfiniteQuery({
    queryKey: keys.sources(bootstrap.scope),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      readAccountResult(
        api.listSources({
          ...(pageParam ? { afterSourceId: pageParam } : {}),
          limit: 25,
        }),
      ),
    initialData: { pages: [bootstrap.page], pageParams: [null] },
    getNextPageParam: (page) =>
      page.status === "ok" ? page.value.nextCursor : null,
    staleTime: 15000,
    retry: false,
  });
  const sourceDenied = sources.data.pages.some(
    (page) => page.status !== "ok" && page.status !== "unavailable",
  );
  const sourceRows = sourceDenied
    ? []
    : sources.data.pages.flatMap((page) =>
        page.status === "ok" ? page.value.sources : [],
      );
  const sourceFailure = sources.data.pages.find((page) => page.status !== "ok");
  const sourceIds = [
    ...new Set(sourceRows.map((source) => source.sourceId)),
  ].sort();
  const accessSummaries = useQuery({
    queryKey: keys.accessSummaries(bootstrap.scope, sourceIds),
    queryFn: () => readOwnAccessSummaries(api, sourceIds),
    enabled: sourceIds.length > 0,
    staleTime: 15000,
    retry: false,
  });
  const summaryBySource = new Map(
    accessSummaries.data?.status === "ok"
      ? accessSummaries.data.value.summaries.map((summary) => [
          summary.sourceId,
          summary,
        ])
      : [],
  );
  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(
        sessionStorage.getItem(storageKey) ?? "[]",
      );
      if (
        !Array.isArray(saved) ||
        saved.length > 100 ||
        !saved.every(
          (nonce) => typeof nonce === "string" && noncePattern.test(nonce),
        )
      )
        throw new Error();
      const nonces = [...new Set(saved)] as string[];
      let restored: Record<string, PairContext> = {};
      try {
        restored = savedPairs(`${storageKey}:pairs`, nonces);
      } catch {
        /* Missing identity remains conservatively blocked. */
      }
      setPairs(
        Object.fromEntries(
          Object.entries(restored).map(([nonce, pair]) => [
            nonce,
            { ...pair, viewKey: workspaceKey() },
          ]),
        ),
      );
      setNonces(nonces);
      setStorageReady(true);
    } catch {
      setMessage(
        "Enable session storage to preserve operation status before sharing or revoking an account.",
      );
    }
  }, [storageKey]);
  function reserveNonce(pair: PairContext) {
    const nonce = crypto.randomUUID();
    const saved: unknown = JSON.parse(
      sessionStorage.getItem(storageKey) ?? "[]",
    );
    if (
      !Array.isArray(saved) ||
      saved.length >= 100 ||
      !saved.every(
        (value) => typeof value === "string" && noncePattern.test(value),
      )
    )
      throw new Error();
    const next = [...new Set([...saved, nonce])];
    // Opaque identity is persisted before nonce publication and request entry.
    // An uncertain request stays the same source/workspace pair after remount.
    const identities = savedPairs(`${storageKey}:pairs`, saved);
    sessionStorage.setItem(
      `${storageKey}:pairs`,
      JSON.stringify({ ...identities, [nonce]: pair }),
    );
    sessionStorage.setItem(storageKey, JSON.stringify(next));
    setNonces(next);
    return nonce;
  }
  const refresh = useCallback(async () => {
    await refreshPersonalAccountViews(client, bootstrap.scope);
    await options?.refresh();
  }, [client, bootstrap.scope, options]);
  const markResolved = useCallback((nonce: string, resolved: boolean) => {
    setResolvedNonces((prior) => {
      if (prior.has(nonce) === resolved) return prior;
      const next = new Set(prior);
      if (resolved) next.add(nonce);
      else next.delete(nonce);
      return next;
    });
  }, []);
  const readRefresh = useRef<{
    refresh: typeof refresh;
    dirty: boolean;
    promise: Promise<void>;
  } | null>(null);
  const busyReadRefresh = useRef<typeof refresh | null>(null);
  const mutationOwnedReceipts = useRef(new Set<string>());
  const queueReadRefresh = useCallback((refreshViews: () => Promise<void>) => {
    if (readRefresh.current?.refresh === refreshViews) {
      readRefresh.current.dirty = true;
      return readRefresh.current.promise;
    }
    const active = {
      refresh: refreshViews,
      dirty: false,
      promise: Promise.resolve(),
    };
    readRefresh.current = active;
    // Batch simultaneous receipts, then serialize a trailing refresh if a new
    // terminal receipt arrives after reads started. Never cancel one receipt's
    // refresh for another, or lose availability confirmed during those reads.
    active.promise = Promise.resolve().then(async () => {
      try {
        do {
          active.dirty = false;
          await refreshViews();
        } while (active.dirty);
      } finally {
        if (readRefresh.current === active) readRefresh.current = null;
      }
    });
    return active.promise;
  }, []);
  const refreshFromRead = useCallback(
    (nonce: string) => {
      if (mutationOwnedReceipts.current.has(nonce)) return Promise.resolve();
      if (busyRef.current) {
        busyReadRefresh.current = refresh;
        return Promise.resolve();
      }
      return queueReadRefresh(refresh);
    },
    [refresh, queueReadRefresh],
  );
  async function finishMutation() {
    let next: typeof refresh | null = refresh;
    try {
      while (next) {
        // Earlier receipts are covered by these reads. A terminal receipt
        // arriving during them must keep the latch and request a fresh tail.
        if (busyReadRefresh.current === next) busyReadRefresh.current = null;
        await queueReadRefresh(next);
        next = busyReadRefresh.current;
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function run(
    call: (nonce: string) => ReturnType<PersonalAccountsApi["attach"]>,
    pair: PairContext,
  ) {
    let nonce: string;
    try {
      nonce = reserveNonce(pair);
    } catch {
      setMessage(
        "Could not preserve operation status. Nothing was submitted. Hide completed results if the list is full.",
      );
      return;
    }
    // Keep only opaque intent references in this mounted view, never labels in
    // session storage. Names are resolved through current authorized queries.
    setPairs((prior) => ({
      ...prior,
      [nonce]: { ...pair, viewKey: currentWorkspace },
    }));
    let result: PersonalAccountsResult<PersonalMutationReceipt>;
    try {
      result = await call(nonce);
    } catch {
      result = { status: "unavailable" };
    }
    // A status read can start as soon as its saved nonce mounts. Cancel that
    // exact read before publishing the newer mutation receipt, so a delayed
    // pre-mutation response cannot replace an applied result with stale pending.
    await client.cancelQueries({
      queryKey: keys.operation(bootstrap.scope, nonce),
      exact: true,
    });
    // This receipt is already known before mutation-owned availability reads.
    // Its status observer must not mistake cache publication for a later read
    // transition and schedule a duplicate tail refresh.
    if (result.status === "ok" && isTerminalReceipt(result.value))
      mutationOwnedReceipts.current.add(nonce);
    client.setQueryData(keys.operation(bootstrap.scope, nonce), result);
    if (result.status === "conflict" || result.status === "invalid") {
      try {
        const saved: unknown = JSON.parse(
          sessionStorage.getItem(storageKey) ?? "[]",
        );
        if (!Array.isArray(saved)) throw new Error();
        const next = saved.filter((value) => value !== nonce);
        sessionStorage.setItem(storageKey, JSON.stringify(next));
        setNonces(next);
      } catch {
        /* Keep the original identity if its removal could not be saved. */
      }
    }
    const text =
      result.status === "ok"
        ? receiptText(result.value)
        : errorText(result.status);
    setMessage(text);
    setSourceMessages((prior) => ({ ...prior, [pair.sourceId]: text }));
  }
  async function share(
    targets: readonly {
      workspaceId: string;
      predecessors?: readonly {
        sourceId: string;
        bindingId: string;
        revision: number;
      }[];
    }[],
    choices = selected,
  ) {
    if (busyRef.current) return;
    if (choices.some((source) => lifecycleActivities.has(source.sourceId))) {
      setMessage(
        "Confirming connection change. The new access has not been sent yet.",
      );
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      // A finite set of independent operations, each with its own saved nonce.
      // Uncertain responses are read back, never resubmitted automatically.
      for (const source of choices)
        for (const target of targets) {
          if (
            client.getQueryData<{ pending: boolean }>([
              "account-lifecycle-activity",
              bootstrap.scope,
              source.sourceId,
            ])?.pending
          ) {
            setMessage(
              "Confirming connection change. The new access has not been sent yet.",
            );
            continue;
          }
          const predecessor = target.predecessors?.find(
            (row) => row.sourceId === source.sourceId,
          );
          await run(
            (nonce) =>
              mutation.mutateAsync({
                kind: "attach",
                intent: {
                  nonce,
                  sourceId: source.sourceId,
                  targetWorkspaceId: target.workspaceId,
                  expectedSourceMetadataRevision: source.metadataRevision,
                  predecessorBindingId: predecessor?.bindingId ?? null,
                  expectedPredecessorRevision: predecessor?.revision ?? null,
                },
              }),
            {
              kind: "attach",
              sourceId: source.sourceId,
              workspaceId: target.workspaceId,
            },
          );
        }
    } finally {
      await finishMutation();
    }
  }
  async function revoke(source: PersonalSource, grant: OwnAccountGrant) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await removeAccountLimitsForConnection(client, source.sourceId);
      await run(
        (nonce) =>
          mutation.mutateAsync({
            kind: "revoke",
            intent: {
              nonce,
              sourceId: source.sourceId,
              targetWorkspaceId: grant.targetWorkspaceId,
              expectedSourceMetadataRevision: source.metadataRevision,
              bindingId: grant.bindingId,
              expectedBindingRevision: grant.revision,
            },
          }),
        {
          kind: "revoke",
          sourceId: source.sourceId,
          workspaceId: grant.targetWorkspaceId,
          bindingId: grant.bindingId,
        },
      );
    } finally {
      await finishMutation();
    }
  }
  function dismiss(nonce: string) {
    try {
      const next = nonces.filter((value) => value !== nonce);
      sessionStorage.setItem(storageKey, JSON.stringify(next));
      setNonces(next);
    } catch {
      setMessage("Could not hide this result.");
    }
  }
  return (
    <PersonalAccountAccessView
      bootstrap={bootstrap}
      api={api}
      client={client}
      currentWorkspaceId={currentWorkspaceId}
      currentWorkspace={currentWorkspace}
      workspaceList={workspaceList}
      managementRows={managementRows}
      managementActions={managementActions}
      managementStatus={managementStatus}
      lifecycleActivities={lifecycleActivities}
      selected={selected}
      setSelected={setSelected}
      resolvedNonces={resolvedNonces}
      nonces={nonces}
      storageReady={storageReady}
      busy={busy}
      message={message}
      sourceMessages={sourceMessages}
      pairs={pairs}
      sources={sources}
      sourceRows={sourceRows}
      sourceFailure={sourceFailure}
      summaryBySource={summaryBySource}
      share={share}
      revoke={revoke}
      refresh={refresh}
      refreshFromRead={refreshFromRead}
      markResolved={markResolved}
      dismiss={dismiss}
    />
  );
}
