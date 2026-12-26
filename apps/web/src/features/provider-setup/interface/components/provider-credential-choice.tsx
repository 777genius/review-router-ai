"use client";

import type { Dispatch, SetStateAction } from "react";
import {
  Checkbox,
  RadioCard,
  RadioCardGroup,
  SelectField,
  TextField,
} from "@reviewrouter/ui";
import {
  apiKeySetupHref,
  type ApiKeyStorage,
  type ProviderSourceKey,
  type SetupProvider,
  type SetupProviderId,
} from "../../../provider-catalog/public";
import { ApiKeyStorageChoice } from "../../../provider-catalog/ui";
import {
  personalAccountOriginText,
  type AccountView,
} from "../../../account-gateway/public";
import {
  AccountProviderLogo,
  type useGatewayModelAccounts,
} from "../../../account-gateway/ui";
import { dashboardSectionHref } from "../../../dashboard-navigation/public";
import {
  repositoryCountLabel,
  type ProviderSelectionSettings,
  type ProviderSetupDecision,
  type ProviderSetupView,
  type ProviderSourceOption,
} from "../../application/provider-setup-model";
import {
  sourceDescription,
  deniedText,
} from "../../application/provider-setup-dialog-copy";
import type { DraftProvider } from "../../application/provider-choice-model";
import {
  type ProviderSetupDialogTarget,
  repositoryIds,
} from "../../application/provider-setup-target";
import { ProviderCards } from "./provider-cards";
import {
  InlineGatewayConnect,
  type useInlineGatewayConnect,
} from "./gateway-credential-section";
import { GatewayAccountLoadMore } from "./gateway-account-load-more";
import { GatewayAccountListStatus } from "./gateway-account-status";
import { defaultProviderSelectionSettings } from "./provider-model-fields";

type StorageAvailability = {
  readonly githubUnavailable: string | undefined;
  readonly reviewRouterUnavailable: string | undefined;
};

export function ProviderCredentialChoice({
  adding,
  firstProvider,
  providerChoices,
  setupProvider,
  storageAvailabilityFor,
  pending,
  connectLocked,
  chooseSetupProvider,
  nativeProvider,
  keyStorage,
  claudeMethod,
  getSetupProvider,
  storageAvailability,
  source,
  managedSourceFor,
  automaticDeliveryAvailable,
  target,
  view,
  githubSourceFor,
  workspaceId,
  needsKeyUpload,
  inline,
  gatewayInventoryEmpty,
  gatewayInventoryIncomplete,
  gatewayAccountList,
  gatewayAccount,
  gatewayOptions,
  finishingConnection,
  gatewayReadFailed,
  draft,
  setSettingsEdited,
  setModelTouched,
  setSettings,
  setDraft,
  makeDefault,
  sourceDecision,
  setMakeDefault,
}: {
  readonly adding: boolean;
  readonly firstProvider: boolean;
  readonly providerChoices: readonly SetupProvider[];
  readonly setupProvider: SetupProviderId | null;
  readonly storageAvailabilityFor: (
    provider: SetupProviderId,
  ) => StorageAvailability;
  readonly pending: boolean;
  readonly connectLocked: boolean;
  readonly chooseSetupProvider: (
    provider: SetupProviderId,
    storage: ApiKeyStorage,
    delivery?: "automatic" | "manual",
    method?: "subscription" | "api_key",
  ) => void;
  readonly nativeProvider: (provider: SetupProviderId) => boolean;
  readonly keyStorage: ApiKeyStorage;
  readonly claudeMethod: "subscription" | "api_key";
  readonly getSetupProvider: (provider: SetupProviderId) => SetupProvider;
  readonly storageAvailability: StorageAvailability | undefined;
  readonly source: ProviderSourceOption | undefined;
  readonly managedSourceFor: (
    provider: SetupProviderId,
  ) => ProviderSourceOption | undefined;
  readonly automaticDeliveryAvailable: (
    candidate: ProviderSourceOption | undefined,
  ) => boolean;
  readonly target: ProviderSetupDialogTarget;
  readonly view: ProviderSetupView;
  readonly githubSourceFor: (
    provider: SetupProviderId,
    method?: "subscription" | "api_key",
  ) => ProviderSourceKey | null;
  readonly workspaceId: string;
  readonly needsKeyUpload: boolean;
  readonly inline: ReturnType<typeof useInlineGatewayConnect>;
  readonly gatewayInventoryEmpty: boolean;
  readonly gatewayInventoryIncomplete: boolean;
  readonly gatewayAccountList: readonly AccountView[];
  readonly gatewayAccount: AccountView | undefined;
  readonly gatewayOptions: ReturnType<typeof useGatewayModelAccounts>;
  readonly finishingConnection: boolean;
  readonly gatewayReadFailed: boolean | undefined;
  readonly draft: DraftProvider;
  readonly setSettingsEdited: (edited: boolean) => void;
  readonly setModelTouched: (touched: boolean) => void;
  readonly setSettings: (settings: ProviderSelectionSettings) => void;
  readonly setDraft: Dispatch<SetStateAction<DraftProvider>>;
  readonly makeDefault: boolean;
  readonly sourceDecision: ProviderSetupDecision | undefined;
  readonly setMakeDefault: (makeDefault: boolean) => void;
}): React.ReactElement {
  return (
    <section
      className={
        adding || firstProvider
          ? "grid gap-4"
          : "grid gap-4 border-t border-cyan-200/10 pt-5"
      }
    >
      <ProviderCards
        value={setupProvider}
        options={providerChoices.map((provider) => {
          const availability = storageAvailabilityFor(provider.id);
          const unavailable = Boolean(
            availability.githubUnavailable &&
            availability.reviewRouterUnavailable,
          );
          const description =
            view.gatewayOnly || provider.githubSource === null
              ? availability.reviewRouterUnavailable
              : `${availability.reviewRouterUnavailable} ${availability.githubUnavailable}`;
          return {
            value: provider.id,
            label: provider.label,
            identity: provider.identity,
            disabled: unavailable,
            ...(unavailable && description ? { description } : {}),
          };
        })}
        disabled={pending || connectLocked}
        onValueChange={(value) => chooseSetupProvider(value, "reviewrouter")}
      />
      {!view.gatewayOnly &&
      setupProvider === "claude-code" &&
      (!nativeProvider(setupProvider) || keyStorage === "github_secrets") ? (
        <RadioCardGroup
          label="Claude authentication"
          value={claudeMethod}
          disabled={pending || connectLocked}
          className="sm:grid-cols-2"
          onValueChange={(next) =>
            chooseSetupProvider(
              "claude-code",
              "github_secrets",
              undefined,
              next as "subscription" | "api_key",
            )
          }
        >
          <RadioCard
            value="subscription"
            title="Claude subscription"
            description="Use your Claude Code setup-token in this repository's GitHub Actions Secrets."
          />
          <RadioCard
            value="api_key"
            title="Anthropic API key"
            description="Use your own Claude Console API key in GitHub Actions Secrets."
          />
        </RadioCardGroup>
      ) : null}
      {setupProvider ? (
        <ApiKeyStorageChoice
          value={keyStorage}
          onValueChange={(storage) =>
            chooseSetupProvider(setupProvider, storage)
          }
          disabled={pending || connectLocked}
          credentialKind={
            keyStorage === "reviewrouter" && nativeProvider(setupProvider)
              ? "native"
              : setupProvider === "codex"
                ? "codex_session"
                : setupProvider === "claude-code"
                  ? claudeMethod === "subscription"
                    ? "claude_subscription"
                    : "claude_api_key"
                  : getSetupProvider(setupProvider).credentialKind ===
                      "subscription"
                    ? "subscription"
                    : "api_key"
          }
          {...storageAvailability}
          githubSupported={
            !view.gatewayOnly &&
            getSetupProvider(setupProvider).githubSource !== null
          }
        />
      ) : null}
      {setupProvider &&
      ((keyStorage === "github_secrets" &&
        (getSetupProvider(setupProvider).credentialKind === "api_key" ||
          (setupProvider === "claude-code" && claudeMethod === "api_key"))) ||
        (keyStorage === "reviewrouter" &&
          source?.credentialKind === "managed_api_key")) ? (
        <div className="grid gap-3">
          {keyStorage === "github_secrets" &&
          setupProvider !== "claude-code" &&
          managedSourceFor(setupProvider) ? (
            <RadioCardGroup
              label="GitHub secret delivery"
              value={
                source?.credentialKind === "managed_api_key"
                  ? "automatic"
                  : "manual"
              }
              disabled={pending || connectLocked}
              className="sm:grid-cols-2"
              onValueChange={(delivery) =>
                chooseSetupProvider(
                  setupProvider,
                  "github_secrets",
                  delivery as "automatic" | "manual",
                )
              }
            >
              <RadioCard
                value="automatic"
                title="Install for me"
                description="ReviewRouter keeps an encrypted copy and installs the key in the selected repositories."
                disabled={
                  !automaticDeliveryAvailable(managedSourceFor(setupProvider))
                }
                disabledReason={
                  automaticDeliveryAvailable(managedSourceFor(setupProvider))
                    ? undefined
                    : target.kind === "workspace" &&
                        !managedSourceFor(setupProvider)?.managedKey?.uploaded
                      ? "Choose repositories for the first installation."
                      : deniedText(managedSourceFor(setupProvider)?.decision)
                }
              />
              <RadioCard
                value="manual"
                title="Add on GitHub myself"
                description="Add the secret in each repository's GitHub settings, then check its availability here."
                disabled={
                  !view.sources.find(
                    (candidate) =>
                      candidate.key ===
                      githubSourceFor(setupProvider, claudeMethod),
                  )?.decision.allowed
                }
              />
            </RadioCardGroup>
          ) : source?.credentialKind === "managed_api_key" ? (
            <p className="text-sm leading-6 text-slate-300">
              ReviewRouter encrypts this API key and installs it as a GitHub
              Actions secret in each selected repository. Claude Code runs in
              the repository's CI, not on ReviewRouter servers.
            </p>
          ) : (
            <p className="text-sm leading-6 text-slate-300">
              Add the API key directly in each repository's GitHub Actions
              secrets. Repository setup shows the exact secret name and checks
              its availability.
            </p>
          )}
          {target.kind === "workspace" ? (
            <p className="text-sm leading-6 text-slate-300">
              Keys are delivered to repositories.{" "}
              <a
                className="font-semibold text-cyan-200 underline"
                href={apiKeySetupHref("repositories", {
                  provider: setupProvider,
                  storage:
                    setupProvider === "claude-code"
                      ? keyStorage
                      : "github_secrets",
                  workspaceId,
                  repositoryIds: [],
                  ...(setupProvider === "claude-code" ? { claudeMethod } : {}),
                })}
              >
                Choose repositories for key installation
              </a>
              , select their rows, then choose Configure providers. You can
              install one key in the whole selection.
            </p>
          ) : source?.credentialKind === "managed_api_key" ? (
            <p className="text-sm leading-6 text-slate-300">
              {needsKeyUpload
                ? "Paste the API key below."
                : "Reuse the encrypted key already saved for this workspace."}{" "}
              Saving installs it in{" "}
              {repositoryCountLabel(repositoryIds(target).length)} before
              assigning the provider. Each repository still needs its review
              workflow.
            </p>
          ) : null}
        </div>
      ) : null}
      {source &&
      (source.authMode === "claude_code_oauth" ||
        source.credentialKind === "repository_rotating") ? (
        <p className="text-sm leading-6 text-slate-300">
          {sourceDescription(source)}
        </p>
      ) : null}
      {setupProvider &&
      keyStorage === "reviewrouter" &&
      source?.key === "gateway_binding" &&
      !storageAvailability?.reviewRouterUnavailable &&
      !inline.supported &&
      gatewayInventoryEmpty ? (
        <div className="grid gap-2 text-sm text-slate-300">
          <p>
            Connect a {getSetupProvider(setupProvider).label} account in
            Connections, then choose it here.
          </p>
          <a
            className="w-fit font-semibold text-cyan-200 underline"
            href={dashboardSectionHref("setup", workspaceId)}
          >
            Connect account
          </a>
        </div>
      ) : null}
      {source?.key === "gateway_binding" && gatewayAccountList.length > 0 ? (
        <SelectField
          label="Account"
          value={gatewayAccount?.binding?.id ?? ""}
          placeholder="Choose an account"
          disabled={pending || connectLocked}
          options={gatewayAccountList.map((account) => {
            const personalDenied =
              account.origin === "personal" &&
              source.personalAccountDecision?.allowed === false;
            return {
              value: account.binding!.id,
              label: account.label,
              icon: (
                <AccountProviderLogo
                  connection={account.connection}
                  provider={account.provider}
                />
              ),
              description: personalDenied
                ? deniedText(source.personalAccountDecision)
                : [account.profileLabel, personalAccountOriginText(account)]
                    .filter(Boolean)
                    .join(" · "),
              disabled: personalDenied,
            };
          })}
          onValueChange={(bindingId) => {
            const account = gatewayAccountList.find(
              (candidate) => candidate.binding?.id === bindingId,
            );
            const nextProfile = gatewayOptions.profileFor(account);
            // The model follows from the account's catalogue (suggestedModel).
            setSettingsEdited(false);
            setModelTouched(false);
            inline.reset();
            setSettings(
              defaultProviderSelectionSettings({
                authMode: source.authMode,
                model: "",
                connection: nextProfile?.connection,
                gatewayProfileRef: nextProfile?.id,
              }),
            );
            setDraft((current) => ({
              ...current,
              bindingId,
              model: "",
            }));
          }}
          hint={
            gatewayAccount
              ? "This connected account is reused. Credentials stay on the ReviewRouter server."
              : `Choose one of the ${setupProvider ? `${getSetupProvider(setupProvider).label} ` : ""}accounts already added to this workspace, or connect another account to sign in with a different login.`
          }
        />
      ) : null}
      {setupProvider ? (
        <InlineGatewayConnect
          inline={inline}
          provider={setupProvider}
          providerLabel={getSetupProvider(setupProvider).label}
          empty={gatewayInventoryEmpty}
          hasAccounts={
            gatewayAccountList.length > 0 || gatewayInventoryIncomplete
          }
          selectedBinding={gatewayAccount?.binding?.id}
          finishing={finishingConnection}
          onRecheck={gatewayOptions.recheck}
          deniedReason={
            source?.personalAccountDecision?.allowed === false
              ? deniedText(source.personalAccountDecision)
              : undefined
          }
          disabled={pending}
        />
      ) : null}
      {source?.key === "gateway_binding" ? (
        <>
          {gatewayOptions.loading && !gatewayAccount && !finishingConnection ? (
            <p role="status" className="text-sm text-slate-400">
              Loading available accounts…
            </p>
          ) : gatewayReadFailed ? (
            <GatewayAccountListStatus
              accounts={gatewayOptions}
              busy={pending}
            />
          ) : gatewayAccountList.length === 0 && gatewayInventoryIncomplete ? (
            <p role="status" className="text-sm text-slate-400">
              No matching accounts on this page. Load more accounts to continue.
            </p>
          ) : gatewayInventoryEmpty && !setupProvider ? (
            <div className="grid gap-2 text-sm text-slate-400">
              <p>No active accounts are available for this workspace.</p>
              <a
                className="w-fit font-semibold text-cyan-200 underline"
                href={`/dashboard/setup?${new URLSearchParams({ workspace: workspaceId })}`}
              >
                Connect account
              </a>
            </div>
          ) : null}
          <GatewayAccountLoadMore
            canLoadMore={gatewayOptions.canLoadMore}
            loading={gatewayOptions.loading}
            onLoadMore={gatewayOptions.loadMore}
          />
        </>
      ) : null}
      {needsKeyUpload ? (
        <TextField
          label={`${setupProvider ? getSetupProvider(setupProvider).label : "Provider"} API key`}
          type="password"
          autoComplete="new-password"
          value={draft.apiKey}
          disabled={pending || target.kind === "workspace"}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              apiKey: event.target.value,
            }))
          }
          placeholder="Paste the key"
          hint="Saved encrypted on the server and installed in the selected repositories. It is never shown again."
        />
      ) : null}
      {adding && source ? (
        <label className="flex cursor-pointer items-start gap-3 text-sm has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60">
          <Checkbox
            checked={makeDefault}
            disabled={pending || !sourceDecision?.allowed}
            onChange={(event) => setMakeDefault(event.target.checked)}
            className="mt-0.5"
          />
          <span className="grid gap-0.5">
            <span className="font-semibold text-cyan-50">
              Use as workspace default
            </span>
            <span className="text-xs leading-5 text-slate-400">
              {view.defaultSelection
                ? "Replaces the current default for repositories without a provider of their own."
                : "Repositories without a provider of their own inherit this choice. Finish their setup in Repositories."}
            </span>
          </span>
        </label>
      ) : null}
    </section>
  );
}
