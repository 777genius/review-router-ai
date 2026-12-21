"use client";

import type { ReactNode } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { Button } from "@reviewrouter/ui";
import { refreshAccountLimits } from "../../adapters/outbound-http/account-limits-refresh-api";
import { AccountLimitsLine } from "../../features/limits/ui";
import type { accountLimitsScope } from "../../features/limits/public";
import {
  ChooseForReviewsLink,
  bindingWorkspaceUse,
  WorkspaceUseLine,
  accountMenuItemClass,
} from "../../features/lifecycle/ui";
import {
  accountsCopy,
  connectionRowStatus,
} from "../../application/accounts-copy";
import type {
  AccountView,
  AccountsBootstrap,
} from "../../application/account-views";
import type { useAccountLifecycleActivities } from "../hooks/use-account-lifecycle-activities";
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
  return (
    <div className="divide-y divide-cyan-200/10">
      {!accounts.length ? (
        <p className="py-4 text-sm text-slate-400">
          {personal
            ? "No personal accounts on this page."
            : "No workspace accounts on this page."}
        </p>
      ) : null}
      {accounts.map((account) => (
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
                  refreshFailed: pageFailed,
                  localAction: lifecycleActivities.get(account.connectionId),
                  pendingChange: account.binding?.fencePending,
                })}
              />
              {personal ? null : (
                <WorkspaceUseLine use={bindingWorkspaceUse(account.binding)} />
              )}
            </div>
            {account.state === "quarantined" ? (
              <p className="mt-1 text-xs text-slate-400">
                {account.authKind === "oauth"
                  ? "Sign-in could not be confirmed. If this login is already connected, refresh that existing connection instead. Check the connection status before trying again."
                  : "Connection could not be confirmed. Check its status before trying again."}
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
                onClick={() => detach(account)}
              >
                {accountsCopy.detach}
              </Button>
            ) : null}
          </div>
          {renderStatus(account)}
        </div>
      ))}
    </div>
  );
}
