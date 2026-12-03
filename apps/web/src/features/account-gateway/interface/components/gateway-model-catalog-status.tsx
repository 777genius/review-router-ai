"use client";

import { useState } from "react";
import type {
  AccountProfileView,
  AccountView,
} from "../../adapters/server/account-gateway-accounts";
import { accountModelCatalogOutOfDate } from "../../application/account-model-catalog-freshness";
import { useAgeClock } from "../../features/limits/interface/components/account-limits-line";
import { StatusLine, updatedAgo } from "./status-line";
import { AccountMetadataLine } from "../../../account-metadata/interface/components/account-metadata-line";
import type { GatewayModelAccountsRefresh } from "./gateway-model-account-options";
import {
  publicCatalogRefreshFailed,
  type ProviderModelCatalogState,
} from "./provider-model-catalog";

type CatalogStatusProps = {
  account: AccountView | undefined;
  /** The profile whose models the picker offers for this account. */
  profile:
    | (Pick<AccountProfileView, "id" | "protocol"> &
        Partial<Pick<AccountProfileView, "authKind" | "connection">>)
    | undefined;
  /** The accounts read that owns this binding's model list. */
  accounts: GatewayModelAccountsRefresh;
  bindingId: string;
  /**
   * Public metadata for the same provider. It shares this status and button,
   * so a Gateway selection never shows a second, contradicting catalog line.
   * The button stays available for it even when the account cannot list
   * models itself.
   */
  publicCatalog?: ProviderModelCatalogState | null;
};

/** Native facts and discovery state belong to the selected binding. */
export function GatewayModelCatalogStatus(props: CatalogStatusProps) {
  return (
    <CatalogStatus
      key={JSON.stringify([
        props.account?.connectionId,
        props.account?.binding?.id,
      ])}
      {...props}
    />
  );
}

/**
 * The account's model list keeps itself current (see `accountReadSchedule`),
 * so this line only reports it. "Try again" appears when an update failed;
 * the small refresh next to "Updated ..." stays as a secondary control.
 */
function CatalogStatus({
  account,
  profile,
  accounts: { bindingLoading, canRefresh, refreshModels },
  bindingId,
  publicCatalog,
}: CatalogStatusProps) {
  const [refreshing, setRefreshing] = useState(false);
  const now = useAgeClock();
  const catalog = account?.modelCatalog;
  const busy = bindingLoading(bindingId) || refreshing;
  // A configured profile list is not account discovery. In particular, a
  // refreshable client adapter alone does not establish upstream support.
  const refreshSupported =
    canRefresh &&
    account?.binding &&
    catalog &&
    catalog.status !== "unsupported";
  // Without an account or its profile there is no model list to report.
  if (!account && !profile) return null;
  const outOfDate = accountModelCatalogOutOfDate(profile, catalog);
  const [message, action]: [string, "retry" | "refresh" | null] = outOfDate
    ? busy
      ? [
          catalog?.status === "snapshot"
            ? "The model list for this account is out of date. Updating it now…"
            : "Updating the model list for this account…",
          null,
        ]
      : [
          !account
            ? "Could not reach this account to update its model list."
            : catalog?.status === "snapshot"
              ? "The model list for this account is out of date."
              : catalog?.status === "unavailable"
                ? "The provider did not send a model list for this account."
                : "Could not update the model list for this account.",
          canRefresh ? "retry" : null,
        ]
    : busy && catalog?.status !== "snapshot"
      ? ["Loading model choices…", null]
      : catalog?.status === "snapshot"
        ? [
            `${catalog.models.length === 0 ? "This account lists no models right now. " : ""}Model list updated ${catalog.fetchedAt ? updatedAgo(catalog.fetchedAt, now) : "recently"}.`,
            "refresh",
          ]
        : catalog?.status === "unsupported"
          ? [
              "Account model discovery is not supported for this connection.",
              "refresh",
            ]
          : catalog
            ? [
                `Could not load account models. ${catalog.models.length ? "Showing configured profile choices. " : ""}Your saved selection is unchanged.`,
                "retry",
              ]
            : [
                "Models from the connected profile. Account-specific discovery is not offered.",
                "refresh",
              ];
  const refreshAccount = Boolean(refreshSupported || (outOfDate && canRefresh));
  const showAction =
    action === "retry"
      ? refreshAccount || Boolean(publicCatalog)
      : action === "refresh" && (refreshSupported || Boolean(publicCatalog));
  async function refresh() {
    setRefreshing(true);
    // Each refresh reports its own failure through its query data.
    await Promise.allSettled([
      refreshAccount ? refreshModels(bindingId) : undefined,
      publicCatalog?.refresh(),
    ]);
    setRefreshing(false);
  }
  return (
    <div className="grid gap-1 text-xs text-slate-400">
      <AccountMetadataLine metadata={account?.metadata} />
      <StatusLine
        message={message}
        title={
          catalog?.status === "snapshot" && catalog.fetchedAt
            ? new Date(catalog.fetchedAt).toLocaleString()
            : undefined
        }
        busy={busy}
        {...(!showAction
          ? {}
          : action === "retry"
            ? { onRetry: () => void refresh() }
            : { onRefreshModels: () => void refresh() })}
      />
      {publicCatalog && publicCatalogRefreshFailed(publicCatalog) ? (
        <p role="status">
          Could not update public model metadata. Showing saved model choices.
        </p>
      ) : null}
    </div>
  );
}
