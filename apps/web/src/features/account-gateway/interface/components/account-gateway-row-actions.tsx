"use client";

import { Button } from "@reviewrouter/ui";
import {
  OAuthForm,
  NativeConnectionForm,
  type OAuthFormIntent,
  type NativeConnectionSubmission,
} from "../../features/native/ui";
import type { AccountProfileView } from "../../../provider-catalog/public";
import type {
  AccountIntent,
  AccountView,
} from "../../application/account-views";
import {
  AccountMenuItem,
  accountMenuItemClass,
} from "../../features/lifecycle/ui";
import type { useAccountLifecycleActivities } from "../hooks/use-account-lifecycle-activities";
import { AccountForm } from "./account-gateway-account-form";
import type { ManagementScope } from "./account-gateway-connection-context";

export function AccountGatewayRowActions({
  account,
  profiles,
  disabled,
  lifecycleActivities,
  managementScope,
  personal,
  submit,
  beginOAuth,
  beginNative,
  bind,
}: {
  readonly account: AccountView;
  readonly profiles: AccountProfileView[];
  readonly disabled: boolean;
  readonly lifecycleActivities: ReturnType<
    typeof useAccountLifecycleActivities
  >;
  readonly managementScope: ManagementScope;
  readonly personal: boolean;
  readonly submit: (
    intent: Omit<AccountIntent, "nonce">,
    credential?: string,
  ) => Promise<void>;
  readonly beginOAuth: (intent: OAuthFormIntent) => Promise<void>;
  readonly beginNative: (
    submission: NativeConnectionSubmission,
  ) => Promise<void>;
  readonly bind: (account: AccountView) => void;
}): React.ReactElement {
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
          profiles={profiles}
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
      profiles.find((p) => p.id === account.profileId)
        ?.canReconnect ? (
        <AccountForm
          account={account}
          mode="reconnect"
          profiles={profiles}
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
      profiles.find((p) => p.id === account.profileId)
        ?.canReconnect ? (
        <OAuthForm
          account={account}
          profiles={profiles.filter(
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
      profiles.find((p) => p.id === account.profileId)
        ?.canReconnect ? (
        <NativeConnectionForm
          profile={
            profiles.find((p) => p.id === account.profileId)!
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
            onClick={() => bind(account)}
          >
            Add to this workspace
          </Button>
        </AccountMenuItem>
      ) : null}
    </>
  );
}
