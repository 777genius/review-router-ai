"use client";

import { AccountConnectionWarning } from "./account-connection-warning";

import type { ReactNode } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { Button } from "@reviewrouter/ui";
import { refreshAccountLimits } from "../../adapters/outbound-http/account-limits-refresh-api";
import { AccountLimitsLine } from "../../features/limits/ui";
import type { accountLimitsScope } from "../../features/limits/public";
import {
  ChooseForReviewsLink,
  AccountIconActions,
  AccountMenuItem,
  bindingWorkspaceUse,
  WorkspaceUseLine,
  accountMenuItemClass,
} from "../../features/lifecycle/ui";
import {
  accountsCopy,
  connectionRowStatus,
  neverConnected,
} from "../../application/accounts-copy";
import type {
  AccountView,
  AccountsBootstrap,
} from "../../application/account-views";
import type { useAccountLifecycleActivities } from "../hooks/use-account-lifecycle-activities";
import { AccountMetadataLine } from "../../../account-metadata/ui";
import { ConnectionTableRow, ConnectionsTable } from "./connections-table";
import { AccountIdentity } from "./account-identity";
import { AccountStatusLine } from "./account-status-icon";

export function AccountGatewayOwnInventory({
  accounts,
  personal,
  lifecycleActivities,
  bootstrap,
  limitsScope,
  context,
  client,
  workspaceId,
  removedByBootstrap,
  pageFailed,
  disabled,
  renderActions,
  renderStatus,
  detach,
}: {
  readonly accounts: readonly AccountView[];
  readonly personal: boolean;
  readonly lifecycleActivities: ReturnType<
    typeof useAccountLifecycleActivities
  >;
  readonly bootstrap: AccountsBootstrap;
  readonly limitsScope: ReturnType<typeof accountLimitsScope>;
  readonly context: string;
  readonly client: QueryClient;
  readonly workspaceId: string | undefined;
  readonly removedByBootstrap: ReadonlySet<string>;
  readonly pageFailed: boolean;
  readonly disabled: boolean;
  readonly renderActions: (account: AccountView) => ReactNode;
  readonly renderStatus: (account: AccountView) => ReactNode;
  readonly detach: (account: AccountView) => void;
}): React.ReactElement {
  return !accounts.length ? (
    <p className="py-4 text-sm text-slate-400">
      {personal
        ? "No personal accounts on this page."
        : "No workspace accounts on this page."}
    </p>
  ) : (
    <ConnectionsTable
      label={personal ? "Personal connections" : "Workspace connections"}
    >
      {accounts.map((account) => (
        <ConnectionTableRow
          key={account.connectionId}
          label={account.label}
          account={
            <AccountIdentity
              label={account.label}
              profileLabel={account.profileLabel}
              provider={account.provider}
              authKind={account.authKind}
              nativeCredential={account.nativeCredential}
              connection={account.connection}
            />
          }
          details={
            <AccountMetadataLine
              metadata={
                lifecycleActivities.has(account.connectionId)
                  ? { status: "unknown", displayToken: "restricted" }
                  : account.metadata
              }
            />
          }
          limits={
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
          }
          status={
            <>
              <AccountStatusLine
                {...connectionRowStatus({
                  account,
                  // A failed reread keeps the previous rows on screen.
                  refreshFailed: pageFailed,
                  localAction: lifecycleActivities.get(account.connectionId),
                  pendingChange: account.binding?.fencePending,
                })}
              />
              <AccountConnectionWarning
                account={account}
                listed={accounts}
                unsettled={
                  pageFailed || lifecycleActivities.has(account.connectionId)
                }
              />
              {renderStatus(account)}
            </>
          }
          access={
            personal || neverConnected(account) ? null : (
              <WorkspaceUseLine use={bindingWorkspaceUse(account.binding)} />
            )
          }
          actions={
            <>
              {!personal &&
              account.binding?.state === "active" &&
              !account.binding.fencePending ? (
                <ChooseForReviewsLink compact workspaceId={workspaceId} />
              ) : null}
              <AccountIconActions>
                {renderActions(account)}
                {/* A host list (renderAccounts) owns removal from the
                workspace for its rows; only this own list offers it. */}
                {!personal && account.binding?.state === "active" ? (
                  <AccountMenuItem
                    iconAction={{ kind: "remove", label: accountsCopy.detach }}
                  >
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
                      onClick={() => detach(account)}
                    >
                      {accountsCopy.detach}
                    </Button>
                  </AccountMenuItem>
                ) : null}
              </AccountIconActions>
            </>
          }
        />
      ))}
    </ConnectionsTable>
  );
}
