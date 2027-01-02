"use client";

import {
  useContext,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import type { QueryClient } from "@tanstack/react-query";
import { Button, Checkbox } from "@reviewrouter/ui";
import { refreshAccountLimits } from "../../adapters/outbound-http/account-limits-refresh-api";
import { accountLifecycleApi } from "../../adapters/outbound-http/account-lifecycle-api";
import {
  AccountLimitsLine,
  AccountLimitsReadContext,
} from "../../features/limits/ui";
import { accountLimitsScope } from "../../features/limits/public";
import {
  AccountActionsMenu,
  AccountIconActions,
  AccountLifecycleControls,
  OwnConnectionIdsContext,
  ownConnectionWorkspaceUse,
  overviewOwnRows,
  useCachedAccountsOverview,
  WorkspaceUseLine,
  ChooseForReviewsLink,
} from "../../features/lifecycle/ui";
import type { useAccountLifecycleActivities } from "../hooks/use-account-lifecycle-activities";
import { AccountIdentity } from "./account-identity";
import { AccountConnectionWarning } from "./account-connection-warning";
import { AccountMetadataLine } from "../../../account-metadata/ui";
import {
  ConnectionTableRow,
  ConnectionsTable,
  ConnectionsTableViewport,
} from "./connections-table";
import {
  accountsCopy,
  neverConnected,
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
import type {
  OwnAccountGrant,
  PersonalAccessSummary,
  PersonalAccountsApi,
  PersonalAccountsBootstrap,
  PersonalAccountsResult,
  PersonalShareOrganization,
  PersonalSource,
  PersonalSourcePage,
} from "../../application/personal-accounts";
import type { PairContext } from "../state/personal-account-state";
import { errorText } from "../../application/personal-account-receipt";
import { AccessSummaryChips } from "./personal-account-access-chips";
import { ShareDialog } from "./personal-account-share-dialog";
import { WorkspaceAccess } from "./personal-account-workspace-access";
import { OperationStatus } from "./personal-account-operation-status";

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

type SelectedSource = Pick<PersonalSource, "sourceId" | "metadataRevision">;

export function PersonalAccountAccessView({
  bootstrap,
  api,
  client,
  currentWorkspaceId,
  currentWorkspace,
  workspaceList,
  managementRows,
  managementActions,
  managementStatus,
  lifecycleActivities,
  selected,
  setSelected,
  resolvedNonces,
  nonces,
  storageReady,
  busy,
  message,
  sourceMessages,
  pairs,
  sources,
  sourceRows,
  sourceFailure,
  summaryBySource,
  share,
  revoke,
  refresh,
  refreshFromRead,
  markResolved,
  dismiss,
}: {
  readonly bootstrap: PersonalAccountsBootstrap;
  readonly api: PersonalAccountsApi;
  readonly client: QueryClient;
  readonly currentWorkspaceId: string | undefined;
  readonly currentWorkspace: string;
  readonly workspaceList: PersonalWorkspaceList | undefined;
  readonly managementRows: readonly AccountView[];
  readonly managementActions: ((account: AccountView) => ReactNode) | undefined;
  readonly managementStatus: ((account: AccountView) => ReactNode) | undefined;
  readonly lifecycleActivities: ReturnType<
    typeof useAccountLifecycleActivities
  >;
  readonly selected: readonly SelectedSource[];
  readonly setSelected: Dispatch<SetStateAction<readonly SelectedSource[]>>;
  readonly resolvedNonces: ReadonlySet<string>;
  readonly nonces: readonly string[];
  readonly storageReady: boolean;
  readonly busy: boolean;
  readonly message: string;
  readonly sourceMessages: Readonly<Record<string, string>>;
  readonly pairs: Readonly<Record<string, PairContext & { viewKey: string }>>;
  readonly sources: {
    readonly isFetching: boolean;
    readonly isError: boolean;
    readonly hasNextPage: boolean;
    readonly isFetchingNextPage: boolean;
    fetchNextPage(): Promise<unknown>;
  };
  readonly sourceRows: readonly PersonalSource[];
  readonly sourceFailure:
    | PersonalAccountsResult<PersonalSourcePage>
    | undefined;
  readonly summaryBySource: ReadonlyMap<string, PersonalAccessSummary>;
  readonly share: (
    targets: readonly Pick<
      PersonalShareOrganization,
      "workspaceId" | "predecessors"
    >[],
    choices?: readonly SelectedSource[],
  ) => Promise<void>;
  readonly revoke: (
    source: PersonalSource,
    grant: OwnAccountGrant,
  ) => Promise<void>;
  readonly refresh: () => Promise<void>;
  readonly refreshFromRead: (nonce: string) => Promise<void>;
  readonly markResolved: (nonce: string, resolved: boolean) => void;
  readonly dismiss: (nonce: string) => void;
}) {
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
  const [bulk, setBulk] = useState(false);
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
      <ConnectionsTableViewport label="Connection accounts">
        {!inventory.length && !sourceFailure && !sources.isError && !listing ? (
          <p className="py-4 text-sm text-slate-400">
            No personal accounts on the loaded pages.
          </p>
        ) : null}
        {inventory.length ? (
          <ConnectionsTable label="Personal connections">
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
              const notConnected = Boolean(account && neverConnected(account));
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
                <ConnectionTableRow
                  key={id}
                  label={label}
                  account={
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
                            }
                          : {})}
                      />
                    </div>
                  }
                  details={
                    <AccountMetadataLine
                      metadata={
                        lifecycleActivities.has(id)
                          ? { status: "unknown", displayToken: "restricted" }
                          : account?.metadata
                      }
                    />
                  }
                  limits={
                    <>
                      {usedRow ? (
                        <AccountUsageLine usage={usedRow.usage} />
                      ) : null}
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
                        expectedStatus={
                          limitsContext?.projections?.get(id)?.status
                        }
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
                    </>
                  }
                  status={
                    <>
                      <AccountStatusLine {...status} />
                      <AccountConnectionWarning
                        account={account}
                        listed={managementRows}
                        unsettled={
                          sources.isError || lifecycleActivities.has(id)
                        }
                      />
                      {source?.state === "disabled" ||
                      account?.state === "tombstoned" ? (
                        <p className="mt-2 text-xs text-slate-400">
                          Retired accounts cannot reconnect. Connect a new
                          account instead. Credential cleanup is not confirmed.
                        </p>
                      ) : null}
                      {!source ? (
                        <p className="mt-2 text-sm text-slate-400">
                          Workspace access unavailable on the loaded source
                          pages.
                        </p>
                      ) : null}
                      {account ? managementStatus?.(account) : null}
                    </>
                  }
                  access={
                    <>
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

                      {listing && !notConnected ? (
                        <WorkspaceUseLine use={use} />
                      ) : null}
                      {listing &&
                      !notConnected &&
                      use === "not_added" &&
                      !listing.canAddHere ? (
                        <span className="mt-1 block text-xs text-slate-400">
                          {accountsCopy.addHereAdminsOnly}
                        </span>
                      ) : null}
                    </>
                  }
                  actions={
                    <>
                      {usedRow?.readiness === "ready" &&
                      usedRow.binding?.state === "active" &&
                      !usedRow.binding.fencePending &&
                      !lifecycleActivities.has(id) ? (
                        <ChooseForReviewsLink
                          compact
                          workspaceId={currentWorkspaceId}
                        />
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
                          currentWorkspace={
                            currentWorkspaceId ?? currentWorkspace
                          }
                          addToWorkspace={addHere}
                          message={sourceMessages[source.sourceId]}
                        />
                      ) : null}
                      {account ? (
                        <AccountIconActions>
                          {managementActions?.(account)}
                          <AccountActionsMenu label={label}>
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
                        </AccountIconActions>
                      ) : null}
                    </>
                  }
                />
              );
            })}
          </ConnectionsTable>
        ) : null}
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
      </ConnectionsTableViewport>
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
              dismiss={() => dismiss(nonce)}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
