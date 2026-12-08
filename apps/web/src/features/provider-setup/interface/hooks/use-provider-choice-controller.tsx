"use client";

import { useEffect, useState } from "react";
import type { ProviderApiKeyRepositoryResult } from "@reviewrouter/features-provider-setup";
import {
  providerKindForAuthMode,
  type ReviewModelOption,
} from "@reviewrouter/features-review-providers";
import {
  type ApiKeySetupIntent,
  type ApiKeyStorage,
  setupProviderForSource,
  setupProviderForGatewayProfile,
  connectsInProviderDialog,
  type SetupProviderId,
} from "../../../provider-catalog/public";
import type {
  ProviderSetupDecision,
  ProviderSetupView,
} from "../../application/provider-setup-model";
import type {
  AccountsPage,
  AccountsResult,
  GatewayAgentProfileOption,
} from "../../../account-gateway/public";
import {
  useGatewayModelAccounts,
  GatewayModelCatalogStatus,
  ProviderModelCatalogStatus,
  useProviderModelCatalogs,
} from "../../../account-gateway/ui";
import {
  gatewayProviderModelOptions,
  suggestedModel,
} from "../../application/provider-model-options";
import { getGatewaySetupAccounts } from "../../application/dashboard-provider-setup-readiness";
import { useInlineGatewayConnect } from "../components/gateway-credential-section";
import {
  defaultProviderSelectionSettings,
  fitProviderSelectionSettings,
  providerSelectionSettingsNeedCorrection,
} from "../components/provider-model-fields";
import { useProviderSetupCompletion } from "../../adapters/outbound-http/provider-setup-api";
import type { ProviderSetupDialogTarget } from "../../application/provider-setup-target";
import {
  type Choice,
  type SaveOutcome,
  selectionSettings,
  sameSettings,
} from "../../application/provider-choice-model";
import { deniedText } from "../../application/provider-setup-dialog-copy";
import { useProviderChoiceDraft } from "./use-provider-choice-draft";
import { saveProviderChoice } from "./provider-choice-save";

export type ProviderChoiceStepProps = {
  readonly workspaceId: string;
  readonly onReload: () => Promise<void>;
  readonly target: ProviderSetupDialogTarget;
  /** Adding a provider to the workspace list (workspace target). */
  readonly adding: boolean;
  readonly initialProfileId: string | undefined;
  readonly view: ProviderSetupView;
  readonly readUnavailable: boolean;
  readonly mutationsEnabled: boolean;
  readonly modelOptions: readonly ReviewModelOption[];
  readonly gatewayAccounts: AccountsResult<AccountsPage> | undefined;
  readonly agentProfileOptions: readonly GatewayAgentProfileOption[];
  readonly onLockedChange: (locked: boolean) => void;
  readonly onConnectingChange: (connecting: boolean) => void;
  readonly onSaved: (outcome: SaveOutcome) => Promise<void>;
  readonly initialIntent?: ApiKeySetupIntent | undefined;
};

export function useProviderChoiceController({
  workspaceId,
  target,
  adding,
  initialProfileId,
  view,
  readUnavailable,
  mutationsEnabled,
  modelOptions,
  gatewayAccounts,
  onLockedChange,
  onConnectingChange,
  onSaved,
  initialIntent,
}: ProviderChoiceStepProps) {
  const selection = useProviderChoiceDraft({
    target,
    view,
    adding,
    initialProfileId,
    initialIntent,
  });
  const {
    repositoryView,
    defaultProfile,
    startOf,
    choice,
    setChoice,
    getSetupProvider,
    nativeProvider,
    setupProvider,
    setSetupProvider,
    keyStorage,
    setKeyStorage,
    claudeMethod,
    setClaudeMethod,
    draft,
    setDraft,
    settingsDraft,
    setSettings,
    settingsEdited,
    setSettingsEdited,
    makeDefault,
    modelTouched,
    setModelTouched,
    source,
    profile,
    managedSourceFor,
    automaticDeliveryAvailable,
    githubSourceFor,
  } = selection;
  const [deliveryResults, setDeliveryResults] = useState<
    readonly ProviderApiKeyRepositoryResult[]
  >([]);
  const credentialCompletion = useProviderSetupCompletion(workspaceId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Accounts of the chosen bindings are loaded even beyond the first page.
  const gatewayOptions = useGatewayModelAccounts(
    gatewayAccounts,
    [draft.bindingId, profile?.gatewayBindingId ?? ""].filter(Boolean),
  );
  const gatewayPage =
    gatewayOptions.accounts?.status === "ok"
      ? gatewayOptions.accounts.value
      : null;
  const gatewaySetupAccounts = getGatewaySetupAccounts(gatewayOptions.accounts);
  const gatewayAccountList = gatewaySetupAccounts.filter((account) =>
    gatewayPage?.profiles.some(
      (profile) =>
        profile.id === account.profileId &&
        profile.protocol === "openai-responses" &&
        (!source ||
          (setupProvider !== null &&
            setupProviderForGatewayProfile(profile) === setupProvider)),
    ),
  );
  const catalogs = useProviderModelCatalogs(modelOptions);

  const gatewayAccount =
    source?.key === "gateway_binding"
      ? gatewayAccountList.find(
          (account) => account.binding?.id === draft.bindingId,
        )
      : undefined;
  const resolvedGatewayAccount =
    gatewayAccount ??
    gatewayPage?.accounts.find(
      (account) => account.binding?.id === profile?.gatewayBindingId,
    );
  const gatewayProfile = gatewayOptions.profileFor(resolvedGatewayAccount);
  const authMode = source?.authMode ?? profile?.authMode;
  const gatewayBindingId = source
    ? (gatewayAccount?.binding?.id ?? null)
    : (profile?.gatewayBindingId ?? null);
  const model = source ? draft.model : (profile?.model ?? "");
  const hasStoredSettings =
    choice?.kind === "default" ||
    (choice?.kind === "profile" &&
      (repositoryView?.selection?.profileId === choice.profileId ||
        view.defaultSelection?.profileId === choice.profileId));
  // Fresh usages derive defaults from the current exact model until the user
  // tunes them. A late catalog response must not turn synthetic defaults into
  // apparently saved, unsupported choices.
  const settings =
    !hasStoredSettings && !settingsEdited && authMode
      ? defaultProviderSelectionSettings({
          authMode,
          model,
          connection: gatewayProfile?.connection,
          gatewayProfileRef: gatewayProfile?.id,
        })
      : settingsDraft;
  const catalogProvider = setupProvider
    ? getSetupProvider(setupProvider).publicCatalogProvider
    : source
      ? providerKindForAuthMode(source.authMode)
      : undefined;
  const publicModelOptions = catalogProvider
    ? catalogs.optionsFor(catalogProvider, settings?.agenticContext ?? true, {
        allowRoutingModels: source?.key === "gateway_binding",
      })
    : [];
  const sourceModelOptions: readonly ReviewModelOption[] = !source
    ? []
    : source.key === "gateway_binding"
      ? gatewayProviderModelOptions(publicModelOptions, gatewayProfile, {
          catalog: resolvedGatewayAccount?.modelCatalog,
          requiresTools: settings?.agenticContext ?? true,
        })
      : publicModelOptions;
  const modelStatus =
    authMode === "codex_account_gateway" && gatewayBindingId ? (
      <GatewayModelCatalogStatus
        account={resolvedGatewayAccount}
        profile={gatewayProfile}
        accounts={gatewayOptions}
        bindingId={gatewayBindingId}
        publicCatalog={
          source?.key === "gateway_binding" && catalogProvider
            ? catalogs.status(catalogProvider)
            : null
        }
      />
    ) : source && source.key !== "gateway_binding" && catalogProvider ? (
      <ProviderModelCatalogStatus status={catalogs.status(catalogProvider)} />
    ) : null;
  const gatewayReadFailed =
    gatewayOptions.accounts?.status !== "ok" ||
    ("pageError" in gatewayOptions && gatewayOptions.pageError);
  const gatewayInventoryIncomplete =
    gatewayOptions.canLoadMore || !!gatewayPage?.nextCursor;
  const gatewayInventoryEmpty =
    !!gatewayPage &&
    !gatewayReadFailed &&
    !gatewayOptions.loading &&
    !gatewayInventoryIncomplete &&
    gatewayAccountList.length === 0;
  const credentialReady =
    !!profile ||
    (!!source && (source.key !== "gateway_binding" || !!gatewayAccount));
  const modelAvailable =
    !!model.trim() &&
    (!source ||
      sourceModelOptions.find((option) => option.value === model.trim())
        ?.disabled !== true) &&
    (authMode !== "codex_account_gateway" ||
      (gatewayProfile?.models.includes(model.trim()) === true &&
        (!source ||
          sourceModelOptions.some(
            (option) => option.value === model.trim() && !option.disabled,
          ))));
  const settingsReady =
    hasStoredSettings ||
    (modelAvailable &&
      (authMode !== "codex_account_gateway" ||
        gatewayProfile?.connection?.modelSettings.some(
          (row) => row.modelId === model.trim(),
        ) === true));
  const sourceDecision = source
    ? source.key === "gateway_binding" && gatewayAccount?.origin === "personal"
      ? (source.personalAccountDecision ?? source.decision)
      : source.decision
    : undefined;
  const needsKeyUpload =
    source?.credentialKind === "managed_api_key" &&
    source.managedKey?.uploaded === false;
  const decision: ProviderSetupDecision | undefined =
    choice?.kind === "default"
      ? (repositoryView?.useDefault ?? { allowed: true })
      : (profile?.decision ?? sourceDecision);

  function choose(
    next: Choice,
    provider: SetupProviderId | null = null,
    storage: ApiKeyStorage = "reviewrouter",
  ): void {
    // An open connect request (79) holds the provider choice in place.
    if (inline.locked) return;
    inline.reset();
    setModelTouched(false);
    setChoice(next);
    setSettingsEdited(false);
    setError(null);
    setNotice(null);
    setDeliveryResults([]);
    setSetupProvider(
      provider ??
        (next.kind === "new" && next.source
          ? (setupProviderForSource({ key: next.source }) ?? null)
          : null),
    );
    setKeyStorage(storage);
    const start = startOf(next);
    if (next.kind === "new") setDraft(start.draft);
    setSettings(start.settings);
  }

  function chooseSetupProvider(
    provider: SetupProviderId,
    storage: ApiKeyStorage,
    delivery?: "automatic" | "manual",
    method: "subscription" | "api_key" = claudeMethod,
  ): void {
    if (provider === "claude-code") setClaudeMethod(method);
    // A Claude subscription remains in the user's CI; an Anthropic API key
    // can reuse our existing encrypted workspace-key/Secrets delivery.
    const resolvedStorage =
      provider === "claude-code" &&
      !nativeProvider(provider) &&
      method === "subscription"
        ? "github_secrets"
        : storage;
    choose(
      {
        kind: "new",
        source:
          provider === "claude-code" &&
          !nativeProvider(provider) &&
          method === "subscription"
            ? githubSourceFor(provider, method)
            : resolvedStorage === "reviewrouter"
              ? provider === "claude-code" &&
                !nativeProvider(provider) &&
                method === "api_key"
                ? (managedSourceFor(provider)?.key ?? null)
                : "gateway_binding"
              : delivery === "manual"
                ? githubSourceFor(provider, method)
                : delivery === "automatic"
                  ? (managedSourceFor(provider)?.key ?? null)
                  : githubSourceFor(provider, method),
      },
      provider,
      resolvedStorage,
    );
  }

  function storageAvailabilityFor(provider: SetupProviderId) {
    const githubSource = view.sources.find(
      (option) => option.key === githubSourceFor(provider, claudeMethod),
    );
    const gatewaySource = view.sources.find(
      (option) => option.key === "gateway_binding",
    );
    const gatewayAllowed = gatewaySource?.decision.allowed;
    // Enrollment availability does not withdraw an existing authorized binding.
    const gatewaySupported =
      gatewaySetupAccounts.some(
        (account) =>
          setupProviderForGatewayProfile(gatewayOptions.profileFor(account)) ===
            provider &&
          (account.origin !== "personal" ||
            gatewaySource?.personalAccountDecision?.allowed !== false),
      ) ||
      (view.gatewaySetupProviders
        ? view.gatewaySetupProviders.includes(provider)
        : gatewayPage?.profiles.some(
            (profile) =>
              profile.availability !== "deployment_configuration_required" &&
              setupProviderForGatewayProfile(profile) === provider,
          ));
    return {
      githubUnavailable:
        githubSource?.decision.allowed ||
        automaticDeliveryAvailable(managedSourceFor(provider))
          ? undefined
          : githubSource
            ? deniedText(githubSource.decision)
            : provider === "codex"
              ? "Codex in GitHub Secrets is available only for a repository with automatic session refresh enabled."
              : "GitHub Secrets is not available for this provider here.",
      reviewRouterUnavailable:
        provider === "claude-code" && !nativeProvider(provider)
          ? claudeMethod === "subscription"
            ? "Claude subscription tokens must stay in GitHub Secrets."
            : automaticDeliveryAvailable(managedSourceFor(provider))
              ? undefined
              : "Choose repositories for encrypted API-key storage and installation."
          : !gatewayAllowed
            ? "You cannot use a connected account here."
            : gatewaySupported
              ? undefined
              : "ReviewRouter storage is not available for this provider yet.",
    };
  }

  // Reuse the only eligible connection instead of requiring an extra selection.
  // More than one connection always leaves the choice to the user.
  useEffect(() => {
    if (
      source?.key !== "gateway_binding" ||
      draft.bindingId ||
      gatewayInventoryIncomplete ||
      gatewayOptions.loading ||
      gatewayReadFailed
    )
      return;
    const eligible = gatewayAccountList.filter(
      (account) =>
        account.origin !== "personal" ||
        source.personalAccountDecision?.allowed !== false,
    );
    if (eligible.length !== 1) return;
    const account = eligible[0]!;
    setDraft((current) => ({
      ...current,
      bindingId: account.binding!.id,
      model: "",
    }));
  }, [
    source,
    draft.bindingId,
    gatewayAccountList,
    gatewayOptions,
    gatewayInventoryIncomplete,
    gatewayReadFailed,
  ]);

  function changeModel(next: string): void {
    setDraft((current) => ({ ...current, model: next }));
    if (settings && authMode)
      setSettings(
        fitProviderSelectionSettings({
          authMode,
          model: next,
          settings,
          connection: gatewayProfile?.connection,
          gatewayProfileRef: gatewayProfile?.id,
        }),
      );
  }
  function chooseModel(next: string): void {
    setModelTouched(true);
    changeModel(next);
  }
  // A new account starts with a suggested model once its catalogue is known;
  // a model the user picked or cleared is never replaced.
  const modelSuggestion =
    source?.key === "gateway_binding" &&
    gatewayAccount &&
    !draft.model &&
    !modelTouched
      ? suggestedModel(
          sourceModelOptions,
          setupProvider,
          view.gatewayProviderChoices,
        )
      : "";
  useEffect(() => {
    if (!modelSuggestion) return;
    setDraft((current) =>
      current.model ? current : { ...current, model: modelSuggestion },
    );
  }, [modelSuggestion]);

  const unchanged =
    target.kind === "repository" &&
    ((choice?.kind === "default" && repositoryView?.source === "workspace") ||
      (choice?.kind === "profile" &&
        repositoryView?.selection?.profileId === choice.profileId &&
        sameSettings(settings, selectionSettings(repositoryView.selection))));
  const draftIncomplete =
    source !== undefined &&
    (!modelAvailable ||
      (source.key === "gateway_binding" &&
        (!gatewayAccount || !modelAvailable)) ||
      (needsKeyUpload && !draft.apiKey.trim()));
  const storageAvailability = setupProvider
    ? storageAvailabilityFor(setupProvider)
    : undefined;
  const selectedStorageUnavailable =
    keyStorage === "github_secrets"
      ? storageAvailability?.githubUnavailable
      : storageAvailability?.reviewRouterUnavailable;
  const inline = useInlineGatewayConnect({
    available:
      setupProvider !== null &&
      keyStorage === "reviewrouter" &&
      source?.key === "gateway_binding" &&
      !storageAvailability?.reviewRouterUnavailable &&
      gatewayPage?.profiles.some((candidate) =>
        connectsInProviderDialog(candidate, setupProvider),
      ) === true,
    empty: gatewayInventoryEmpty,
    readFailed: gatewayReadFailed,
    onConnected: (bindingId) => {
      setModelTouched(false);
      setSettingsEdited(false);
      setDraft((current) => ({ ...current, bindingId, model: "" }));
    },
  });
  const connectLocked = inline.locked;
  useEffect(() => {
    onConnectingChange(connectLocked);
    return () => onConnectingChange(false);
  }, [connectLocked, onConnectingChange]);
  const finishingConnection =
    inline.connectedBinding !== null &&
    draft.bindingId === inline.connectedBinding &&
    !gatewayAccount &&
    !gatewayReadFailed;
  const selectedDefaultUnavailable =
    choice?.kind === "default" && (!view.defaultSelection || !defaultProfile);
  const canSave =
    mutationsEnabled &&
    !readUnavailable &&
    !pending &&
    // A sign-in in progress decides which account this provider uses.
    !connectLocked &&
    choice !== null &&
    (!adding || choice.kind === "new") &&
    decision?.allowed === true &&
    !selectedDefaultUnavailable &&
    !selectedStorageUnavailable &&
    !draftIncomplete &&
    (hasStoredSettings || (adding && !makeDefault) || settingsReady) &&
    !(
      choice.kind !== "default" &&
      authMode &&
      settings &&
      !(adding && !makeDefault) &&
      providerSelectionSettingsNeedCorrection({
        authMode,
        model,
        settings,
        connection: gatewayProfile?.connection,
        gatewayProfileRef: gatewayProfile?.id,
      })
    ) &&
    (settings !== null || choice.kind === "default") &&
    !(
      target.kind === "workspace" &&
      choice.kind === "profile" &&
      profile?.isDefault &&
      sameSettings(settings, selectionSettings(view.defaultSelection))
    );

  const save = () =>
    saveProviderChoice({
      workspaceId,
      target,
      view,
      adding,
      onSaved,
      onLockedChange,
      selection,
      canSave,
      stale,
      needsKeyUpload,
      gatewayAccount,
      gatewayProfile,
      authMode,
      model,
      settings,
      credentialCompletion,
      setPending,
      setError,
      setNotice,
      setStale,
      setDeliveryResults,
    });

  return {
    ...selection,
    storageAvailabilityFor,
    pending,
    connectLocked,
    chooseSetupProvider,
    storageAvailability,
    needsKeyUpload,
    inline,
    gatewayInventoryEmpty,
    gatewayInventoryIncomplete,
    gatewayAccountList,
    gatewayAccount,
    gatewayOptions,
    finishingConnection,
    gatewayReadFailed,
    sourceDecision,
    authMode,
    settings,
    credentialReady,
    modelStatus,
    model,
    chooseModel,
    sourceModelOptions,
    settingsReady,
    hasStoredSettings,
    gatewayProfile,
    resolvedGatewayAccount,
    gatewayBindingId,
    decision,
    selectedDefaultUnavailable,
    deliveryResults,
    error,
    stale,
    notice,
    canSave,
    unchanged,
    save,
    choose,
  };
}
