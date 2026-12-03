"use client";

import { useEffect, useMemo, useState } from "react";
import type { ProviderApiKeyRepositoryResult } from "@reviewrouter/features-provider-setup";
import {
  getDefaultProviderConfigForAuthMode,
  providerKindForAuthMode,
  type ReviewModelOption,
} from "@reviewrouter/features-review-providers";
import {
  Badge,
  Button,
  Checkbox,
  RadioCard,
  RadioCardGroup,
  SelectField,
  TextField,
} from "@reviewrouter/ui";
import {
  apiKeySetupHref,
  type ApiKeySetupIntent,
  type ApiKeyStorage,
  setupProviderChoices,
  getSetupProvider as setupProviderDefinition,
  setupProviderForSource,
  setupProviderForGatewayProfile,
  connectsInProviderDialog,
  type SetupProviderId,
  type ProviderSourceKey,
} from "../../../provider-catalog/public";
import {
  ApiKeyStorageChoice,
  ProviderAuthLogoFrame,
} from "../../../provider-catalog/ui";
import { ProviderCards } from "./provider-cards";
import {
  gatewayProviderModelOptions,
  suggestedModel,
} from "../../application/provider-model-options";
import {
  InlineGatewayConnect,
  useInlineGatewayConnect,
} from "./gateway-credential-section";
import { ManagedKeyResults } from "./managed-key-results";
import { GatewayAccountLoadMore } from "./gateway-account-load-more";
import {
  repositoryCountLabel,
  type ProviderSelectionSettings,
  type ProviderSetupDecision,
  type ProviderSetupView,
  type ProviderSourceOption,
} from "../../application/provider-setup-model";
import { sourceTitle } from "../../application/provider-credential-source";
import { getGatewaySetupAccounts } from "../../application/dashboard-provider-setup-readiness";
import {
  personalAccountOriginText,
  type AccountsPage,
  type AccountsResult,
  type GatewayAgentProfileOption,
} from "../../../account-gateway/public";
import { dashboardErrorText } from "../../../dashboard-mutations/public";
import { dashboardSectionHref } from "../../../dashboard-navigation/public";
import {
  GatewayConnectionTest,
  useGatewayModelAccounts,
  GatewayModelCatalogStatus,
  AccountProviderLogo,
  ProviderModelCatalogStatus,
  useProviderModelCatalogs,
} from "../../../account-gateway/ui";
import {
  GatewayAccountListStatus,
  GatewayReviewSettingsStatus,
} from "./gateway-account-status";
import {
  defaultProviderSelectionSettings,
  fitProviderSelectionSettings,
  providerSelectionSettingsNeedCorrection,
  ProviderModelFields,
  ProviderModelPicker,
} from "./provider-model-fields";
import {
  createProviderProfile,
  installManagedProviderKey,
  saveProviderRoster,
  useProviderSetupCompletion,
} from "../../adapters/outbound-http/provider-setup-api";
import {
  type ProviderSetupDialogTarget,
  repositoryIds,
} from "../../application/provider-setup-target";
import {
  type Choice,
  type DraftProvider,
  newProviderChoice,
  defaultChoice,
  type SaveOutcome,
  credentialRequest,
  firstAllowedSource,
  selectionSettings,
  sameSettings,
} from "../../application/provider-choice-model";
import {
  sourceDescription,
  deniedText,
  actionErrorText,
  assignmentText,
} from "../../application/provider-setup-dialog-copy";
import { ProfileCard } from "./provider-profile-card";

export function ProviderChoiceStep({
  workspaceId,
  onReload,
  target,
  adding,
  initialProfileId,
  view,
  readUnavailable,
  mutationsEnabled,
  modelOptions,
  gatewayAccounts,
  agentProfileOptions,
  onLockedChange,
  onConnectingChange,
  onSaved,
  initialIntent,
}: {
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
}): React.ReactElement {
  const [observedHeads] = useState(() => ({
    workspaceVersion: view.workspaceVersion ?? null,
    repositories: view.repositories.map((row) => ({
      repositoryId: row.id,
      expectedVersion: row.version ?? null,
    })),
  }));
  const repositoryView =
    target.kind === "repository" ? (view.repositories[0] ?? null) : null;
  const defaultProfile = view.defaultSelection
    ? view.profiles.find(
        (profile) => profile.id === view.defaultSelection!.profileId,
      )
    : undefined;
  const offersDefault =
    target.kind === "repository" && view.defaultSelection !== null;
  // Nothing to choose from yet: the dialog opens straight on a new provider.
  const firstProvider = !adding && view.profiles.length === 0 && !offersDefault;
  const initialChoice = useMemo<Choice | null>(() => {
    if (initialIntent) {
      const key =
        initialIntent.provider === "claude-code"
          ? initialIntent.storage === "reviewrouter"
            ? "managed_api_key:claude_code_api_key"
            : githubSourceFor(
                "claude-code",
                initialIntent.claudeMethod ?? "subscription",
              )
          : initialIntent.storage === "reviewrouter"
            ? "gateway_binding"
            : githubSourceFor(initialIntent.provider);
      if (key && view.sources.some((source) => source.key === key))
        return { kind: "new", source: key };
    }
    if (adding || firstProvider) return { kind: "new", source: null };
    if (target.kind === "workspace")
      return initialProfileId &&
        view.profiles.some((candidate) => candidate.id === initialProfileId)
        ? { kind: "profile", profileId: initialProfileId }
        : view.defaultSelection
          ? { kind: "profile", profileId: view.defaultSelection.profileId }
          : null;
    if (repositoryView?.selection)
      return { kind: "profile", profileId: repositoryView.selection.profileId };
    if (target.kind === "repository" && view.defaultSelection)
      return { kind: "default" };
    return null;
  }, [
    adding,
    firstProvider,
    initialProfileId,
    repositoryView,
    target.kind,
    view.defaultSelection,
    view.profiles,
    view.sources,
    initialIntent,
  ]);
  /** The draft and settings a choice starts with. */
  const startOf = (
    next: Choice | null,
  ): Readonly<{
    draft: DraftProvider;
    settings: ProviderSelectionSettings | null;
  }> => {
    const empty = { model: "", bindingId: "", apiKey: "" };
    if (!next) return { draft: empty, settings: null };
    if (next.kind === "new") {
      const option = view.sources.find(
        (candidate) => candidate.key === next.source,
      );
      if (!option) return { draft: empty, settings: null };
      const model =
        option.key === "gateway_binding"
          ? ""
          : getDefaultProviderConfigForAuthMode(option.authMode).model;
      return {
        draft: { ...empty, model },
        settings: defaultProviderSelectionSettings({
          authMode: option.authMode,
          model,
        }),
      };
    }
    const selected =
      next.kind === "default"
        ? view.defaultSelection
        : next.profileId === repositoryView?.selection?.profileId
          ? repositoryView.selection
          : next.profileId === view.defaultSelection?.profileId
            ? view.defaultSelection
            : null;
    const chosen =
      next.kind === "default"
        ? defaultProfile
        : view.profiles.find((candidate) => candidate.id === next.profileId);
    return {
      draft: empty,
      settings: selected
        ? selectionSettings(selected)
        : chosen
          ? defaultProviderSelectionSettings({
              authMode: chosen.authMode,
              model: chosen.model,
            })
          : null,
    };
  };
  const [choice, setChoice] = useState<Choice | null>(initialChoice);
  const providerChoices = setupProviderChoices(view.gatewayProviderChoices);
  function getSetupProvider(id: SetupProviderId) {
    return setupProviderDefinition(id, view.gatewayProviderChoices);
  }
  const nativeProvider = (id: SetupProviderId) =>
    view.gatewayProviderChoices?.some((provider) => provider.id === id) ===
    true;
  const [setupProvider, setSetupProvider] = useState<SetupProviderId | null>(
    initialIntent?.provider ??
      (initialChoice?.kind === "new" && initialChoice.source
        ? (setupProviderForSource({ key: initialChoice.source }) ?? null)
        : null),
  );
  const [keyStorage, setKeyStorage] = useState<ApiKeyStorage>(
    initialIntent?.storage ?? "reviewrouter",
  );
  const [claudeMethod, setClaudeMethod] = useState<"subscription" | "api_key">(
    (initialIntent?.provider === "claude-code" &&
      (initialIntent.storage === "reviewrouter" ||
        initialIntent.claudeMethod === "api_key")) ||
      (initialChoice?.kind === "new" &&
        (initialChoice.source === "user_ci_secret:claude_code_api_key" ||
          initialChoice.source === "managed_api_key:claude_code_api_key"))
      ? "api_key"
      : "subscription",
  );
  const [draft, setDraft] = useState<DraftProvider>(
    () => startOf(initialChoice).draft,
  );
  const [settingsDraft, setSettings] =
    useState<ProviderSelectionSettings | null>(
      () => startOf(initialChoice).settings,
    );
  const [settingsEdited, setSettingsEdited] = useState(false);
  // Adding from the list: preselected only while there is no default.
  const [makeDefault, setMakeDefault] = useState(
    adding && view.defaultSelection === null,
  );
  const [deliveryResults, setDeliveryResults] = useState<
    readonly ProviderApiKeyRepositoryResult[]
  >([]);
  const credentialCompletion = useProviderSetupCompletion(workspaceId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // A model the user picked is never replaced by a suggestion.
  const [modelTouched, setModelTouched] = useState(false);

  const source =
    choice?.kind === "new"
      ? view.sources.find((candidate) => candidate.key === choice.source)
      : undefined;
  const profile =
    choice?.kind === "profile"
      ? view.profiles.find((candidate) => candidate.id === choice.profileId)
      : choice?.kind === "default"
        ? defaultProfile
        : undefined;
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

  function managedSourceFor(provider: SetupProviderId) {
    return view.sources.find(
      (candidate) =>
        candidate.credentialKind === "managed_api_key" &&
        setupProviderForSource(candidate) === provider,
    );
  }

  function automaticDeliveryAvailable(
    candidate: ProviderSourceOption | undefined,
  ): boolean {
    if (!candidate?.decision.allowed || !candidate.managedKey) return false;
    const targets = repositoryIds(target);
    if (targets.length === 0) return candidate.managedKey.uploaded;
    return (
      targets.every((id) =>
        candidate.managedKey!.installedRepositoryIds.includes(id),
      ) || candidate.managedKey.install.allowed
    );
  }

  function githubSourceFor(
    provider: SetupProviderId,
    method: "subscription" | "api_key" = "subscription",
  ): ProviderSourceKey | null {
    // Claude subscription must never resolve to a previously installed
    // managed Anthropic API key: that changes the selected credential.
    if (provider === "claude-code")
      return method === "api_key"
        ? "user_ci_secret:claude_code_api_key"
        : "user_ci_secret:claude_code_oauth";
    const managed = managedSourceFor(provider);
    return automaticDeliveryAvailable(managed)
      ? managed!.key
      : getSetupProvider(provider).githubSource;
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

  async function save(): Promise<void> {
    if (!choice || !canSave || stale) return;
    setPending(true);
    onLockedChange(true);
    setError(null);
    setNotice(null);
    try {
      if (choice.kind === "default") {
        if (target.kind !== "repository") return;
        if (repositoryView?.source === "repository") {
          const result = await saveProviderRoster({
            workspaceId,
            expectedWorkspaceVersion: observedHeads.workspaceVersion,
            target: {
              kind: "repositories",
              repositories: observedHeads.repositories,
            },
            reviewers: null,
          });
          if (result.status === "error") {
            setStale(result.error === "dashboard_action_stale");
            setError(actionErrorText(result));
            return;
          }
          const failed = result.results.find((row) => row.status !== "applied");
          if (failed) {
            setStale(failed.status === "conflict");
            setError(assignmentText(failed));
            return;
          }
        }
        await onSaved({
          kind: "repository",
          provider: defaultProfile
            ? {
                authMode: defaultProfile.authMode,
                credentialKind: defaultProfile.credentialKind,
              }
            : null,
        });
        return;
      }
      const repositoryIds =
        target.kind === "workspace"
          ? []
          : target.kind === "repository"
            ? [target.repository.id]
            : target.repositories.map((repository) => repository.id);
      let installedResults: readonly ProviderApiKeyRepositoryResult[] = [];
      if (
        source?.credentialKind === "managed_api_key" &&
        repositoryIds.length > 0 &&
        (needsKeyUpload ||
          repositoryIds.some(
            (id) => !source.managedKey?.installedRepositoryIds.includes(id),
          ))
      ) {
        const apiKey = draft.apiKey.trim();
        setDraft((current) => ({ ...current, apiKey: "" }));
        const installed = await installManagedProviderKey({
          workspaceId,
          authMode: source.authMode as
            | "mimo_token_plan_api_key"
            | "openrouter_api_key"
            | "claude_code_api_key",
          ...(needsKeyUpload ? { apiKey } : {}),
          repositoryIds,
        });
        installedResults = installed.results;
        setDeliveryResults(installedResults);
        await credentialCompletion.complete();
        if (
          repositoryIds.some(
            (id) =>
              installedResults.find((result) => result.repositoryId === id)
                ?.status !== "applied",
          )
        ) {
          setNotice(
            "Provider settings have not been changed. Finish key installation in the repositories below, then try again.",
          );
          return;
        }
      }
      if (adding && !makeDefault && source) {
        // Only added to the list: its review settings belong to selections.
        const created = await createProviderProfile({
          workspaceId,
          credential: credentialRequest(source, {
            bindingId: gatewayAccount?.binding?.id ?? "",
            gatewayProfileRef: gatewayAccount?.profileId ?? "",
            repositoryId: "",
          }),
          model: model.trim(),
        });
        if (created.status === "error") {
          setError(actionErrorText(created));
          return;
        }
        if (created.created === false) {
          setNotice("This provider is already in the list.");
          return;
        }
        await onSaved({ kind: "workspace", madeDefault: false });
        return;
      }
      // Existing selections retain their explicit saved settings. Catalog outages
      // must not turn an omitted/default effort into a new inferred value.
      const fitted = source
        ? fitProviderSelectionSettings({
            authMode: authMode!,
            model,
            settings: settings!,
            connection: gatewayProfile?.connection,
            gatewayProfileRef: gatewayProfile?.id,
          })
        : settings!;
      const storedSelection =
        choice.kind === "profile"
          ? repositoryView?.selection?.profileId === choice.profileId
            ? repositoryView.selection
            : view.defaultSelection?.profileId === choice.profileId
              ? view.defaultSelection
              : null
          : null;
      const result = await saveProviderRoster({
        workspaceId,
        expectedWorkspaceVersion: observedHeads.workspaceVersion,
        target:
          target.kind === "workspace"
            ? { kind: "workspace" }
            : {
                kind: "repositories",
                repositories: observedHeads.repositories,
              },
        reviewers: [
          {
            provider:
              choice.kind === "profile"
                ? { kind: "profile", profileId: choice.profileId }
                : {
                    kind: "new",
                    credential: credentialRequest(source!, {
                      bindingId: gatewayAccount?.binding?.id ?? "",
                      gatewayProfileRef: gatewayAccount?.profileId ?? "",
                      repositoryId: repositoryIds[0] ?? "",
                    }),
                    model: model.trim(),
                  },
            settings: {
              ...fitted,
              requiredHealthy: storedSelection?.requiredHealthy ?? true,
            },
          },
        ],
      });
      if (result.status === "error") {
        setStale(result.error === "dashboard_action_stale");
        setError(actionErrorText(result));
        return;
      }
      if (result.results.some((row) => row.status === "conflict")) {
        setStale(true);
        setError(dashboardErrorText("dashboard_action_stale"));
        return;
      }
      if (target.kind === "repositories") {
        await onSaved({
          kind: "results",
          results: result.results,
          deliveryResults: installedResults,
        });
        return;
      }
      if (target.kind === "repository") {
        const outcome = result.results[0];
        if (outcome && outcome.status !== "applied") {
          setError(assignmentText(outcome));
          return;
        }
        await onSaved({
          kind: "repository",
          provider: {
            authMode: authMode!,
            credentialKind: (source ?? profile)!.credentialKind,
          },
        });
        return;
      }
      await onSaved({ kind: "workspace", madeDefault: true });
    } catch (caught) {
      setError(
        dashboardErrorText(
          caught instanceof Error ? caught.message : "dashboard_action_failed",
        ),
      );
    } finally {
      setPending(false);
      onLockedChange(false);
    }
  }

  const visibleSources = view.sources;
  // Adding to the list only: the review settings belong to selections.
  const modelOnly = adding && !makeDefault;
  const groupValue =
    choice === null
      ? null
      : choice.kind === "default"
        ? defaultChoice
        : choice.kind === "profile"
          ? choice.profileId
          : newProviderChoice;
  const listedProfiles = view.profiles.filter(
    (candidate) =>
      !(offersDefault && candidate.id === view.defaultSelection?.profileId) ||
      repositoryView?.selection?.profileId === candidate.id,
  );
  // One reason refusing every choice (such as admin-only Access rights) is
  // said once, not under each option.
  const newProviderDecision: ProviderSetupDecision = firstAllowedSource(
    visibleSources,
  )
    ? { allowed: true }
    : (visibleSources[0]?.decision ?? { allowed: true });
  const choiceDecisions: readonly ProviderSetupDecision[] = [
    ...(offersDefault && defaultProfile && repositoryView
      ? [repositoryView.useDefault]
      : []),
    ...listedProfiles.map((option) => option.decision),
    newProviderDecision,
  ];
  const sharedDenial =
    !adding &&
    !firstProvider &&
    choiceDecisions.every(
      (candidate) =>
        !candidate.allowed &&
        !choiceDecisions[0]!.allowed &&
        candidate.reason === choiceDecisions[0]!.reason,
    )
      ? choiceDecisions[0]!
      : null;
  const reasonOf = (candidate: ProviderSetupDecision | undefined) =>
    sharedDenial ? undefined : deniedText(candidate);

  return (
    <div className="grid gap-6">
      {!mutationsEnabled ? (
        <p role="status" className="text-sm text-amber-100/85">
          Changes are turned off for this dashboard.
        </p>
      ) : null}
      {target.kind === "repositories" ? (
        <RepositoryList repositories={target.repositories} />
      ) : null}

      {(adding || firstProvider) && !firstAllowedSource(visibleSources) ? (
        <p className="text-sm text-amber-100/85">
          {deniedText(visibleSources[0]?.decision)}
        </p>
      ) : null}

      {firstProvider ? (
        <h3 className="text-sm font-semibold text-cyan-50">
          Add the first provider
        </h3>
      ) : null}
      {sharedDenial ? (
        <p role="status" className="text-sm text-amber-100/85">
          {deniedText(sharedDenial)}
        </p>
      ) : null}
      {adding || (firstProvider && choice?.kind === "new") ? null : (
        <section className="grid gap-3">
          <h3 className="text-sm font-semibold text-cyan-50">
            Choose a provider
          </h3>
          <RadioCardGroup
            label="Provider"
            value={groupValue}
            disabled={pending || connectLocked}
            onValueChange={(value) => {
              if (value === defaultChoice) choose({ kind: "default" });
              else if (value === newProviderChoice)
                choose({ kind: "new", source: null });
              else choose({ kind: "profile", profileId: value });
            }}
          >
            {offersDefault && defaultProfile ? (
              <RadioCard
                value={defaultChoice}
                icon={
                  <ProviderAuthLogoFrame
                    authMode={defaultProfile.authMode}
                    providerId={defaultProfile.providerId}
                  />
                }
                title={`Workspace default: ${defaultProfile.label}`}
                description={`${sourceTitle(defaultProfile.credentialKind, defaultProfile.authMode)} · ${defaultProfile.model}. Follows the default when it changes.`}
                meta={
                  repositoryView?.source === "workspace" ? (
                    <Badge tone="success" size="xs">
                      In use
                    </Badge>
                  ) : null
                }
                disabled={!repositoryView?.useDefault.allowed}
                disabledReason={reasonOf(repositoryView?.useDefault)}
              />
            ) : null}
            {listedProfiles.map((option) => (
              <ProfileCard
                key={option.id}
                option={option}
                inUse={
                  target.kind === "workspace"
                    ? option.isDefault
                    : repositoryView?.selection?.profileId === option.id
                }
                bulk={target.kind === "repositories"}
                total={repositoryIds(target).length}
                disabledReason={reasonOf(option.decision)}
              />
            ))}
            <RadioCard
              value={newProviderChoice}
              title="Add a new provider"
              description="Connect an account, a key or a subscription. It is added to this workspace's providers."
              disabled={!firstAllowedSource(visibleSources)}
              disabledReason={reasonOf(newProviderDecision)}
            />
          </RadioCardGroup>
        </section>
      )}

      {choice?.kind === "new" ? (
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
                provider.githubSource === null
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
            onValueChange={(value) =>
              chooseSetupProvider(value, "reviewrouter")
            }
          />
          {setupProvider === "claude-code" &&
          (!nativeProvider(setupProvider) ||
            keyStorage === "github_secrets") ? (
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
                getSetupProvider(setupProvider).githubSource !== null
              }
            />
          ) : null}
          {setupProvider &&
          ((keyStorage === "github_secrets" &&
            (getSetupProvider(setupProvider).credentialKind === "api_key" ||
              (setupProvider === "claude-code" &&
                claudeMethod === "api_key"))) ||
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
                      !automaticDeliveryAvailable(
                        managedSourceFor(setupProvider),
                      )
                    }
                    disabledReason={
                      automaticDeliveryAvailable(
                        managedSourceFor(setupProvider),
                      )
                        ? undefined
                        : target.kind === "workspace" &&
                            !managedSourceFor(setupProvider)?.managedKey
                              ?.uploaded
                          ? "Choose repositories for the first installation."
                          : deniedText(
                              managedSourceFor(setupProvider)?.decision,
                            )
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
                  Actions secret in each selected repository. Claude Code runs
                  in the repository's CI, not on ReviewRouter servers.
                </p>
              ) : (
                <p className="text-sm leading-6 text-slate-300">
                  Add the API key directly in each repository's GitHub Actions
                  secrets. Repository setup shows the exact secret name and
                  checks its availability.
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
                      ...(setupProvider === "claude-code"
                        ? { claudeMethod }
                        : {}),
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
          {source?.key === "gateway_binding" &&
          gatewayAccountList.length > 0 ? (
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
              hint="This connected account is reused. Credentials stay on the ReviewRouter server."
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
              {gatewayOptions.loading &&
              !gatewayAccount &&
              !finishingConnection ? (
                <p role="status" className="text-sm text-slate-400">
                  Loading available accounts…
                </p>
              ) : gatewayReadFailed ? (
                <GatewayAccountListStatus
                  accounts={gatewayOptions}
                  busy={pending}
                />
              ) : gatewayAccountList.length === 0 &&
                gatewayInventoryIncomplete ? (
                <p role="status" className="text-sm text-slate-400">
                  No matching accounts on this page. Load more accounts to
                  continue.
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
      ) : null}

      {authMode && settings && credentialReady ? (
        <section
          className={
            modelOnly
              ? "grid gap-4"
              : "grid gap-4 border-t border-cyan-200/10 pt-5"
          }
        >
          {modelOnly ? null : (
            <h3 className="text-sm font-semibold text-cyan-50">
              Model and review settings
            </h3>
          )}
          {modelOnly ? (
            <ProviderModelPicker
              status={modelStatus}
              model={model}
              onModelChange={chooseModel}
              modelOptions={sourceModelOptions}
              modelChoice="catalog"
              allowCustomModel={source?.key !== "gateway_binding"}
              disabled={pending || !mutationsEnabled}
              emptyListPlaceholder="No models available for this account"
            />
          ) : (
            <ProviderModelFields
              authMode={authMode}
              model={model}
              modelStatus={modelStatus}
              settingsReady={settingsReady}
              emptyListPlaceholder="No models available for this account"
              onModelChange={source ? chooseModel : null}
              modelOptions={sourceModelOptions}
              modelChoice="catalog"
              allowCustomModel={source?.key !== "gateway_binding"}
              settings={settings}
              hasSavedSettings={hasStoredSettings}
              hasEditedSettings={settingsEdited}
              onSettingsChange={(next) => {
                setSettingsEdited(true);
                setSettings(next);
              }}
              connection={gatewayProfile?.connection}
              gatewayProfileRef={gatewayProfile?.id}
              agentProfileOptions={agentProfileOptions}
              disabled={
                pending || !mutationsEnabled || choice?.kind === "default"
              }
            />
          )}
          {!modelOnly &&
          authMode === "codex_account_gateway" &&
          model.trim() &&
          !settingsReady ? (
            <GatewayReviewSettingsStatus
              accounts={gatewayOptions}
              account={resolvedGatewayAccount}
              profile={gatewayProfile}
              bindingId={gatewayBindingId}
            />
          ) : null}
          {modelOnly ? (
            <p className="text-xs leading-5 text-slate-400">
              Review depth and similar settings are chosen where the provider is
              used.
            </p>
          ) : null}
          {authMode === "codex_account_gateway" && gatewayBindingId ? (
            <GatewayConnectionTest
              bindingId={gatewayBindingId}
              account={resolvedGatewayAccount}
              model={model.trim()}
              available={
                gatewayAccountList.some(
                  (account) => account.binding?.id === gatewayBindingId,
                ) && (gatewayProfile?.models ?? []).includes(model.trim())
              }
            />
          ) : null}
          {choice?.kind === "default" ? (
            <p className="text-xs leading-5 text-slate-400">
              The workspace default decides these settings.
            </p>
          ) : profile && !source ? (
            <p className="text-xs leading-5 text-slate-400">
              The model belongs to the provider and is changed in Providers, for
              everyone who uses it. The settings above apply only here.
            </p>
          ) : null}
        </section>
      ) : null}

      {decision && !decision.allowed && !sharedDenial ? (
        <p className="text-sm text-amber-100/85">{deniedText(decision)}</p>
      ) : null}
      {selectedDefaultUnavailable ? (
        <p role="status" className="text-sm text-amber-100/85">
          The workspace default is no longer available. Choose a provider to
          continue.
        </p>
      ) : null}
      {deliveryResults.length > 0 ? (
        <ManagedKeyResults results={deliveryResults} />
      ) : null}
      {error ? (
        <p role="alert" className="text-sm leading-6 text-red-100">
          {error}
        </p>
      ) : null}
      {stale ? (
        <div className="grid gap-2">
          <p className="text-sm text-slate-300">
            Your draft is kept. Reload the saved choices to review the changes
            before saving.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-fit"
            disabled={pending || connectLocked}
            onClick={() => void onReload()}
          >
            Reload saved choices
          </Button>
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm leading-6 text-slate-200">
          {notice}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-cyan-200/10 pt-4">
        <Button
          type="button"
          size="sm"
          disabled={!canSave || unchanged || stale}
          aria-busy={pending}
          onClick={() => void save()}
        >
          {pending
            ? "Saving..."
            : adding
              ? makeDefault
                ? "Add and make default"
                : "Add provider"
              : target.kind === "workspace"
                ? "Set as default"
                : target.kind === "repositories"
                  ? source?.credentialKind === "managed_api_key"
                    ? `Install key and use for ${repositoryCountLabel(target.repositories.length)}`
                    : `Use for ${repositoryCountLabel(target.repositories.length)}`
                  : choice?.kind === "default"
                    ? "Use the workspace default"
                    : source?.credentialKind === "managed_api_key"
                      ? "Install key and use for this repository"
                      : "Use for this repository"}
        </Button>
      </div>
    </div>
  );
}

function RepositoryList({
  repositories,
}: {
  readonly repositories: readonly Readonly<{ id: string; fullName: string }>[];
}): React.ReactElement {
  const shown = repositories.slice(0, 6);
  return (
    <p className="text-sm leading-6 text-slate-300">
      {shown.map((repository) => repository.fullName).join(", ")}
      {repositories.length > shown.length
        ? ` and ${repositories.length - shown.length} more`
        : ""}
    </p>
  );
}
