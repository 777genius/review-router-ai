"use client";

import { refreshAccountLimits } from "../../adapters/outbound-http/account-limits-refresh-api";
import {
  OAuthForm,
  type OAuthFormIntent,
  NativeConnectionForm,
  type NativeConnectionSubmission,
} from "../../features/native/ui";
import {
  canCreateConnection,
  connectsInProviderDialog,
  type AccountProfileView,
} from "../../../provider-catalog/public";
import {
  AccountLimitsLine,
  AccountLimitsReadContext,
} from "../../features/limits/ui";
import {
  accountLimitsScope,
  extractAccountLimits,
  releaseAccountLimits,
  removeAccountLimitsForConnection,
  removeAccountLimits,
} from "../../features/limits/public";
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
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { Button } from "@reviewrouter/ui";
import { RefreshCw } from "lucide-react";
import { useCurrentGatewayModelAccountsCache } from "./gateway-model-account-options";
import {
  ChooseForReviewsLink,
  bindingWorkspaceUse,
  WorkspaceUseLine,
} from "../../features/lifecycle/ui";
import {
  accountsCopy,
  connectionRowStatus,
  removedFromWorkspaceText,
} from "../../application/accounts-copy";
import { useConnectTarget } from "./account-connect-target";
import { refreshPersonalAccountViews } from "../state/personal-account-state";
import { AccountIdentity } from "./account-identity";
import { AccountStatusLine } from "./account-status-icon";
import { readAccountResult } from "../../application/account-read-result";
import type {
  ConnectWorkspaceAttachment,
  PersonalAccountsResult,
} from "../../application/personal-accounts";
import {
  oauthCompletionPresentation,
  validAuthorizationURL,
  type OAuthCompletionPresentation,
} from "../../application/account-connection-presentation";
import {
  bindGatewayAccount,
  beginGatewayOAuth,
  beginGatewayNativeConnection,
  continueGatewayNativeConnection,
  completeGatewayOAuth,
  pollGatewayOAuth,
  detachGatewayAccount,
  listGatewayAccounts,
  mutateGatewayAccount,
  readGatewayOperation,
  submitGatewayApiKey,
} from "../../adapters/actions/account-gateway-account-actions";
import type {
  AccountIntent,
  AccountOperationView,
  AccountView,
  AccountsBootstrap,
  AccountsPage,
  AccountsResult,
} from "../../application/account-views";
import {
  AccountMenuItem,
  accountMenuItemClass,
} from "../../features/lifecycle/ui";
import {
  ConnectWorkspaceContext,
  type ManagementScope,
} from "./account-gateway-connection-context";
import { statusText } from "./account-gateway-control-presentation";
import {
  announceOperationsChanged,
  operationKey,
  operationsChangedEvent,
  pageKey,
  savedConnectWorkspaces,
  savedNonces,
} from "../state/account-gateway-operation-state";
import { AccountForm } from "./account-gateway-account-form";
import {
  ConnectAccountDialog,
  ConnectionForm,
} from "./account-gateway-connect-dialog";
import type { DeviceAuthorization } from "./account-gateway-operation-continuations";
import { OperationReadback } from "./account-gateway-operation-readback";

export type AccountGatewayManagementApi = Pick<
  typeof defaultManagementApi,
  | "listGatewayAccounts"
  | "mutateGatewayAccount"
  | "submitGatewayApiKey"
  | "readGatewayOperation"
  | "beginGatewayOAuth"
  | "completeGatewayOAuth"
> & {
  beginGatewayNativeConnection?: typeof beginGatewayNativeConnection;
  continueGatewayNativeConnection?: typeof continueGatewayNativeConnection;
  pollGatewayOAuth?: (
    context: string,
    nonce: string,
  ) => Promise<AccountsResult<AccountOperationView>>;
};
const defaultManagementApi = {
  listGatewayAccounts,
  mutateGatewayAccount,
  submitGatewayApiKey,
  readGatewayOperation,
  beginGatewayOAuth,
  beginGatewayNativeConnection,
  continueGatewayNativeConnection,
  completeGatewayOAuth,
  pollGatewayOAuth,
};
export type AccountRowsRenderer = (
  accounts: readonly AccountView[],
  actions: (account: AccountView) => ReactNode,
) => ReactNode;

/** Server action bound to the current workspace; adds a just-connected
 * personal connection there when its owner may grant it. */
export type AddConnectionToWorkspace = (
  connectNonce: string,
) => Promise<PersonalAccountsResult<ConnectWorkspaceAttachment>>;

// Legacy Claude OAuth accounts remain readable, but customers may only enroll
// subscription credentials locally in their own GitHub Actions CLI workflow.
const centrallyEnrollAllowed = (profile: AccountProfileView) =>
  (profile.connection?.nativeMethods !== undefined ||
    profile.id !== "anthropic-claude-oauth-messages-v1") &&
  canCreateConnection(profile);

export function AccountGatewayControls({
  bootstrap,
  api = defaultManagementApi,
  managementScope = "workspace",
  queryClient,
  renderAccounts,
  hideToolbar = false,
  connectEntry,
  connectOnly = false,
  workspaceId,
  addToWorkspace,
}: {
  bootstrap: AccountsBootstrap;
  api?: AccountGatewayManagementApi;
  managementScope?: ManagementScope;
  queryClient?: QueryClient;
  renderAccounts?: AccountRowsRenderer;
  /** Rows inside another list: no own connect or refresh unless loading failed. */
  hideToolbar?: boolean;
  /** Replaces the default connect button, e.g. with the Add account dialog. */
  connectEntry?: ReactNode;
  connectOnly?: boolean;
  workspaceId?: string | undefined;
  addToWorkspace?: AddConnectionToWorkspace | undefined;
}) {
  const optionsCache = useCurrentGatewayModelAccountsCache();
  const [fallback] = useState(() => new QueryClient());
  const client = queryClient ?? optionsCache?.client ?? fallback;
  const bootstrapReadScope = `${managementScope}:${bootstrap.context}:${workspaceId ?? ""}`;
  const currentBootstrap = useRef({
    page: bootstrap.page,
    scope: bootstrapReadScope,
  });
  currentBootstrap.current = {
    page: bootstrap.page,
    scope: bootstrapReadScope,
  };
  const [acceptedBootstrap, setAcceptedBootstrap] = useState<{
    page: AccountsBootstrap["page"] | null;
    scope: string;
  }>(() => {
    const viewerScope = bootstrap.context.split(".")[0] ?? "";
    const scope =
      managementScope === "personal" ? `personal:${viewerScope}` : viewerScope;
    return {
      ...currentBootstrap.current,
      // A remounted view must reauthorize any existing interactive inventory.
      page: client.getQueryData(pageKey(scope, null)) ? null : bootstrap.page,
    };
  });
  const acknowledgeBootstrap = useCallback(
    (page: AccountsBootstrap["page"], scope: string) => {
      if (
        currentBootstrap.current.page === page &&
        currentBootstrap.current.scope === scope
      )
        setAcceptedBootstrap({ page, scope });
    },
    [],
  );
  const replacingBootstrap =
    acceptedBootstrap.page !== bootstrap.page ||
    acceptedBootstrap.scope !== bootstrapReadScope;
  const priorBootstrap = useRef(bootstrap.page);
  const removed = new Set(
    priorBootstrap.current.status === "ok" && bootstrap.page.status === "ok"
      ? priorBootstrap.current.value.accounts
          .filter(
            (old) =>
              bootstrap.page.status === "ok" &&
              !bootstrap.page.value.accounts.some(
                (row) => row.connectionId === old.connectionId,
              ),
          )
          .map((row) => row.connectionId)
      : [],
  );
  useEffect(() => {
    priorBootstrap.current = bootstrap.page;
  }, [bootstrap.page]);

  if (managementScope === "personal" && api === defaultManagementApi)
    return <p role="status">Personal account management is unavailable.</p>;
  return (
    <QueryClientProvider client={client}>
      <AccountLimitsReadContext.Provider
        value={{
          scope: accountLimitsScope(
            bootstrap.context,
            managementScope === "personal" ? undefined : workspaceId,
          ),
          context: bootstrap.context,
          workspaceId: managementScope === "personal" ? undefined : workspaceId,
          client,
          projections: new Map(
            bootstrap.page.status === "ok"
              ? bootstrap.page.value.accounts.flatMap((account) =>
                  account.limits
                    ? [
                        [
                          account.connectionId,
                          {
                            displayToken: account.limits.displayToken,
                            status: account.limits.status,
                            fetchedAt: account.limits.fetchedAt,
                          },
                        ] as const,
                      ]
                    : [],
                )
              : [],
          ),
          removed,
          replacingBootstrap,
          allowed: new Set(
            bootstrap.page.status === "ok"
              ? bootstrap.page.value.accounts.map((row) => row.connectionId)
              : [],
          ),
          denied:
            bootstrap.page.status !== "ok" &&
            bootstrap.page.status !== "unavailable",
        }}
      >
        <ConnectWorkspaceContext.Provider value={{ workspaceId }}>
          <Controls
            key={`${managementScope}:${bootstrap.context.split(".")[0]}`}
            bootstrap={bootstrap}
            bootstrapReadScope={bootstrapReadScope}
            replacingBootstrap={replacingBootstrap}
            acknowledgeBootstrap={acknowledgeBootstrap}
            api={api}
            managementScope={managementScope}
            renderAccounts={renderAccounts}
            hideToolbar={hideToolbar}
            connectEntry={connectEntry}
            connectOnly={connectOnly}
            workspaceId={workspaceId}
            addToWorkspace={
              managementScope === "personal" ? addToWorkspace : undefined
            }
          />
        </ConnectWorkspaceContext.Provider>
      </AccountLimitsReadContext.Provider>
    </QueryClientProvider>
  );
}

function Controls({
  bootstrap,
  bootstrapReadScope,
  replacingBootstrap,
  acknowledgeBootstrap,
  api,
  managementScope,
  renderAccounts,
  hideToolbar,
  connectEntry,
  connectOnly,
  workspaceId,
  addToWorkspace,
}: {
  bootstrap: AccountsBootstrap;
  bootstrapReadScope: string;
  replacingBootstrap: boolean;
  acknowledgeBootstrap(page: AccountsBootstrap["page"], scope: string): void;
  api: AccountGatewayManagementApi;
  managementScope: ManagementScope;
  renderAccounts: AccountRowsRenderer | undefined;
  hideToolbar: boolean;
  connectEntry: ReactNode;
  connectOnly: boolean;
  workspaceId: string | undefined;
  addToWorkspace: AddConnectionToWorkspace | undefined;
}) {
  // An embedded form follows the request its host holds, not the latest one.
  const target = useConnectTarget();
  const { context } = bootstrap;
  const contextScope = context.split(".")[0] ?? "";
  const personal = managementScope === "personal";
  const scope = personal ? `personal:${contextScope}` : contextScope;
  const storageKey = `rr-c3-account-operations:${scope}`;
  const connectWorkspacesKey = `${storageKey}:connect-workspaces`;
  const attachWorkspaceId = addToWorkspace ? workspaceId : undefined;
  const client = useQueryClient();
  const limitsScope = accountLimitsScope(
    context,
    personal ? undefined : workspaceId,
  );
  useEffect(
    () => () => {
      releaseAccountLimits(client, limitsScope);
    },
    [client, limitsScope],
  );
  const hydratedBootstrap = useRef(bootstrap.page);
  // Initial SSR data is already authorized and installed by useInfiniteQuery.
  // Only a replacement needs asynchronous eviction/publication; resetting the
  // accepted first page on mount can discard pagination started immediately.
  const hydratedScope = useRef<string | null>(
    replacingBootstrap ? null : bootstrapReadScope,
  );
  const removedByBootstrap = new Set(
    hydratedBootstrap.current.status === "ok" && bootstrap.page.status === "ok"
      ? hydratedBootstrap.current.value.accounts
          .filter(
            (old) =>
              bootstrap.page.status === "ok" &&
              !bootstrap.page.value.accounts.some(
                (row) => row.connectionId === old.connectionId,
              ),
          )
          .map((row) => row.connectionId)
      : [],
  );
  useEffect(() => {
    if (
      hydratedBootstrap.current === bootstrap.page &&
      hydratedScope.current === bootstrapReadScope
    )
      return;
    let current = true;
    void (async () => {
      await client.cancelQueries({
        queryKey: pageKey(scope, null),
        exact: true,
      });
      if (!current) return;
      // A connect-only view draws no rows. Dropping limits here would discard a
      // fresher observation that a list beside it already shows.
      if (!connectOnly) await removeAccountLimits(client, limitsScope);
      if (!current) return;
      const first = extractAccountLimits(client, limitsScope, bootstrap.page);
      hydratedBootstrap.current = bootstrap.page;
      hydratedScope.current = bootstrapReadScope;
      client.setQueryData<
        InfiniteData<AccountsResult<AccountsPage>, string | null>
      >(pageKey(scope, null), { pages: [first], pageParams: [null] });
      // Publish the authorized inventory before clearing the replacement fence.
      acknowledgeBootstrap(bootstrap.page, bootstrapReadScope);
    })();
    return () => {
      current = false;
    };
  }, [
    client,
    limitsScope,
    bootstrap.page,
    bootstrapReadScope,
    acknowledgeBootstrap,
    scope,
    connectOnly,
  ]);
  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        const key = event.query.queryKey;
        // A terminal receipt alone does not prove the displayed inventory has
        // crossed the reconnect fence. Unblock only after its authorized reread.
        if (
          key[0] !== "gateway-accounts" ||
          key[1] !== scope ||
          key[2] !== "page" ||
          event.type !== "updated" ||
          event.action.type !== "success"
        )
          return;
        for (const activity of client
          .getQueryCache()
          .findAll({ queryKey: ["account-lifecycle-activity", context] })) {
          const pending = activity.state.data as
            | { limitsReconnectNonce?: string }
            | undefined;
          if (!pending?.limitsReconnectNonce) continue;
          const result = client.getQueryData<
            AccountsResult<AccountOperationView>
          >(operationKey(scope, pending.limitsReconnectNonce));
          if (
            result &&
            (result.status !== "ok" ||
              ["applied", "rejected"].includes(result.value.state))
          )
            client.removeQueries({ queryKey: activity.queryKey, exact: true });
        }
      }),
    [client, context, scope],
  );
  async function fenceReconnect(nonce: string, connectionId: string) {
    client.setQueryData(["account-lifecycle-activity", context, connectionId], {
      pending: true,
      limitsReconnectNonce: nonce,
    });
    await removeAccountLimitsForConnection(client, connectionId);
  }
  const optionsCache = useCurrentGatewayModelAccountsCache();
  const [nonces, setNonces] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [ownActiveNonce, setOwnActiveNonce] = useState<string | null>(null);
  const activeNonce = target ? target.nonce : ownActiveNonce;
  const setActiveNonce = target ? target.setNonce : setOwnActiveNonce;
  const embedded = target !== null;
  // A completion arrives asynchronously; it may only act for the request
  // the form still follows, never for one the user has moved on from.
  const followedNonce = useRef(activeNonce);
  useEffect(() => {
    followedNonce.current = activeNonce;
  }, [activeNonce]);
  const [connectWorkspaces, setConnectWorkspaces] = useState<
    Record<string, string>
  >({});
  const [deviceHandoffs, setDeviceHandoffs] = useState<
    Record<string, DeviceAuthorization>
  >({});
  const [completionProviders, setCompletionProviders] = useState<
    Record<string, OAuthCompletionPresentation>
  >({});
  const lifecycleActivities = useAccountLifecycleActivities(client);
  const [completionHandoff, setCompletionHandoff] = useState<string | null>(
    null,
  );
  const completionHandoffRef = useRef<string | null>(null);
  const submitting = useRef(false);
  const page = useInfiniteQuery({
    queryKey: pageKey(scope, null),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      readAccountResult(api.listGatewayAccounts(context, pageParam)).then(
        (result) => {
          if (signal.aborted)
            throw new Error("Account inventory read canceled");
          return extractAccountLimits(client, limitsScope, result);
        },
      ),
    initialData: () => ({
      pages: [extractAccountLimits(client, limitsScope, bootstrap.page)],
      pageParams: [null],
    }),
    getNextPageParam: (result) =>
      result.status === "ok" ? result.value.nextCursor : null,
    enabled: Boolean(context),
    staleTime: 15000,
    retry: false,
  });
  useEffect(() => {
    try {
      const saved = savedNonces(storageKey);
      setNonces(saved);
      // A standalone view resumes the latest request; an embedded one keeps
      // its host's request while it is still saved.
      setActiveNonce((active) =>
        embedded
          ? active && saved.includes(active)
            ? active
            : null
          : (saved.at(-1) ?? null),
      );
      try {
        setConnectWorkspaces(
          savedConnectWorkspaces(connectWorkspacesKey, saved),
        );
      } catch {
        /* An unreadable record only skips automatic workspace attach. */
      }
      setReady(true);
    } catch {
      setMessage(
        "Connection status is unavailable in this tab. Enable session storage before starting a connection.",
      );
    }
  }, [storageKey, connectWorkspacesKey, embedded, setActiveNonce]);
  useEffect(() => {
    // The Add dialog and the list beside it are separate views of the same
    // owner. A connection saved or dismissed in one shows its status in both.
    const sync = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== storageKey) return;
      try {
        const saved = savedNonces(storageKey);
        setNonces(saved);
        // A request dismissed in the other view no longer holds this one.
        setActiveNonce((active) =>
          active && !saved.includes(active) ? null : active,
        );
        setConnectWorkspaces(
          savedConnectWorkspaces(connectWorkspacesKey, saved),
        );
      } catch {
        /* Keep the statuses already shown. */
      }
    };
    window.addEventListener(operationsChangedEvent, sync);
    return () => window.removeEventListener(operationsChangedEvent, sync);
  }, [storageKey, connectWorkspacesKey, setActiveNonce]);
  const refresh = useCallback(async () => {
    // A personal connection, including one made in the Add dialog, also changes
    // the owner's sources, access summaries, the workspace overview and the
    // workspace's own list in the same view; that refresh covers this list and
    // the viewer's model options too.
    if (personal) return refreshPersonalAccountViews(client, context);
    // Refresh every already displayed page with exact keys; no unrelated dashboard cache.
    await Promise.all(
      client
        .getQueryCache()
        .findAll({ queryKey: ["gateway-accounts", scope, "page"] })
        .map((query) =>
          client.invalidateQueries({ queryKey: query.queryKey, exact: true }),
        ),
    );
    await optionsCache?.refresh();
  }, [client, scope, personal, context, optionsCache]);
  const offerCompletionHandoff = useCallback((nonce: string) => {
    if (completionHandoffRef.current) return;
    completionHandoffRef.current = nonce;
    setCompletionHandoff(nonce);
  }, []);
  const consumeCompletionHandoff = useCallback((nonce: string) => {
    if (completionHandoffRef.current !== nonce) return;
    completionHandoffRef.current = null;
    setCompletionHandoff((current) => (current === nonce ? null : current));
  }, []);
  function reserveNonce(connectWorkspaceId?: string): string | null {
    if (!ready || nonces.length >= 8) {
      setMessage(
        ready && embedded
          ? "Too many recent connection requests in this tab. Hide old results in Connections, then try again."
          : "Check recent connections or hide old results before starting another.",
      );
      return null;
    }
    const nonce = crypto.randomUUID();
    try {
      const next = [...savedNonces(storageKey), nonce];
      if (next.length > 8) throw new Error();
      if (connectWorkspaceId) {
        let records: Record<string, string> = {};
        try {
          records = savedConnectWorkspaces(connectWorkspacesKey, next);
        } catch {
          /* Replace an unreadable record; it only names connect workspaces. */
        }
        records[nonce] = connectWorkspaceId;
        sessionStorage.setItem(connectWorkspacesKey, JSON.stringify(records));
        setConnectWorkspaces(records);
      }
      // Persist BEFORE request entry: a lost response/reload preserves the operation identity.
      sessionStorage.setItem(storageKey, JSON.stringify(next));
      setNonces(next);
      setActiveNonce(nonce);
      setMessage("");
      announceOperationsChanged(storageKey);
      return nonce;
    } catch {
      setMessage(
        "Could not preserve connection status. Nothing was submitted.",
      );
      return null;
    }
  }
  function dismiss(nonce: string) {
    try {
      const next = savedNonces(storageKey).filter((n) => n !== nonce);
      sessionStorage.setItem(storageKey, JSON.stringify(next));
      setNonces(next);
      if (activeNonce === nonce) setActiveNonce(null);
      announceOperationsChanged(storageKey);
      setDeviceHandoffs((previous) => {
        const next = { ...previous };
        delete next[nonce];
        return next;
      });
    } catch {
      setMessage("Could not update connection status.");
    }
  }
  async function accept(
    nonce: string,
    result: AccountsResult<AccountOperationView>,
  ) {
    await client.cancelQueries({
      queryKey: operationKey(scope, nonce),
      exact: true,
    });
    client.setQueryData(operationKey(scope, nonce), result);
    if (result.status !== "ok") dismiss(nonce); // Adapter proved no management mutation entered.
    setMessage(
      result.status === "ok" ? "" : statusText(result.status, managementScope),
    );
    await refresh();
  }
  async function beginOAuth(
    intent: OAuthFormIntent,
    existingNonce?: string,
    native?: NativeConnectionSubmission,
  ) {
    if (submitting.current) return;
    const method = native
      ? native.interaction === "browser"
        ? "browser"
        : native.interaction === "device"
          ? "device_code"
          : undefined
      : (intent.method ?? "device_code");
    let tab: Window | null = null;
    let nonce: string | null;
    try {
      if (method === "browser") {
        tab = window.open("about:blank", "_blank");
        if (!tab) throw new Error();
        tab.opener = null;
        const referrer = tab.document.createElement("meta");
        referrer.name = "referrer";
        referrer.content = "no-referrer";
        tab.document.head.append(referrer);
      }
      nonce = existingNonce
        ? nonces.includes(existingNonce)
          ? existingNonce
          : null
        : reserveNonce(
            "connectionId" in intent ? undefined : attachWorkspaceId,
          );
    } catch {
      tab?.close();
      setMessage(
        "Could not open a safe authorization tab. Allow popups and try again. Nothing was submitted.",
      );
      return;
    }
    if (!nonce) {
      tab?.close();
      return;
    }
    if (data?.status === "ok") {
      const profileId =
        "profileId" in intent
          ? intent.profileId
          : data.value.accounts.find(
              (account) => account.connectionId === intent.connectionId,
            )?.profileId;
      const profile = data.value.profiles.find(
        (profile) => profile.id === profileId,
      );
      const presentation = oauthCompletionPresentation(profile);
      if (presentation)
        setCompletionProviders((previous) => ({
          ...previous,
          [nonce!]: presentation,
        }));
    }
    submitting.current = true;
    setBusy(true);
    let navigated = false;
    let completionReady = false;
    try {
      if ("connectionId" in intent)
        await fenceReconnect(nonce, intent.connectionId);
      // Direct ingress: neither the Begin response nor its temporary URL enters
      // a query/mutation cache, component state, storage or a readback request.
      const fresh = native
        ? api.beginGatewayNativeConnection
          ? await api.beginGatewayNativeConnection(
              context,
              { ...native.intent, nonce },
              native.inputFields,
            )
          : { status: "unavailable" as const }
        : await api.beginGatewayOAuth(context, {
            ...intent,
            ...(method ? { method } : {}),
            nonce,
          });
      const safe: AccountsResult<AccountOperationView> =
        fresh.status === "ok"
          ? fresh.value.operation.nonce === nonce
            ? {
                status: "ok",
                value: {
                  ...fresh.value.operation,
                  ...(method ? { oauthMethod: method } : {}),
                },
              }
            : {
                status: "ok",
                value: { nonce, state: "unknown", cleanup: "unresolved" },
              }
          : fresh;
      const authorizationURL =
        fresh.status === "ok" ? fresh.value.authorizationURL : undefined;
      // The browser gets one fresh handoff. Readback never contains/rebuilds a URL.
      if (
        fresh.status === "ok" &&
        validAuthorizationURL(authorizationURL) &&
        fresh.value.operation.nonce === nonce &&
        fresh.value.operation.state === "pending" &&
        tab &&
        !tab.closed
      ) {
        const link = tab.document.createElement("a");
        link.target = "_self";
        link.rel = "noreferrer";
        link.referrerPolicy = "no-referrer";
        link.href = authorizationURL;
        try {
          link.click();
          navigated = true;
          completionReady = true;
        } finally {
          link.removeAttribute("href");
        }
      } else tab?.close();
      if (
        fresh.status === "ok" &&
        method === "device_code" &&
        fresh.value.operation.nonce === nonce &&
        fresh.value.operation.state === "pending" &&
        fresh.value.deviceAuthorization &&
        validAuthorizationURL(fresh.value.deviceAuthorization.verificationURL)
      ) {
        // Only the fresh, user-visible code is ephemeral; never cache the provider handoff.
        const { userCode, verificationURL, expiresAt, intervalSeconds } =
          fresh.value.deviceAuthorization;
        setDeviceHandoffs((previous) => ({
          ...previous,
          [nonce!]: { userCode, verificationURL, expiresAt, intervalSeconds },
        }));
      }
      if (completionReady) offerCompletionHandoff(nonce);
      await accept(nonce, safe);
    } catch {
      if (!navigated) tab?.close();
      await accept(nonce, {
        status: "ok",
        value: { nonce, state: "unknown", cleanup: "unresolved" },
      });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  function beginNative(
    submission: NativeConnectionSubmission,
    existingNonce?: string,
  ) {
    const { intent } = submission;
    return beginOAuth(
      intent.existing
        ? { ...intent.existing }
        : {
            profileId: intent.connection.profileId,
            ...(intent.label ? { label: intent.label } : {}),
          },
      existingNonce,
      submission,
    );
  }
  const metadataMutation = useMutation({
    mutationKey: ["gateway-accounts", scope, "metadata"] as const,
    mutationFn: (intent: AccountIntent) =>
      api.mutateGatewayAccount(context, intent),
    retry: false,
    gcTime: 0,
  });
  async function submit(
    intent: Omit<AccountIntent, "nonce">,
    credential?: string,
  ) {
    if (submitting.current) return;
    const nonce = reserveNonce(
      intent.kind === "connect" ? attachWorkspaceId : undefined,
    );
    if (!nonce) return;
    submitting.current = true;
    setBusy(true);
    try {
      if (intent.kind === "reconnect" && intent.connectionId)
        await fenceReconnect(nonce, intent.connectionId);
      // Secrets bypass React Query entirely. Its mutation cache receives safe metadata only.
      const request = { ...intent, nonce };
      const result =
        credential === undefined
          ? await metadataMutation.mutateAsync(request)
          : await api.submitGatewayApiKey(context, request, credential);
      await accept(nonce, result);
    } catch {
      await accept(nonce, {
        status: "ok",
        value: { nonce, state: "unknown", cleanup: "unresolved" },
      });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  const bindingMutation = useMutation({
    mutationKey: ["gateway-accounts", scope, "binding"] as const,
    mutationFn: (account: AccountView) =>
      bindGatewayAccount(context, {
        connectionId: account.connectionId,
        mirrorRevision: account.mirrorRevision,
        gatewayRevision: account.gatewayRevision,
        bindingRevision: account.binding?.revision ?? 0,
      }),
    retry: false,
    gcTime: 0,
    onSuccess: async (result) => {
      setMessage(
        result.status === "ok"
          ? `${result.value.label} is available for workspace model selection.`
          : statusText(result.status),
      );
      await refresh();
    },
    // The request may have reached the server; only a reread can tell.
    onError: () =>
      setMessage(
        "Could not confirm adding it to this workspace. Refresh connections to check.",
      ),
  });
  const visiblePages =
    hydratedBootstrap.current !== bootstrap.page
      ? [bootstrap.page]
      : page.data.pages;
  const loaded = visiblePages.filter((result) => result.status === "ok");
  const failure = visiblePages.find((result) => result.status !== "ok");
  const data = failure
    ? failure
    : loaded.length
      ? {
          status: "ok" as const,
          value: {
            ...loaded[0]!.value,
            accounts: [
              ...new Map(
                loaded
                  .flatMap((result) => result.value.accounts)
                  .map((account) => [account.connectionId, account]),
              ).values(),
            ],
            profiles: [
              ...new Map(
                loaded
                  .flatMap((result) => result.value.profiles)
                  .map((profile) => [profile.id, profile]),
              ).values(),
            ],
          },
        }
      : failure;

  const detachMutation = useMutation({
    mutationFn: (account: AccountView) =>
      detachGatewayAccount(context, {
        connectionId: account.connectionId,
        expectedRevision: account.binding!.revision,
      }),
    retry: false,
    onSuccess: async (result) => {
      setMessage(
        result.status === "ok"
          ? removedFromWorkspaceText(result.value.remoteFenceDelivery)
          : statusText(result.status),
      );
      await refresh();
    },
  });
  const disabled =
    busy ||
    !ready ||
    bindingMutation.isPending ||
    detachMutation.isPending ||
    page.isFetching ||
    page.isError ||
    Boolean(failure) ||
    data?.status !== "ok";
  function renderActions(account: AccountView) {
    if (data?.status !== "ok") return null;
    const sourceBusy =
      disabled || lifecycleActivities.has(account.connectionId);
    const manageReason = sourceBusy
      ? "The connection is updating — try again later."
      : account.canManage !== true
        ? "You cannot manage this connection."
        : undefined;
    const bindReason = sourceBusy
      ? "The connection is updating — try again later."
      : account.state !== "active"
        ? "The account is inactive — enable it first."
        : account.binding?.fencePending
          ? "A workspace change is being confirmed. Try again later."
          : account.canManage !== true
            ? "You cannot manage this connection."
            : undefined;
    return (
      <>
        {account.state !== "disabled" && account.state !== "tombstoned" ? (
          <AccountForm
            account={account}
            mode="rename"
            profiles={data.value.profiles}
            disabled={sourceBusy || account.canManage !== true}
            disabledReason={manageReason}
            managementScope={managementScope}
            submit={submit}
          />
        ) : null}
        {account.authKind === "api_key" &&
        !account.connection?.nativeMethods &&
        account.state !== "disabled" &&
        account.state !== "tombstoned" &&
        data.value.profiles.find((p) => p.id === account.profileId)
          ?.canReconnect ? (
          <AccountForm
            account={account}
            mode="reconnect"
            profiles={data.value.profiles}
            disabled={sourceBusy || account.canManage !== true}
            disabledReason={manageReason}
            submit={submit}
            managementScope={managementScope}
          />
        ) : null}
        {account.authKind === "oauth" &&
        !account.connection?.nativeMethods &&
        account.profileId !== "anthropic-claude-oauth-messages-v1" &&
        account.state !== "disabled" &&
        account.state !== "tombstoned" &&
        data.value.profiles.find((p) => p.id === account.profileId)
          ?.canReconnect ? (
          <OAuthForm
            account={account}
            profiles={data.value.profiles.filter(
              (p) => p.id === account.profileId,
            )}
            disabled={sourceBusy || account.canManage !== true}
            disabledReason={manageReason}
            begin={beginOAuth}
            submit={submit}
            managementScope={managementScope}
          />
        ) : null}
        {account.connection?.nativeMethods &&
        account.state !== "disabled" &&
        account.state !== "tombstoned" &&
        data.value.profiles.find((p) => p.id === account.profileId)
          ?.canReconnect ? (
          <NativeConnectionForm
            profile={
              data.value.profiles.find((p) => p.id === account.profileId)!
            }
            account={account}
            disabled={sourceBusy || account.canManage !== true}
            disabledReason={manageReason}
            begin={beginNative}
          />
        ) : null}
        {!personal && account.binding?.state !== "active" ? (
          <AccountMenuItem>
            <Button
              variant="ghost"
              size="sm"
              className={accountMenuItemClass}
              disabled={
                sourceBusy ||
                account.state !== "active" ||
                Boolean(account.binding?.fencePending) ||
                account.canManage !== true
              }
              title={bindReason}
              onClick={() => bindingMutation.mutate(account)}
            >
              Add to this workspace
            </Button>
          </AccountMenuItem>
        ) : null}
      </>
    );
  }
  const enrollmentProfiles =
    data?.status === "ok"
      ? data.value.profiles.filter(
          (p) =>
            centrallyEnrollAllowed(p) &&
            (p.provider !== "nvidia" ||
              (p.id === "nvidia-build-chat-apikey-v1" &&
                p.availability === "enabled" &&
                p.connection?.provider === "nvidia")) &&
            (!target || connectsInProviderDialog(p, target.provider)),
        )
      : [];
  const enrollmentAccounts = data?.status === "ok" ? data.value.accounts : [];
  const fullToolbar = !connectOnly && !hideToolbar;
  // Refresh stays available whenever the list could not load.
  const showToolbar = fullToolbar || page.isError || Boolean(failure);
  return (
    <div className="space-y-4">
      {connectOnly && !activeNonce && enrollmentProfiles.length > 0 ? (
        <ConnectionForm
          key={target?.provider}
          profiles={enrollmentProfiles}
          accounts={enrollmentAccounts}
          disabled={disabled}
          managementScope={managementScope}
          begin={beginOAuth}
          beginNative={beginNative}
          submit={submit}
        />
      ) : embedded && !activeNonce && data?.status === "ok" ? (
        <p role="status" className="text-sm text-slate-400">
          This provider cannot be connected here yet.
        </p>
      ) : null}
      {showToolbar ? (
        <div className="flex flex-wrap gap-3">
          {!fullToolbar ? null : connectEntry !== undefined ? (
            connectEntry
          ) : enrollmentProfiles.some(
              (p) =>
                p.connection?.nativeMethods ||
                p.authKind === "api_key" ||
                p.authKind === "oauth",
            ) ? (
            <ConnectAccountDialog
              profiles={enrollmentProfiles.filter(
                (p) =>
                  p.connection?.nativeMethods ||
                  p.authKind === "api_key" ||
                  p.authKind === "oauth",
              )}
              accounts={enrollmentAccounts}
              disabled={disabled}
              managementScope={managementScope}
              addsToWorkspace={Boolean(addToWorkspace)}
              begin={beginOAuth}
              beginNative={beginNative}
              submit={submit}
            />
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            aria-label="Refresh connections"
            disabled={!context || page.isFetching}
            title={
              !context
                ? "The connection context is unavailable."
                : page.isFetching
                  ? "The connection list is being refreshed."
                  : undefined
            }
            onClick={() => void refresh()}
          >
            <RefreshCw aria-hidden="true" className="size-4" />
          </Button>
        </div>
      ) : null}
      {message ? (
        <p role="status" className="text-sm text-slate-300">
          {message}
        </p>
      ) : null}
      {page.isError || failure ? (
        <p role="status">
          Connection details could not be refreshed. Workspace access remains
          separate.
        </p>
      ) : null}
      {connectOnly && data?.status !== "ok" ? (
        <p role="status" className="text-sm text-slate-400">
          {statusText(data?.status ?? "unavailable", managementScope)}
        </p>
      ) : null}
      {nonces.length ? (
        <div className="space-y-2 border-t border-cyan-200/10 pt-4">
          {!connectOnly ? (
            <h4 className="text-sm font-semibold text-cyan-50">
              Connection status
            </h4>
          ) : null}
          {!connectOnly ? (
            <p className="text-xs text-slate-400">
              Recent requests update automatically. You can close this view and
              return to the same request.
            </p>
          ) : null}
          {nonces
            .filter((nonce) => !connectOnly || nonce === activeNonce)
            .map((nonce) => (
              <OperationReadback
                key={nonce}
                context={context}
                scope={scope}
                nonce={nonce}
                dismiss={() => {
                  dismiss(nonce);
                  if (activeNonce === nonce) setActiveNonce(null);
                }}
                refresh={refresh}
                listFailed={page.isError || Boolean(failure)}
                deviceAuthorization={deviceHandoffs[nonce]}
                completionProvider={completionProviders[nonce]}
                beginContinuation={(intent) => beginOAuth(intent, nonce)}
                nativeContinuation={(submission) =>
                  beginNative(submission, nonce)
                }
                profiles={data?.status === "ok" ? data.value.profiles : []}
                inline={connectOnly}
                cancel={
                  // Leaves a waiting sign-in as a receipt in Connections.
                  embedded ? () => setActiveNonce(null) : undefined
                }
                startAnother={() => {
                  // Embedded: a declined request leaves nothing to keep. Any
                  // other result stays a receipt in Connections, with its retry.
                  const result = client.getQueryData<
                    AccountsResult<AccountOperationView>
                  >(operationKey(scope, nonce));
                  if (
                    embedded &&
                    result?.status === "ok" &&
                    result.value.state === "rejected"
                  )
                    dismiss(nonce);
                  else setActiveNonce(null);
                }}
                autoOpenCompletion={completionHandoff === nonce}
                consumeCompletionHandoff={() => consumeCompletionHandoff(nonce)}
                oauthEnabled={
                  data?.status === "ok" &&
                  data.value.profiles.some(
                    (p) =>
                      p.connection?.nativeMethods || p.authKind === "oauth",
                  )
                }
                api={api}
                managementScope={managementScope}
                addToWorkspace={
                  attachWorkspaceId &&
                  connectWorkspaces[nonce] === attachWorkspaceId
                    ? addToWorkspace
                    : undefined
                }
                onConnected={
                  target
                    ? (bindingId) => {
                        // An older request stays a receipt in Connections.
                        if (followedNonce.current !== nonce) return;
                        dismiss(nonce);
                        target.onConnected(bindingId);
                      }
                    : undefined
                }
              />
            ))}
        </div>
      ) : null}
      {connectOnly ? null : renderAccounts ? (
        renderAccounts(
          data?.status === "ok" ? data.value.accounts : [],
          renderActions,
        )
      ) : data?.status !== "ok" ? (
        <p role="status" className="text-sm text-slate-400">
          {statusText(data?.status ?? "unavailable", managementScope)}
        </p>
      ) : (
        <div className="divide-y divide-cyan-200/10">
          {!data.value.accounts.length ? (
            <p className="py-4 text-sm text-slate-400">
              {personal
                ? "No personal accounts on this page."
                : "No workspace accounts on this page."}
            </p>
          ) : null}
          {data.value.accounts.map((account) => (
            <div
              key={account.connectionId}
              className="flex flex-wrap items-center justify-between gap-4 py-4"
            >
              <div className="min-w-0">
                <AccountIdentity
                  label={account.label}
                  profileLabel={account.profileLabel}
                  provider={account.provider}
                  authKind={account.authKind}
                  nativeCredential={account.nativeCredential}
                  connection={account.connection}
                  metadata={
                    lifecycleActivities.has(account.connectionId)
                      ? { status: "unknown", displayToken: "restricted" }
                      : account.metadata
                  }
                />
                <AccountLimitsLine
                  refresh={refreshAccountLimits}
                  scope={limitsScope}
                  context={context}
                  connectionId={account.connectionId}
                  client={client}
                  workspaceId={personal ? undefined : workspaceId}
                  expectedDisplayToken={
                    bootstrap.page.status === "ok"
                      ? bootstrap.page.value.accounts.find(
                          (row) => row.connectionId === account.connectionId,
                        )?.limits?.displayToken
                      : undefined
                  }
                  expectedFetchedAt={
                    bootstrap.page.status === "ok"
                      ? bootstrap.page.value.accounts.find(
                          (row) => row.connectionId === account.connectionId,
                        )?.limits?.fetchedAt
                      : undefined
                  }
                  expectedStatus={
                    bootstrap.page.status === "ok"
                      ? bootstrap.page.value.accounts.find(
                          (row) => row.connectionId === account.connectionId,
                        )?.limits?.status
                      : undefined
                  }
                  blocked={
                    (bootstrap.page.status !== "ok" &&
                      bootstrap.page.status !== "unavailable") ||
                    removedByBootstrap.has(account.connectionId) ||
                    lifecycleActivities.has(account.connectionId) ||
                    account.state === "tombstoned"
                  }
                />
                <div className="mt-2 text-sm text-slate-300">
                  <AccountStatusLine
                    {...connectionRowStatus({
                      account,
                      // A failed reread keeps the previous rows on screen.
                      refreshFailed: page.isError,
                      localAction: lifecycleActivities.get(
                        account.connectionId,
                      ),
                      pendingChange: account.binding?.fencePending,
                    })}
                  />
                  {personal ? null : (
                    <WorkspaceUseLine
                      use={bindingWorkspaceUse(account.binding)}
                    />
                  )}
                </div>
                {account.state === "quarantined" ? (
                  <p className="mt-1 text-xs text-slate-400">
                    Connection could not be confirmed. Use a supported reconnect
                    action if available, or check the original request below.
                  </p>
                ) : null}
              </div>
              <div className="space-y-2">
                {!personal &&
                account.binding?.state === "active" &&
                !account.binding.fencePending ? (
                  <ChooseForReviewsLink workspaceId={workspaceId} />
                ) : null}
                {renderActions(account)}
                {/* A host list (renderAccounts) owns removal from the
                    workspace for its rows; only this own list offers it. */}
                {!personal && account.binding?.state === "active" ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className={accountMenuItemClass}
                    disabled={disabled}
                    title={
                      disabled
                        ? "Wait for the current refresh to finish."
                        : undefined
                    }
                    onClick={() => detachMutation.mutate(account)}
                  >
                    {accountsCopy.detach}
                  </Button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
      {!connectOnly && page.hasNextPage ? (
        <Button
          variant="outline"
          size="sm"
          disabled={page.isFetching || replacingBootstrap}
          onClick={() => {
            if (!replacingBootstrap) void page.fetchNextPage();
          }}
        >
          Load more connection details
        </Button>
      ) : null}
    </div>
  );
}
