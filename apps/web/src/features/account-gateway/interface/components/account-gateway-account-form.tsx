"use client";

import {
  apiKeyProviderForGatewayProfile,
  apiKeySetupHref,
  apiKeyStorageLabel,
  type ApiKeyStorage,
  type AccountProfileView,
} from "../../../provider-catalog/public";
import { useEffect, useRef, useState, useContext } from "react";
import { Button, Dialog, SelectField } from "@reviewrouter/ui";
import { ApiKeyStorageChoice } from "../../../provider-catalog/ui";
import { accountsCopy } from "../../application/accounts-copy";
import { useConnectTarget } from "./account-connect-target";
import {
  canonicalMimoBaseURL,
  mimoTokenPlanEndpoints,
  suggestedAccountLabel,
  subscriptionKeyURL,
} from "../../application/connection-options";
import type {
  AccountIntent,
  AccountView,
} from "../../application/account-views";
import {
  AccountMenuItem,
  accountMenuItemClass,
  useAccountMenuReturnFocus,
} from "../../features/lifecycle/ui";
import {
  ConnectWorkspaceContext,
  type ManagementScope,
} from "./account-gateway-connection-context";
import { inputClass } from "./account-gateway-control-presentation";

export function AccountForm({
  inline = false,
  account,
  accounts = [],
  mode = "connect",
  profiles,
  disabled,
  disabledReason,
  submit,
  managementScope = "workspace",
}: {
  inline?: boolean;
  account?: AccountView;
  accounts?: AccountView[];
  mode?: "connect" | "rename" | "reconnect";
  profiles: AccountProfileView[];
  disabled: boolean;
  disabledReason?: string | undefined;
  managementScope?: ManagementScope;
  submit(
    intent: Omit<AccountIntent, "nonce">,
    credential?: string,
  ): Promise<void>;
}) {
  const menuReturnFocus = useAccountMenuReturnFocus();
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState(
    account?.profileId ?? profiles[0]?.id ?? "",
  );
  const selected =
    profiles.find((p) => p.id === selectedId) ??
    (inline ? profiles[0] : undefined);
  const setup = useContext(ConnectWorkspaceContext);
  // Inside another flow the storage is already chosen there.
  const embedded = useConnectTarget() !== null;
  const apiKeyProvider = apiKeyProviderForGatewayProfile(selected);
  const [keyStorage, setKeyStorage] = useState<ApiKeyStorage>("reviewrouter");
  const githubIntent =
    apiKeyProvider && setup.workspaceId
      ? {
          provider: apiKeyProvider,
          storage: "github_secrets" as const,
          workspaceId: setup.workspaceId,
          repositoryIds: [],
        }
      : null;
  const keyURL = selected?.connection
    ? subscriptionKeyURL(selected.connection.provider)
    : undefined;
  const subscription = !!keyURL;
  const [labelValue, setLabelValue] = useState(
    account?.label ??
      suggestedAccountLabel(
        selected?.label ?? "Provider",
        accounts.map((candidate) => candidate.label),
      ),
  );
  const [automaticLabel, setAutomaticLabel] = useState(!account);
  const [manualURL, setManualURL] = useState(false);
  const [baseURL, setBaseURL] = useState(selected?.dedicatedBaseURL ?? "");
  const suggestion = (profile?: AccountProfileView) =>
    suggestedAccountLabel(
      profile?.label ?? "Provider",
      accounts.map((a) => a.label),
    );
  const activeProfileId = selected?.id;
  useEffect(() => {
    if (!inline || !activeProfileId || activeProfileId === selectedId) return;
    setSelectedId(activeProfileId);
    setKeyStorage("reviewrouter");
    setBaseURL(selected?.dedicatedBaseURL ?? "");
    setManualURL(false);
    if (automaticLabel) setLabelValue(suggestion(selected));
  }, [inline, activeProfileId, selectedId, selected, automaticLabel]);
  const needsMimoURL = mode === "connect" && selected?.label === "MiMo";
  const endpointValid =
    !needsMimoURL ||
    (Boolean(selected.dedicatedBaseURL) &&
      canonicalMimoBaseURL(baseURL) === selected.dedicatedBaseURL);
  const title =
    mode === "rename"
      ? accountsCopy.rename
      : mode === "reconnect"
        ? accountsCopy.reconnectKey
        : accountsCopy.connectKey;
  const credentialForm = useRef<HTMLFormElement>(null);
  const handleOpenChange = (next: boolean) => {
    if (!next) {
      const credential =
        credentialForm.current?.querySelector<HTMLInputElement>(
          'input[name="credential"]',
        );
      if (credential) credential.value = "";
    }
    if (next && mode !== "connect") setLabelValue(account?.label ?? "");
    if (next && mode === "connect") {
      const profile = profiles[0];
      setSelectedId(profile?.id ?? "");
      setKeyStorage("reviewrouter");
      setBaseURL(profile?.dedicatedBaseURL ?? "");
      setManualURL(false);
      setAutomaticLabel(true);
      setLabelValue(suggestion(profile));
    }
    setOpen(next);
  };

  const fields = (
    <form
      ref={credentialForm}
      className="mt-4 grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        if (mode === "connect" && keyStorage === "github_secrets") return;
        const values = new FormData(form);
        const credential =
          mode === "rename"
            ? undefined
            : String(values.get("credential") ?? "");
        const intent: Omit<AccountIntent, "nonce"> = account
          ? {
              kind: mode,
              connectionId: account.connectionId,
              gatewayRevision: account.gatewayRevision,
              mirrorRevision: account.mirrorRevision,
              ...(mode === "rename"
                ? { label: String(values.get("label") ?? "") }
                : {}),
            }
          : {
              kind: "connect",
              profileId: String(values.get("profileId") ?? ""),
              label:
                String(values.get("label") ?? "").trim() ||
                suggestion(selected),
              ...(needsMimoURL ? { baseURL } : {}),
            };
        form.reset();
        values.delete("credential");
        setOpen(false);
        void submit(intent, credential);
      }}
    >
      {mode === "connect" && !inline ? (
        <SelectField
          name="profileId"
          label="Provider profile"
          value={selectedId}
          onValueChange={(value) => {
            const profile = profiles.find((p) => p.id === value);
            const credential =
              credentialForm.current?.querySelector<HTMLInputElement>(
                'input[name="credential"]',
              );
            if (credential) credential.value = "";
            setSelectedId(value);
            setKeyStorage("reviewrouter");
            setBaseURL(profile?.dedicatedBaseURL ?? "");
            setManualURL(false);
            if (automaticLabel) setLabelValue(suggestion(profile));
          }}
          options={profiles.map((p) => ({
            value: p.id,
            label: p.label,
            ...(p.connection?.planLabel
              ? { description: p.connection.planLabel }
              : {}),
          }))}
        />
      ) : null}
      {inline ? (
        <input type="hidden" name="profileId" value={profiles[0]?.id ?? ""} />
      ) : null}
      {apiKeyProvider && mode === "connect" && !embedded ? (
        <ApiKeyStorageChoice
          value={keyStorage}
          disabled={disabled}
          githubUnavailable={
            setup.workspaceId
              ? undefined
              : "Choose a workspace to set up GitHub Secrets."
          }
          onValueChange={(next) => {
            const credential =
              credentialForm.current?.querySelector<HTMLInputElement>(
                'input[name="credential"]',
              );
            if (credential) credential.value = "";
            setKeyStorage(next);
          }}
        />
      ) : null}
      {apiKeyProvider && mode === "reconnect" ? (
        <div className="grid gap-1 text-sm text-slate-300">
          <p>Key storage: {apiKeyStorageLabel("gateway_binding")}</p>
          <p className="text-xs text-slate-400">
            To change key storage, add a new provider.
          </p>
          {githubIntent ? (
            <a
              className="w-fit text-cyan-200 underline"
              href={apiKeySetupHref("providers", githubIntent)}
              onClick={() => {
                credentialForm.current?.reset();
                setOpen(false);
              }}
            >
              Add with different storage
            </a>
          ) : null}
        </div>
      ) : null}
      {mode === "connect" && keyStorage === "github_secrets" && githubIntent ? (
        <a
          className="w-fit font-semibold text-cyan-200 underline"
          href={apiKeySetupHref("providers", githubIntent)}
          onClick={() => {
            credentialForm.current?.reset();
            setOpen(false);
          }}
        >
          Continue to provider setup
        </a>
      ) : (
        <>
          {needsMimoURL ? (
            <>
              <SelectField
                key={selectedId}
                name="endpointPreset"
                label="Dedicated Base URL"
                defaultValue={selected.dedicatedBaseURL ?? "manual"}
                options={[
                  ...mimoTokenPlanEndpoints.map((endpoint) => ({
                    value: endpoint.baseURL,
                    label: endpoint.label,
                    description:
                      endpoint.baseURL === selected.dedicatedBaseURL
                        ? endpoint.baseURL
                        : "Not available here yet",
                    disabled: endpoint.baseURL !== selected.dedicatedBaseURL,
                  })),
                  { value: "manual", label: "Enter URL manually" },
                ]}
                onValueChange={(value) => {
                  setManualURL(value === "manual");
                  if (value !== "manual") setBaseURL(value);
                }}
              />
              {manualURL ? (
                <label className="grid gap-2 text-sm">
                  Base URL from your Token Plan
                  <input
                    className={inputClass}
                    type="url"
                    value={baseURL}
                    onChange={(event) => setBaseURL(event.target.value)}
                    maxLength={2048}
                    required
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
              ) : null}
              <p className="text-xs text-slate-400">
                Copy your dedicated API key and OpenAI Base URL from your{" "}
                <a
                  className="underline"
                  href="https://platform.xiaomimimo.com/console/plan-manage"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  MiMo Token Plan
                </a>
                . Token Plan and pay-as-you-go keys use different endpoints.
                {!selected.dedicatedBaseURL
                  ? " URL setup is not available here yet."
                  : !endpointValid
                    ? " Use the enabled regional URL; other regions are not available here yet."
                    : ""}
              </p>
            </>
          ) : null}
          {mode !== "reconnect" ? (
            <label className="grid gap-2 text-sm">
              Connection name{mode === "connect" ? " (optional)" : ""}
              <input
                className={inputClass}
                name="label"
                required={mode === "rename"}
                maxLength={120}
                value={labelValue}
                placeholder={suggestion(selected)}
                onChange={(event) => {
                  setLabelValue(event.target.value);
                  setAutomaticLabel(!event.target.value.trim());
                }}
              />
            </label>
          ) : null}
          {mode !== "rename" ? (
            <label className="grid gap-2 text-sm">
              <span className="flex items-center justify-between gap-3">
                {subscription ? "Subscription key" : "API key"}
                {keyURL ? (
                  <a
                    className="text-xs text-cyan-200 underline"
                    href={keyURL}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Get key
                  </a>
                ) : null}
              </span>
              <input
                className={inputClass}
                name="credential"
                type="password"
                required
                maxLength={16384}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
          ) : null}
          {mode !== "rename" && subscription ? (
            <p className="text-xs text-slate-400">
              {selected?.connection?.provider === "kimi"
                ? "Use your Kimi Code key."
                : "Use your subscription key."}
            </p>
          ) : null}
          <Button type="submit" disabled={disabled || !endpointValid}>
            {mode === "connect" ? "Connect account" : "Confirm"}
          </Button>
        </>
      )}
    </form>
  );
  if (inline) return fields;
  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <AccountMenuItem
        iconAction={
          mode === "rename"
            ? { kind: "rename", label: title }
            : mode === "reconnect"
              ? { kind: "reconnect", label: title }
              : undefined
        }
      >
        <Button
          variant="ghost"
          size="sm"
          className={accountMenuItemClass}
          disabled={disabled}
          title={disabled ? disabledReason : undefined}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => handleOpenChange(true)}
        >
          {title}
        </Button>
      </AccountMenuItem>
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup finalFocus={menuReturnFocus}>
          <Dialog.Title>
            {title}
            {account ? ` · ${account.label}` : ""}
          </Dialog.Title>
          <Dialog.Description>
            {mode === "rename"
              ? "Update the friendly account label."
              : "Connect your provider account with an API key. The key is saved securely and cannot be viewed here."}
            {managementScope === "personal"
              ? mode === "reconnect"
                ? " This updates your same personal connection for all its authorized uses. Old review access will be invalidated."
                : " The canonical name is visible in every organization where you explicitly share this account."
              : ""}
          </Dialog.Description>
          {fields}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
