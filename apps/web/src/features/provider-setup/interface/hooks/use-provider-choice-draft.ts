"use client";

import { useMemo, useState } from "react";
import { getDefaultProviderConfigForAuthMode } from "@reviewrouter/features-review-providers";
import {
  type ApiKeySetupIntent,
  type ApiKeyStorage,
  setupProviderChoices,
  getSetupProvider as setupProviderDefinition,
  setupProviderForSource,
  type SetupProviderId,
  type ProviderSourceKey,
} from "../../../provider-catalog/public";
import type {
  ProviderSelectionSettings,
  ProviderSetupView,
  ProviderSourceOption,
} from "../../application/provider-setup-model";
import {
  type ProviderSetupDialogTarget,
  repositoryIds,
} from "../../application/provider-setup-target";
import {
  type Choice,
  type DraftProvider,
  selectionSettings,
} from "../../application/provider-choice-model";
import { defaultProviderSelectionSettings } from "../components/provider-model-fields";

export function useProviderChoiceDraft({
  target,
  view,
  adding,
  initialProfileId,
  initialIntent,
}: {
  readonly target: ProviderSetupDialogTarget;
  readonly view: ProviderSetupView;
  readonly adding: boolean;
  readonly initialProfileId: string | undefined;
  readonly initialIntent?: ApiKeySetupIntent | undefined;
}) {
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

  return {
    observedHeads,
    repositoryView,
    defaultProfile,
    offersDefault,
    firstProvider,
    startOf,
    choice,
    setChoice,
    providerChoices,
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
    setMakeDefault,
    modelTouched,
    setModelTouched,
    source,
    profile,
    managedSourceFor,
    automaticDeliveryAvailable,
    githubSourceFor,
  };
}

export type ProviderChoiceDraft = ReturnType<typeof useProviderChoiceDraft>;
