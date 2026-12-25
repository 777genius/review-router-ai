"use client";

import {
  canCreateConnection,
  connectsInProviderDialog,
  type AccountProfileView,
} from "../../../provider-catalog/public";
import { AccountLimitsReadContext } from "../../features/limits/ui";
import { accountLimitsScope } from "../../features/limits/public";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Button } from "@reviewrouter/ui";
import { RefreshCw } from "lucide-react";
import { useCurrentGatewayModelAccountsCache } from "./gateway-model-account-options";
import { useConnectTarget } from "./account-connect-target";
import type {
  ConnectWorkspaceAttachment,
  PersonalAccountsResult,
} from "../../application/personal-accounts";
import type {
  AccountOperationView,
  AccountView,
  AccountsBootstrap,
  AccountsResult,
} from "../../application/account-views";
import {
  ConnectWorkspaceContext,
  type ManagementScope,
} from "./account-gateway-connection-context";
import { statusText } from "./account-gateway-control-presentation";
import {
  operationKey,
  pageKey,
} from "../state/account-gateway-operation-state";
import {
  ConnectAccountDialog,
  ConnectionForm,
} from "./account-gateway-connect-dialog";
import { OperationReadback } from "./account-gateway-operation-readback";
import { AccountGatewayRowActions } from "./account-gateway-row-actions";
import { AccountGatewayOwnInventory } from "./account-gateway-own-inventory";
import {
  defaultManagementApi,
  type AccountGatewayManagementApi,
} from "../state/account-gateway-management-api";
import { useAccountGatewayInventory } from "../hooks/use-account-gateway-inventory";
import { useAccountGatewayOperations } from "../hooks/use-account-gateway-operations";

export type { AccountGatewayManagementApi } from "../state/account-gateway-management-api";

export type AccountRowsRenderer = (
  accounts: readonly AccountView[],
  actions: (account: AccountView) => ReactNode,
  operationStatus: (account: AccountView) => ReactNode,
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
  const attachWorkspaceId = addToWorkspace ? workspaceId : undefined;
  const inventory = useAccountGatewayInventory({
    bootstrap,
    bootstrapReadScope,
    replacingBootstrap,
    acknowledgeBootstrap,
    api,
    personal,
    scope,
    connectOnly,
    workspaceId,
  });
  const {
    client,
    limitsScope,
    removedByBootstrap,
    page,
    failure,
    data,
    refresh,
  } = inventory;
  const {
    nonces,
    message,
    startTimes,
    startedHere,
    operationStates,
    reportState,
    activeNonce,
    setActiveNonce,
    embedded,
    followedNonce,
    connectWorkspaces,
    reconnectTargets,
    deviceHandoffs,
    completionProviders,
    lifecycleActivities,
    completionHandoff,
    consumeCompletionHandoff,
    dismiss,
    beginOAuth,
    beginNative,
    submit,
    bindingMutation,
    detachMutation,
    disabled,
  } = useAccountGatewayOperations({
    target,
    context,
    scope,
    attachWorkspaceId,
    api,
    managementScope,
    inventory,
  });
  function renderActions(account: AccountView) {
    if (data?.status !== "ok") return null;
    return (
      <AccountGatewayRowActions
        account={account}
        profiles={data.value.profiles}
        disabled={disabled}
        lifecycleActivities={lifecycleActivities}
        managementScope={managementScope}
        personal={personal}
        submit={submit}
        beginOAuth={beginOAuth}
        beginNative={beginNative}
        bind={(row) => bindingMutation.mutate(row)}
      />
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
  // Only a request still in progress holds the form: one waiting for the
  // provider, one just completed (it offers its own next step), or one this
  // view has just sent. An unconfirmed or declined request stays a status
  // line above the form, so a new connection can always be started.
  const activeState = activeNonce ? operationStates[activeNonce] : undefined;
  const formHeld =
    activeNonce !== null &&
    (activeState === "pending" ||
      activeState === "applied" ||
      (activeState === undefined && startedHere.includes(activeNonce)));
  const reportHeld = target?.setHeld;
  useEffect(() => {
    reportHeld?.(formHeld);
  }, [reportHeld, formHeld]);
  const shownNonces = nonces.filter(
    (nonce) => !connectOnly || nonce === activeNonce,
  );
  const availableAccountIds = new Set(
    data?.status === "ok"
      ? data.value.accounts.map((account) => account.connectionId)
      : [],
  );
  const shownInRow = (connectionId = "") =>
    !connectOnly && availableAccountIds.has(connectionId);
  const generalNonces = shownNonces.filter(
    (nonce) => !shownInRow(reconnectTargets[nonce]),
  );
  const renderOperation = (nonce: string) => (
    <OperationReadback
      key={nonce}
      context={context}
      scope={scope}
      nonce={nonce}
      startedAt={startTimes[nonce]}
      onState={reportState}
      dismiss={() => {
        dismiss(nonce);
        if (activeNonce === nonce) setActiveNonce(null);
      }}
      refresh={refresh}
      listFailed={page.isError || Boolean(failure)}
      deviceAuthorization={deviceHandoffs[nonce]}
      completionProvider={completionProviders[nonce]}
      beginContinuation={(intent) => beginOAuth(intent, nonce)}
      nativeContinuation={(submission) => beginNative(submission, nonce)}
      profiles={data?.status === "ok" ? data.value.profiles : []}
      accounts={data?.status === "ok" ? data.value.accounts : []}
      refreshExisting={disabled ? undefined : beginOAuth}
      submitExisting={disabled ? undefined : submit}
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
          (p) => p.connection?.nativeMethods || p.authKind === "oauth",
        )
      }
      api={api}
      managementScope={managementScope}
      addToWorkspace={
        attachWorkspaceId && connectWorkspaces[nonce] === attachWorkspaceId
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
  );
  const renderAccountStatus = (account: AccountView) => {
    if (!shownInRow(account.connectionId)) return null;
    const matching = shownNonces.filter(
      (nonce) => reconnectTargets[nonce] === account.connectionId,
    );
    return matching.length ? (
      <div
        className="col-span-full space-y-2 border-t border-cyan-200/10 pt-3"
        aria-label={`Connection status for ${account.label}`}
      >
        {matching.map(renderOperation)}
      </div>
    ) : null;
  };
  const statusSection = generalNonces.length ? (
    <div
      className={
        connectOnly
          ? formHeld
            ? "space-y-2"
            : "space-y-2 border-b border-cyan-200/10 pb-4"
          : "space-y-2 border-t border-cyan-200/10 pt-4"
      }
    >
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
      {generalNonces.map(renderOperation)}
    </div>
  ) : null;
  const fullToolbar = !connectOnly && !hideToolbar;
  // Refresh stays available whenever the list could not load.
  const showToolbar = fullToolbar || page.isError || Boolean(failure);
  return (
    <div className="space-y-4">
      {connectOnly ? statusSection : null}
      {connectOnly && !formHeld && enrollmentProfiles.length > 0 ? (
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
      ) : embedded && !formHeld && data?.status === "ok" ? (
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
      {connectOnly ? null : statusSection}
      {connectOnly ? null : renderAccounts ? (
        renderAccounts(
          data?.status === "ok" ? data.value.accounts : [],
          renderActions,
          renderAccountStatus,
        )
      ) : data?.status !== "ok" ? (
        <p role="status" className="text-sm text-slate-400">
          {statusText(data?.status ?? "unavailable", managementScope)}
        </p>
      ) : (
        <AccountGatewayOwnInventory
          accounts={data.value.accounts}
          personal={personal}
          lifecycleActivities={lifecycleActivities}
          bootstrap={bootstrap}
          limitsScope={limitsScope}
          context={context}
          client={client}
          workspaceId={workspaceId}
          removedByBootstrap={removedByBootstrap}
          pageFailed={page.isError}
          disabled={disabled}
          renderActions={renderActions}
          renderStatus={renderAccountStatus}
          detach={(row) => detachMutation.mutate(row)}
        />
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
