"use client";

import { useState } from "react";
import {
  providerKindForAuthMode,
  type ReviewModelOption,
} from "@reviewrouter/features-review-providers";
import {
  Button,
  DialogBackdrop,
  DialogCloseButton,
  DialogDescription,
  DialogPopup,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
  TextField,
} from "@reviewrouter/ui";
import type {
  ProviderListDecision,
  ProviderListRow,
} from "../../application/provider-list-model";
import {
  apiKeySetupHref,
  apiKeyStorageLabel,
  setupProviders,
  setupProviderForDirectAuthMode,
  setupProviderForGatewayProfile,
} from "../../../provider-catalog/public";
import { gatewayProviderModelOptions } from "../../application/provider-model-options";
import { getGatewaySetupAccounts } from "../../application/dashboard-provider-setup-readiness";
import { dashboardErrorText } from "../../../dashboard-mutations/public";
import {
  useGatewayModelAccounts,
  GatewayModelCatalogStatus,
  GatewayConnectionTest,
  ProviderModelCatalogStatus,
  useProviderModelCatalogs,
} from "../../../account-gateway/ui";
import { ProviderModelPicker } from "./provider-model-fields";
import {
  updateProviderProfile,
  useProviderSetupCompletion,
} from "../../adapters/outbound-http/provider-setup-api";
import type {
  AccountsPage,
  AccountsResult,
  GatewayAgentProfileOption,
} from "../../../account-gateway/public";
import {
  providerSourceText,
  editImpactText,
  profileActionErrorText,
} from "../../application/provider-list-copy";

export type DialogContext = Readonly<{
  workspaceId: string;
  mutationsEnabled: boolean;
  modelOptions: readonly ReviewModelOption[];
  gatewayAccounts: AccountsResult<AccountsPage> | undefined;
  agentProfileOptions: readonly GatewayAgentProfileOption[];
}>;

export function ProviderProfileEditDialog({
  row,
  dialog,
  decision,
}: {
  readonly row: ProviderListRow;
  readonly dialog: DialogContext;
  readonly decision: ProviderListDecision;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        if (!next && pending) return;
        setOpen(next);
      }}
    >
      <DialogTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-9 rounded-lg px-3"
            disabled={!decision.allowed}
          />
        }
      >
        Edit
      </DialogTrigger>
      <DialogPortal>
        <DialogBackdrop />
        <DialogPopup className="w-[min(96vw,36rem)] p-0">
          <DialogCloseButton label="Close provider edit" disabled={pending} />
          {open ? (
            <ProviderProfileEditForm
              row={row}
              dialog={dialog}
              onPendingChange={setPending}
              onDone={() => setOpen(false)}
            />
          ) : null}
        </DialogPopup>
      </DialogPortal>
    </DialogRoot>
  );
}

function ProviderProfileEditForm({
  row,
  dialog,
  onPendingChange,
  onDone,
}: {
  readonly row: ProviderListRow;
  readonly dialog: DialogContext;
  readonly onPendingChange: (pending: boolean) => void;
  readonly onDone: () => void;
}): React.ReactElement {
  const [label, setLabel] = useState(row.label);
  const [model, setModel] = useState(row.model);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const completion = useProviderSetupCompletion(dialog.workspaceId);
  const gateway = row.credentialKind === "gateway_binding";
  const gatewayOptions = useGatewayModelAccounts(
    dialog.gatewayAccounts,
    gateway && row.gatewayBindingId ? [row.gatewayBindingId] : [],
  );
  const catalogs = useProviderModelCatalogs(dialog.modelOptions);
  const gatewayAccount = getGatewaySetupAccounts(gatewayOptions.accounts).find(
    (account) => account.binding?.id === row.gatewayBindingId,
  );
  const gatewayProfile =
    gatewayOptions.profileFor(gatewayAccount) ??
    (gatewayOptions.accounts?.status === "ok"
      ? gatewayOptions.accounts.value.profiles.find(
          (profile) => profile.id === row.gatewayProfileRef,
        )
      : undefined);
  const replacementProvider = gateway
    ? setupProviderForGatewayProfile(gatewayProfile)
    : setupProviderForDirectAuthMode(row.authMode);
  const directProvider = setupProviders.find(
    (provider) => provider.id === replacementProvider,
  );
  const catalogProvider = replacementProvider
    ? directProvider?.publicCatalogProvider
    : providerKindForAuthMode(row.authMode);
  const listStatus = catalogProvider ? catalogs.status(catalogProvider) : null;
  const publicModelOptions = catalogProvider
    ? catalogs.optionsFor(catalogProvider, true, {
        allowRoutingModels: gateway,
      })
    : [];
  const modelOptions: readonly ReviewModelOption[] = gateway
    ? gatewayProviderModelOptions(publicModelOptions, gatewayProfile, {
        catalog: gatewayAccount?.modelCatalog,
        requiresTools: true,
      })
    : publicModelOptions;
  const trimmedLabel = label.trim();
  const trimmedModel = model.trim();
  const changes = {
    ...(trimmedLabel !== row.label ? { label: trimmedLabel } : {}),
    ...(trimmedModel !== row.model ? { model: trimmedModel } : {}),
  };
  const canSave =
    !pending &&
    trimmedLabel.length > 0 &&
    trimmedModel.length > 0 &&
    Object.keys(changes).length > 0 &&
    (trimmedModel === row.model ||
      modelOptions.find((option) => option.value === trimmedModel)?.disabled !==
        true) &&
    (!gateway ||
      trimmedModel === row.model ||
      (gatewayProfile?.models.includes(trimmedModel) === true &&
        modelOptions.some(
          (option) => option.value === trimmedModel && !option.disabled,
        )));

  async function save(): Promise<void> {
    if (!canSave) return;
    setPending(true);
    onPendingChange(true);
    setError(null);
    try {
      const result = await updateProviderProfile({
        workspaceId: dialog.workspaceId,
        profileId: row.id,
        ...changes,
      });
      if (result.status === "error") {
        setError(profileActionErrorText(result));
        return;
      }
      await completion.complete();
      onDone();
    } catch {
      setError(dashboardErrorText("dashboard_action_failed"));
    } finally {
      setPending(false);
      onPendingChange(false);
    }
  }

  return (
    <div className="grid gap-5 px-5 py-5 sm:px-6">
      <div>
        <DialogTitle className="pr-10 text-xl text-cyan-50">
          Edit {row.label}
        </DialogTitle>
        <DialogDescription className="text-sm leading-6 text-slate-300">
          {editImpactText(row.usage)}
        </DialogDescription>
      </div>
      <TextField
        label="Name"
        value={label}
        maxLength={80}
        disabled={pending}
        onChange={(event) => setLabel(event.target.value)}
      />
      <ProviderModelPicker
        model={model}
        onModelChange={setModel}
        modelOptions={modelOptions}
        modelChoice="catalog"
        allowCustomModel={!gateway}
        emptyListPlaceholder="The account lists no models right now"
        disabled={pending}
        status={
          gateway ? (
            <GatewayModelCatalogStatus
              account={gatewayAccount}
              profile={gatewayProfile}
              accounts={gatewayOptions}
              bindingId={row.gatewayBindingId ?? ""}
              publicCatalog={listStatus}
            />
          ) : (
            <ProviderModelCatalogStatus status={listStatus} />
          )
        }
      />
      {gateway && row.gatewayBindingId ? (
        <GatewayConnectionTest
          bindingId={row.gatewayBindingId}
          account={gatewayAccount}
          model={trimmedModel}
          available={
            !pending &&
            gatewayAccount !== undefined &&
            (gatewayProfile?.models ?? []).includes(trimmedModel)
          }
        />
      ) : null}
      <div className="grid gap-1 border-t border-cyan-200/10 pt-4">
        <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
          Credential
        </span>
        <span className="text-sm text-cyan-50">{providerSourceText(row)}</span>
        {replacementProvider ? (
          <span className="text-sm text-slate-300">
            {gatewayProfile?.connection?.nativeMethods ||
            directProvider?.credentialKind === "subscription"
              ? "Credential storage"
              : "Key storage"}
            : {apiKeyStorageLabel(row.credentialKind)}
          </span>
        ) : null}
        <span className="text-xs leading-5 text-slate-400">
          The credential cannot change. To use a different one, add a new
          provider.
        </span>
        {replacementProvider && directProvider?.githubSource ? (
          <a
            className="mt-1 w-fit text-sm text-cyan-200 underline"
            href={apiKeySetupHref("providers", {
              provider: replacementProvider,
              storage:
                row.credentialKind === "gateway_binding"
                  ? "github_secrets"
                  : "reviewrouter",
              workspaceId: dialog.workspaceId,
              repositoryIds: [],
            })}
          >
            Add with different storage
          </a>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm leading-6 text-red-100">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-3 border-t border-cyan-200/10 pt-4">
        <Button
          type="button"
          size="sm"
          disabled={!canSave}
          aria-busy={pending}
          onClick={() => void save()}
        >
          {pending ? "Saving..." : "Save changes"}
        </Button>
      </div>
    </div>
  );
}
