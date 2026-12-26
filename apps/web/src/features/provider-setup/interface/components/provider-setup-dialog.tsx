"use client";

import { Badge, Button, RadioCard, RadioCardGroup } from "@reviewrouter/ui";
import { ProviderAuthLogoFrame } from "../../../provider-catalog/ui";
import { GatewayConnectionTest } from "../../../account-gateway/ui";
import {
  repositoryCountLabel,
  type ProviderSetupDecision,
} from "../../application/provider-setup-model";
import { sourceTitle } from "../../application/provider-credential-source";
import { repositoryIds } from "../../application/provider-setup-target";
import {
  newProviderChoice,
  defaultChoice,
  firstAllowedSource,
} from "../../application/provider-choice-model";
import { deniedText } from "../../application/provider-setup-dialog-copy";
import { ProviderCredentialChoice } from "./provider-credential-choice";
import { ManagedKeyResults } from "./managed-key-results";
import { GatewayReviewSettingsStatus } from "./gateway-account-status";
import {
  ProviderModelFields,
  ProviderModelPicker,
} from "./provider-model-fields";
import { ProfileCard } from "./provider-profile-card";
import {
  useProviderChoiceController,
  type ProviderChoiceStepProps,
} from "../hooks/use-provider-choice-controller";

export function ProviderChoiceStep(
  props: ProviderChoiceStepProps,
): React.ReactElement {
  const {
    workspaceId,
    onReload,
    target,
    adding,
    view,
    mutationsEnabled,
    agentProfileOptions,
  } = props;
  const {
    repositoryView,
    defaultProfile,
    offersDefault,
    firstProvider,
    choice,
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
    githubSourceFor,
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
    authMode,
    settings,
    credentialReady,
    modelStatus,
    model,
    chooseModel,
    sourceModelOptions,
    settingsReady,
    hasStoredSettings,
    settingsEdited,
    gatewayProfile,
    resolvedGatewayAccount,
    gatewayBindingId,
    profile,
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
  } = useProviderChoiceController(props);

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
              description={
                view.gatewayOnly
                  ? "Connect a Gateway account to this workspace."
                  : "Connect an account, a key or a subscription. It is added to this workspace's providers."
              }
              disabled={!firstAllowedSource(visibleSources)}
              disabledReason={reasonOf(newProviderDecision)}
            />
          </RadioCardGroup>
        </section>
      )}

      {choice?.kind === "new" ? (
        <ProviderCredentialChoice
          adding={adding}
          firstProvider={firstProvider}
          providerChoices={providerChoices}
          setupProvider={setupProvider}
          storageAvailabilityFor={storageAvailabilityFor}
          pending={pending}
          connectLocked={connectLocked}
          chooseSetupProvider={chooseSetupProvider}
          nativeProvider={nativeProvider}
          keyStorage={keyStorage}
          claudeMethod={claudeMethod}
          getSetupProvider={getSetupProvider}
          storageAvailability={storageAvailability}
          source={source}
          managedSourceFor={managedSourceFor}
          automaticDeliveryAvailable={automaticDeliveryAvailable}
          target={target}
          view={view}
          githubSourceFor={githubSourceFor}
          workspaceId={workspaceId}
          needsKeyUpload={needsKeyUpload}
          inline={inline}
          gatewayInventoryEmpty={gatewayInventoryEmpty}
          gatewayInventoryIncomplete={gatewayInventoryIncomplete}
          gatewayAccountList={gatewayAccountList}
          gatewayAccount={gatewayAccount}
          gatewayOptions={gatewayOptions}
          finishingConnection={finishingConnection}
          gatewayReadFailed={gatewayReadFailed}
          draft={draft}
          setSettingsEdited={setSettingsEdited}
          setModelTouched={setModelTouched}
          setSettings={setSettings}
          setDraft={setDraft}
          makeDefault={makeDefault}
          sourceDecision={sourceDecision}
          setMakeDefault={setMakeDefault}
        />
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
