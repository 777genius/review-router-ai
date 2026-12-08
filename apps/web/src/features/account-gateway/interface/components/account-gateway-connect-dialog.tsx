"use client";

import {
  OAuthForm,
  type OAuthFormIntent,
  NativeConnectionForm,
  type NativeConnectionSubmission,
} from "../../features/native/ui";
import {
  getSetupProvider,
  setupProviderForGatewayProfile,
  type AccountProfileView,
} from "../../../provider-catalog/public";
import { useRef, useState, useContext } from "react";
import { Button, Dialog, SelectField } from "@reviewrouter/ui";
import { Plus } from "lucide-react";
import { accountsCopy } from "../../application/accounts-copy";
import { useConnectTarget } from "./account-connect-target";
import { dashboardPath } from "../../../dashboard-navigation/public";
import { AccountProviderLogo } from "./account-identity";
import type {
  AccountIntent,
  AccountView,
} from "../../application/account-views";
import {
  ConnectWorkspaceContext,
  type ManagementScope,
} from "./account-gateway-connection-context";
import { AccountForm } from "./account-gateway-account-form";

/** One provider-first entry point; operation progress stays with the controller. */
export function ConnectAccountDialog({
  profiles,
  accounts,
  disabled,
  managementScope,
  addsToWorkspace = false,
  begin,
  beginNative,
  submit,
}: Parameters<typeof ConnectionForm>[0] & {
  addsToWorkspace?: boolean;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger
        render={<Button variant="outline" size="sm" disabled={disabled} />}
      >
        <Plus aria-hidden="true" className="size-4" />
        {managementScope === "personal"
          ? accountsCopy.connect
          : accountsCopy.add}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup>
          <Dialog.CloseButton label="Close connect account" />
          <Dialog.Title>Connect a provider</Dialog.Title>
          <Dialog.Description>
            Choose a provider, then connect its account or credential.
            {managementScope === "personal"
              ? addsToWorkspace
                ? " This connection belongs to you. It is added to this workspace if you are a workspace owner or admin."
                : " This connection belongs to you. You choose which workspaces can use it."
              : " This connection belongs to this workspace."}
          </Dialog.Description>
          {open ? (
            <ConnectionForm
              profiles={profiles}
              accounts={accounts}
              disabled={disabled}
              managementScope={managementScope}
              begin={(intent) => {
                setOpen(false);
                return begin(intent);
              }}
              beginNative={(submission) => {
                setOpen(false);
                return beginNative(submission);
              }}
              submit={(intent, credential) => {
                setOpen(false);
                return submit(intent, credential);
              }}
            />
          ) : null}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ConnectionForm({
  profiles,
  accounts,
  disabled,
  managementScope,
  begin,
  beginNative,
  submit,
}: {
  profiles: AccountProfileView[];
  accounts: AccountView[];
  disabled: boolean;
  managementScope: ManagementScope;
  begin(intent: OAuthFormIntent): Promise<void>;
  beginNative(submission: NativeConnectionSubmission): Promise<void>;
  submit(
    intent: Omit<AccountIntent, "nonce">,
    credential?: string,
  ): Promise<void>;
}) {
  const ordered = [...profiles].sort(
    (a, b) => Number(b.authKind === "oauth") - Number(a.authKind === "oauth"),
  );
  const setup = useContext(ConnectWorkspaceContext);
  const [profileId, setProfileId] = useState(ordered[0]?.id ?? "");
  const profile = profiles.find((row) => row.id === profileId);
  const formContainer = useRef<HTMLDivElement>(null);
  const target = useConnectTarget();
  // The host already chose the provider; a second choice would only repeat it.
  const chooseProfile = !target || profiles.length > 1;
  // Only when the host has none: an active one of the user's own is not in
  // this workspace yet, and adding it beats a duplicate sign-in.
  const existing = target?.empty
    ? accounts.find(
        (account) =>
          account.state === "active" &&
          profiles.some((row) => row.id === account.profileId),
      )
    : undefined;
  return (
    <div ref={formContainer} className="space-y-4">
      {existing ? (
        <p className="text-sm text-slate-300">
          You already have {existing.label}.{" "}
          {setup.workspaceId ? (
            <a
              className="font-semibold text-cyan-200 underline"
              href={`${dashboardPath({ section: "setup", workspace: setup.workspaceId })}#your-accounts`}
            >
              Add it to this workspace in Connections
            </a>
          ) : (
            "Add it to this workspace in Connections"
          )}
          , or connect another one below.
        </p>
      ) : null}
      {!chooseProfile ? null : (
        <SelectField
          name="connectionProvider"
          label={
            <span className="flex items-center gap-2">
              <AccountProviderLogo
                connection={profile?.connection}
                provider={profile?.provider}
              />
              Provider
            </span>
          }
          value={profileId}
          onValueChange={(id) => {
            const credential =
              formContainer.current?.querySelector<HTMLInputElement>(
                'input[name="credential"]',
              );
            if (credential) credential.value = "";
            setProfileId(id);
          }}
          options={ordered.map((row) => ({
            value: row.id,
            label: row.connection?.nativeMethods
              ? (row.connection.providerLabel ?? row.label)
              : setupProviderForGatewayProfile(row)
                ? getSetupProvider(setupProviderForGatewayProfile(row)!).label
                : row.label,
            icon: (
              <AccountProviderLogo
                connection={row.connection}
                provider={row.provider}
              />
            ),
            description:
              (row.connection?.nativeMethods
                ? [row.connection.planLabel, row.connection.regionLabel]
                    .filter(Boolean)
                    .join(" · ")
                : row.connection?.planLabel) ??
              (row.authKind === "oauth" ? "Sign in" : "API key"),
          }))}
        />
      )}
      {profile?.connection?.nativeMethods ? (
        <NativeConnectionForm
          key={profile.id}
          profile={profile}
          accounts={accounts}
          inline
          disabled={disabled}
          begin={beginNative}
        />
      ) : profile?.authKind === "oauth" ? (
        <OAuthForm
          key={profile.id}
          inline
          accounts={accounts}
          profiles={[profile]}
          disabled={disabled}
          managementScope={managementScope}
          begin={begin}
          submit={submit}
        />
      ) : profile ? (
        <AccountForm
          inline
          accounts={accounts}
          profiles={[profile]}
          disabled={disabled}
          managementScope={managementScope}
          submit={submit}
        />
      ) : null}
    </div>
  );
}
