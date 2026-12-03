"use client";

import { refreshAccountLimits } from "../../adapters/outbound-http/account-limits-refresh-api";
import { accountLifecycleApi } from "../../adapters/outbound-http/account-lifecycle-api";
import {
  AccountLimitsLine,
  AccountLimitsReadContext,
} from "../../features/limits/ui";
import {
  accountLimitsScope,
  removeAccountLimitsForConnection,
} from "../../features/limits/public";

import {
  AccountLifecycleControls,
  OwnConnectionIdsContext,
  ownConnectionWorkspaceUse,
  overviewOwnRows,
  useCachedAccountsOverview,
  WorkspaceUseLine,
  ChooseForReviewsLink,
} from "../../features/lifecycle/ui";
import { useAccountLifecycleActivities } from "../hooks/use-account-lifecycle-activities";

import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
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
import { Button, Checkbox } from "@reviewrouter/ui";
import { AccountIdentity } from "./account-identity";
import { readAccountResult } from "../../application/account-read-result";
import { accountsGridColumns } from "../../application/accounts-grid";
import {
  accountsCopy,
  connectionRowStatus,
} from "../../application/accounts-copy";
import type {
  AccountsPage,
  AccountsResult,
  AccountView,
} from "../../application/account-views";
import { AccountStatusLine } from "./account-status-icon";

import { AccountOwner } from "./account-owner";
import { AccountUsageLine } from "../../../account-metadata/ui";
import { useCurrentGatewayModelAccountsCache } from "./gateway-model-account-options";
import { rereadQueries } from "../../../dashboard-mutations/public";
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
import { AccountActionsMenu } from "../../features/lifecycle/ui";
import {
  keys,
  noncePattern,
  savedPairs,
  workspaceKey,
  type PairContext,
} from "../state/personal-account-state";
import {
  errorText,
  isTerminalReceipt,
  receiptText,
} from "../../application/personal-account-receipt";
import { AccessSummaryChips } from "./personal-account-access-chips";
import { ShareDialog } from "./personal-account-share-dialog";
import { WorkspaceAccess } from "./personal-account-workspace-access";
import { OperationStatus } from "./personal-account-operation-status";

export async function refreshPersonalAccountViews(
  client: QueryClient,
  scope: string,
) {
  await rereadQueries(
    client,
    (key) =>
      (key[0] === "personal-accounts" &&
        key[1] === scope &&
        ["sources", "grants", "organizations", "access-summaries"].includes(
          String(key[2]),
        )) ||
      (["accounts-overview", "account-options", "account-option"].includes(
        String(key[0]),
      ) &&
        typeof key[1] === "string" &&
        key[1].startsWith(`${scope}:workspace:`)) ||
      // Connection management pages of the owner and of the workspace in the
      // same list: a detach or attach changes the actions their rows offer.
      (key[0] === "gateway-accounts" && key[2] === "page"),
  );
}

/** The combined Connections list of a shared workspace. */
export type PersonalWorkspaceList = {
  /** Live owner/admin role in this workspace, read on the server. */
  readonly canAddHere: boolean;
  readonly viewer: {
    readonly login: string | null;
    readonly avatarUrl: string | null;
  };
  /** Cache scope of the workspace overview listed under the viewer's rows. */
  readonly overviewScope: string;
  /** Its first page from the server render, until the overview caches it. */
  readonly initialOverview?: AccountsResult<AccountsPage> | undefined;
  /** Every other connection this workspace can use. */
  readonly sharedRows: ReactNode;
};

// Deliberately inert unless the server supplies both the accepted H gate and
// authenticated actions. This component never discovers or enables the feature.
export function PersonalAccountControls({
  bootstrap,
  api,
  queryClient,
  managementRows = [],
  managementActions,
  currentWorkspaceId,
  workspaceList,
}: {
  bootstrap?: PersonalAccountsBootstrap;
  api?: PersonalAccountsApi;
  queryClient?: QueryClient;
  currentWorkspaceId?: string | undefined;
  managementRows?: readonly AccountView[];
  managementActions?: (account: AccountView) => ReactNode;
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
  currentWorkspaceId,
  workspaceList,
}: {
  bootstrap: PersonalAccountsBootstrap;
  api: PersonalAccountsApi;
  currentWorkspaceId: string | undefined;
  managementRows: readonly AccountView[];
  managementActions: ((account: AccountView) => ReactNode) | undefined;
  workspaceList: PersonalWorkspaceList | undefined;
}) {
  const client = useQueryClient();
  const listing = currentWorkspaceId ? workspaceList : undefined;
  const cachedOverview = useCachedAccountsOverview(
    client,
    listing?.overviewScope,
  );
  const overview = listing
    ? overviewOwnRows(
        cachedOverview ??
          (listing.initialOverview
            ? { pages: [listing.initialOverview], pageParams: [null] }
            : undefined),
      )
    : null;
  const limitsContext = useContext(AccountLimitsReadContext);
  const lifecycleActivities = useAccountLifecycleActivities(client);
  const [selected, setSelected] = useState<
    readonly { sourceId: string; metadataRevision: number }[]
  >([]);
  const options = useCurrentGatewayModelAccountsCache();
  const [bulk, setBulk] = useState(false);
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
  const selectionStale = selected.some(
    (selection) =>
      !sourceRows.some(
        (source) =>
          source.sourceId === selection.sourceId &&
          source.metadataRevision === selection.metadataRevision &&
          source.profileId !== null &&
          source.state === "active" &&
          !source.sourceOperationPending &&
          !lifecycleActivities.has(source.sourceId),
      ),
  );
  // Exact source identity only: a failed live management projection must not
  // hide an authorized source or its revocable organization grants.
  const sourcesById = new Map(
    sourceRows.map((source) => [source.sourceId, source]),
  );
  const managementById = new Map(
    managementRows.map((account) => [account.connectionId, account]),
  );
  const inventory = [
    ...new Set([...sourcesById.keys(), ...managementById.keys()]),
  ];
  const inventoryKey = inventory.join("\n");
  const listedIds = useMemo(
    () => new Set(inventoryKey ? inventoryKey.split("\n") : []),
    [inventoryKey],
  );
  const unresolved = nonces.some((nonce) => !resolvedNonces.has(nonce));
  const unidentifiedPending = nonces.some(
    (nonce) => !resolvedNonces.has(nonce) && !pairs[nonce],
  );
  const sharingDisabled =
    busy ||
    !storageReady ||
    unidentifiedPending ||
    sources.isFetching ||
    Boolean(sourceFailure) ||
    sources.isError;
  function pendingWorkspaces(sourceId: string): readonly string[] {
    return nonces.flatMap((nonce) =>
      !resolvedNonces.has(nonce) && pairs[nonce]?.sourceId === sourceId
        ? [pairs[nonce]!.workspaceId]
        : [],
    );
  }
  return (
    <section
      className="space-y-4"
      // Inside the combined list the outer Connections region names it.
      aria-label={listing ? undefined : "Personal account workspace access"}
    >
      <details onToggle={(event) => setBulk(event.currentTarget.open)}>
        <summary className="w-fit cursor-pointer text-sm text-slate-400">
          Share multiple connections
        </summary>
        {bulk ? (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <ShareDialog
              scope={bootstrap.scope}
              api={api}
              sourceIds={selected.map((source) => source.sourceId).sort()}
              disabled={
                sharingDisabled ||
                unresolved ||
                !selected.length ||
                selectionStale
              }
              share={share}
            />
            <span className="text-sm text-slate-400">
              {selected.length} selected
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setSelected([])}
            >
              Clear selection
            </Button>
          </div>
        ) : null}
      </details>
      {message ? (
        <p role="status" className="text-sm text-slate-300">
          {message}
        </p>
      ) : null}
      {unresolved && !busy ? (
        <p className="text-sm text-amber-200">
          Check the original request below before retrying unconfirmed workspace
          access.
        </p>
      ) : null}
      {selectionStale ? (
        <p role="alert" className="text-sm text-amber-200">
          A selected account changed or is unavailable. Clear the selection and
          choose again.
        </p>
      ) : null}
      {sourceFailure || sources.isError ? (
        <p role="status">{errorText(sourceFailure?.status ?? "unavailable")}</p>
      ) : null}
      <div>
        <div
          className={`hidden gap-3 border-b border-cyan-200/15 py-2 text-xs uppercase tracking-wider text-slate-400 lg:grid ${accountsGridColumns}`}
          aria-hidden="true"
        >
          <span>Account</span>
          <span>{listing ? "Owner" : "Available in"}</span>
          <span>Status</span>
          <span />
        </div>
        <div className="divide-y divide-cyan-200/10">
          {!inventory.length &&
          !sourceFailure &&
          !sources.isError &&
          !listing ? (
            <p className="py-4 text-sm text-slate-400">
              No personal accounts on the loaded pages.
            </p>
          ) : null}
          {inventory.map((id) => {
            const source = sourcesById.get(id);
            const account = managementById.get(id);
            const accessSummary = summaryBySource.get(id);
            const label = account?.label ?? source!.label;
            const canAdd =
              source?.state === "active" &&
              source.profileId !== null &&
              !source.sourceOperationPending &&
              !lifecycleActivities.has(id);
            const use = ownConnectionWorkspaceUse(
              id,
              overview,
              accessSummary?.organizations.some(
                (organization) =>
                  organization.workspaceId === currentWorkspaceId,
              ),
            );
            const usedRow = overview?.bySource.get(id);
            const addHere = Boolean(
              listing?.canAddHere && use === "not_added" && canAdd,
            );
            const status = connectionRowStatus({
              account,
              refreshFailed: sources.isError,
              localAction: lifecycleActivities.get(id),
              pendingChange: source?.sourceOperationPending,
            });
            return (
              <article
                key={id}
                aria-label={label}
                className={`grid min-w-0 items-center gap-3 py-4 ${accountsGridColumns}`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-3">
                    {bulk && source ? (
                      <Checkbox
                        aria-label={`Select ${label}`}
                        checked={selected.some(
                          (value) => value.sourceId === id,
                        )}
                        disabled={sharingDisabled || !canAdd}
                        onChange={(event) =>
                          setSelected((prior) =>
                            event.target.checked
                              ? [
                                  ...prior,
                                  {
                                    sourceId: id,
                                    metadataRevision: source.metadataRevision,
                                  },
                                ]
                              : prior.filter((row) => row.sourceId !== id),
                          )
                        }
                      />
                    ) : null}
                    <AccountIdentity
                      label={label}
                      {...(account
                        ? {
                            profileLabel: account.profileLabel,
                            provider: account.provider,
                            authKind: account.authKind,
                            nativeCredential: account.nativeCredential,
                            connection: account.connection,
                            metadata: lifecycleActivities.has(id)
                              ? {
                                  status: "unknown" as const,
                                  displayToken: "restricted",
                                }
                              : account.metadata,
                          }
                        : {})}
                    />
                  </div>
                  {usedRow ? <AccountUsageLine usage={usedRow.usage} /> : null}
                  <AccountLimitsLine
                    refresh={refreshAccountLimits}
                    scope={
                      limitsContext?.scope ??
                      accountLimitsScope(bootstrap.scope)
                    }
                    context={limitsContext?.context ?? bootstrap.scope}
                    connectionId={id}
                    client={client}
                    expectedDisplayToken={
                      limitsContext?.projections?.get(id)?.displayToken
                    }
                    expectedStatus={limitsContext?.projections?.get(id)?.status}
                    expectedFetchedAt={
                      limitsContext?.projections?.get(id)?.fetchedAt
                    }
                    blocked={
                      (limitsContext?.replacingBootstrap &&
                        !limitsContext.allowed?.has(id)) ||
                      limitsContext?.removed?.has(id) ||
                      limitsContext?.denied ||
                      lifecycleActivities.has(id) ||
                      source?.sourceOperationPending ||
                      account?.state === "tombstoned"
                    }
                  />
                  {source?.state === "disabled" ||
                  account?.state === "tombstoned" ? (
                    <p className="mt-2 text-xs text-slate-400">
                      Retired accounts cannot reconnect. Connect a new account
                      instead. Credential cleanup is not confirmed.
                    </p>
                  ) : null}
                  {!source ? (
                    <p className="mt-2 text-sm text-slate-400">
                      Workspace access unavailable on the loaded source pages.
                    </p>
                  ) : null}
                </div>
                {listing ? (
                  <AccountOwner
                    account={{
                      origin: "personal",
                      owner: {
                        kind: "personal",
                        isViewer: true,
                        handle: listing.viewer.login,
                        avatarUrl: listing.viewer.avatarUrl,
                      },
                    }}
                  />
                ) : (
                  <AccessSummaryChips
                    summary={accessSummary}
                    currentWorkspaceId={currentWorkspaceId}
                  />
                )}
                <div className="text-sm text-slate-300">
                  <AccountStatusLine {...status} />
                  {listing ? <WorkspaceUseLine use={use} /> : null}
                  {listing && use === "not_added" && !listing.canAddHere ? (
                    <span className="mt-1 block text-xs text-slate-400">
                      {accountsCopy.addHereAdminsOnly}
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {usedRow?.readiness === "ready" &&
                  usedRow.binding?.state === "active" &&
                  !usedRow.binding.fencePending &&
                  !lifecycleActivities.has(id) ? (
                    <ChooseForReviewsLink workspaceId={currentWorkspaceId} />
                  ) : null}
                  {source ? (
                    <WorkspaceAccess
                      scope={bootstrap.scope}
                      summary={accessSummary}
                      source={source}
                      api={api}
                      disabled={sharingDisabled}
                      pendingWorkspaces={pendingWorkspaces(source.sourceId)}
                      canAdd={Boolean(canAdd)}
                      share={(targets) =>
                        share(targets, [
                          {
                            sourceId: source.sourceId,
                            metadataRevision: source.metadataRevision,
                          },
                        ])
                      }
                      revoke={revoke}
                      currentWorkspace={currentWorkspaceId ?? currentWorkspace}
                      addToWorkspace={addHere}
                      message={sourceMessages[source.sourceId]}
                    />
                  ) : null}
                  {account ? (
                    <AccountActionsMenu label={label}>
                      {managementActions?.(account)}
                      {currentWorkspaceId ? (
                        <AccountLifecycleControls
                          account={account}
                          context={bootstrap.scope}
                          workspaceId={currentWorkspaceId}
                          client={client}
                          api={accountLifecycleApi}
                          accessSummary={summaryBySource.get(id)}
                        />
                      ) : null}
                    </AccountActionsMenu>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
        {listing ? (
          <OwnConnectionIdsContext.Provider value={listedIds}>
            {/* Workspace rows read their own limits scope, not the owner's. */}
            <AccountLimitsReadContext.Provider value={null}>
              <div
                className={
                  inventory.length ? "border-t border-cyan-200/10" : undefined
                }
              >
                {listing.sharedRows}
              </div>
            </AccountLimitsReadContext.Provider>
          </OwnConnectionIdsContext.Provider>
        ) : null}
      </div>
      {sources.hasNextPage ? (
        <Button
          variant="outline"
          size="sm"
          disabled={sources.isFetchingNextPage}
          onClick={() => void sources.fetchNextPage()}
        >
          Load more personal accounts
        </Button>
      ) : null}
      {!managementActions ? (
        <Button
          variant="outline"
          size="sm"
          disabled={busy || sources.isFetching}
          onClick={() => void refresh()}
        >
          Refresh personal accounts
        </Button>
      ) : null}
      {nonces.length ? (
        <div className="space-y-2 border-t border-cyan-200/10 pt-4">
          <h4 className="font-medium text-cyan-50">Recent sharing requests</h4>
          <p className="text-sm text-slate-400">
            Check each request separately. A pending or unavailable result does
            not confirm remote completion.
          </p>
          {nonces.map((nonce) => (
            <OperationStatus
              key={nonce}
              scope={bootstrap.scope}
              nonce={nonce}
              api={api}
              sources={sourceFailure || sources.isError ? [] : sourceRows}
              pair={
                pairs[nonce]?.viewKey === currentWorkspace
                  ? pairs[nonce]
                  : undefined
              }
              refresh={refreshFromRead}
              markResolved={markResolved}
              dismiss={() => {
                try {
                  const next = nonces.filter((value) => value !== nonce);
                  sessionStorage.setItem(storageKey, JSON.stringify(next));
                  setNonces(next);
                } catch {
                  setMessage("Could not hide this result.");
                }
              }}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
