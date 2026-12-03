"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import type {
  ProviderApiKeyRepositoryResult,
  ProviderSecretSetupGuidance,
} from "@reviewrouter/features-provider-setup";
import {
  getDefaultProviderConfigForAuthMode,
  providerKindForAuthMode,
  type ProviderAuthMode,
  type ReviewModelOption,
} from "@reviewrouter/features-review-providers";
import {
  Badge,
  Button,
  Checkbox,
  DialogBackdrop,
  DialogCloseButton,
  DialogDescription,
  DialogPopup,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
  LinkButton,
  RadioCard,
  RadioCardGroup,
  SelectField,
  TextField,
} from "@reviewrouter/ui";
import type { ProviderCredentialKind } from "@reviewrouter/features-review-config/workspace-provider-profile";
import type { UserCiSecretAuthMode } from "@reviewrouter/features-review-config/workspace-provider-profile";
import {
  apiKeySetupHref,
  consumeApiKeySetupIntent,
  type ApiKeySetupIntent,
  type ApiKeyStorage,
} from "../../../src/features/provider-catalog/application/api-key-storage";
import { GatewayReviewerRoster } from "./gateway-reviewer-roster";
import { ApiKeyStorageChoice } from "../../../src/features/provider-catalog/interface/components/api-key-storage-choice";
import { ProviderCards } from "./provider-cards";
import {
  setupProviderChoices,
  getSetupProvider as setupProviderDefinition,
  setupProviderForSource,
  setupProviderForGatewayProfile,
  connectsInProviderDialog,
  type SetupProviderId,
} from "../../../src/features/provider-catalog/application/setup-provider";
import {
  gatewayProviderModelOptions,
  suggestedModel,
} from "../../../src/features/provider-setup/provider-model-options";
import {
  InlineGatewayConnect,
  useInlineGatewayConnect,
} from "./gateway-credential-section";
import { ManagedKeyResults } from "./managed-key-results";
import { GatewayAccountLoadMore } from "./gateway-account-load-more";
import {
  credentialStepLabel,
  credentialStepOf,
  providerSetupDenialText,
  repositoryCountLabel,
  sourceTitle,
  type CredentialStepKind,
  type ProviderProfileOption,
  type ProviderSelectionSettings,
  type ProviderSetupDecision,
  type ProviderSetupView,
  type ProviderSourceKey,
  type ProviderSourceOption,
} from "../../../src/features/provider-setup/provider-setup-model";
import type {
  AccountsPage,
  AccountsResult,
} from "../../../src/features/account-gateway/adapters/server/account-gateway-accounts";
import { getGatewaySetupAccounts } from "../../../src/server/dashboard-provider-setup-readiness";
import type { GatewayAgentProfileOption } from "../../../src/features/account-gateway/adapters/server/gateway-agent-profile-options";
import { personalAccountOriginText } from "../../../src/features/account-gateway/features/personal/application/personal-accounts";
import { dashboardErrorText } from "../dashboard-copy";
import {
  dashboardPath,
  dashboardSectionHref,
} from "../../../src/features/dashboard-navigation/application/dashboard-section";
import { GatewayConnectionTest } from "../../../src/features/account-gateway/interface/components/gateway-connection-test";
import { useGatewayModelAccounts } from "../../../src/features/account-gateway/interface/components/gateway-model-account-options";
import { GatewayModelCatalogStatus } from "../../../src/features/account-gateway/interface/components/gateway-model-catalog-status";
import {
  GatewayAccountListStatus,
  GatewayReviewSettingsStatus,
} from "./gateway-account-status";
import { AccountProviderLogo } from "../../../src/features/account-gateway/interface/components/account-identity";
import { ProviderAuthLogoFrame } from "../../../src/features/provider-catalog/interface/components/provider-auth-logo";
import {
  ProviderModelCatalogStatus,
  useProviderModelCatalogs,
} from "../../../src/features/account-gateway/interface/components/provider-model-catalog";
import type { ProviderSetupAssignmentResult } from "../provider-setup-actions";
import {
  CiSecretDelivery,
  ManagedKeyDelivery,
  RotatingProviderDelivery,
  type OrganizationSecretPolicy,
} from "./provider-credential-delivery";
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
  useProviderSetupView,
} from "./provider-setup-api";

/** Server-rendered facts of one repository the dialog may need offline. */
export type ProviderSetupRepositoryContext = Readonly<{
  id: string;
  fullName: string;
  visibility: string;
  /** Write access, needed to add or confirm its credentials. */
  canManageCredentials: boolean;
  /** The provider it reviews with now; null when none applies. */
  effective: Readonly<{
    authMode: ProviderAuthMode;
    credentialKind: ProviderCredentialKind;
  }> | null;
  secretGuidance: Readonly<
    Partial<Record<UserCiSecretAuthMode, ProviderSecretSetupGuidance>>
  > | null;
  organizationLogin: string | null;
  organizationSecretPolicy: OrganizationSecretPolicy | null;
  rotatingEnabled: boolean;
}>;

export type ProviderSetupDialogTarget =
  | Readonly<{ kind: "workspace" }>
  | Readonly<{ kind: "repository"; repository: ProviderSetupRepositoryContext }>
  | Readonly<{
      kind: "repositories";
      repositories: readonly Readonly<{ id: string; fullName: string }>[];
    }>;

export type ProviderSetupDialogProps = Readonly<{
  workspaceId: string;
  target: ProviderSetupDialogTarget;
  /**
   * `choose` (default) picks the provider of the target. `add`, for the
   * workspace target only, adds a new provider to the workspace list and may
   * also make it the default.
   */
  mode?: "choose" | "add";
  /** Workspace target: the provider to offer first, such as "Make default". */
  initialProfileId?: string;
  /** Which part opens first; credentials only for one repository. */
  initialStep?: "provider" | "credentials";
  triggerLabel: ReactNode;
  triggerVariant?: "solid" | "soft" | "outline" | "ghost";
  triggerSize?: "sm" | "md" | "lg";
  triggerClassName?: string;
  triggerDisabled?: boolean;
  triggerTitle?: string;
  /** The element that says why the trigger is disabled, if any. */
  triggerDescribedBy?: string;
  mutationsEnabled: boolean;
  modelOptions: readonly ReviewModelOption[];
  gatewayAccounts: AccountsResult<AccountsPage> | undefined;
  agentProfileOptions: readonly GatewayAgentProfileOption[];
  /** Called once the dialog closes after it saved something. */
  onSaved?: () => void;
  /** Validated navigation hints; never an authorization source. */
  initialIntent?: ApiKeySetupIntent | undefined;
  initiallyOpen?: boolean;
}>;

type Choice =
  | Readonly<{ kind: "default" }>
  | Readonly<{ kind: "profile"; profileId: string }>
  | Readonly<{ kind: "new"; source: ProviderSourceKey | null }>;

type DraftProvider = Readonly<{
  model: string;
  bindingId: string;
  apiKey: string;
}>;

const newProviderChoice = "__new__";
const defaultChoice = "__default__";

/**
 * The single place to choose a review provider: for the workspace default,
 * for one repository, or for several at once. The target is fixed by the
 * caller; the dialog never asks which repositories it is for.
 */
export function ProviderSetupDialog(
  props: ProviderSetupDialogProps,
): React.ReactElement {
  const [open, setOpen] = useState(props.initiallyOpen === true);
  useEffect(() => {
    if (props.initiallyOpen) consumeApiKeySetupIntent();
  }, [props.initiallyOpen]);
  const [locked, setLocked] = useState(false);
  // The target the dialog opened with: a selection the page clears after a
  // save must not retarget the dialog or the results it still shows.
  const [openedTarget, setOpenedTarget] = useState(props.target);
  const saved = useRef(false);
  const close = () => {
    setOpen(false);
    if (saved.current) {
      saved.current = false;
      props.onSaved?.();
    }
  };
  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setOpenedTarget(props.target);
          saved.current = false;
          setOpen(true);
          return;
        }
        if (!locked) close();
      }}
    >
      <DialogTrigger
        render={
          <Button
            type="button"
            variant={props.triggerVariant ?? "outline"}
            size={props.triggerSize ?? "sm"}
            className={props.triggerClassName}
            disabled={props.triggerDisabled}
            title={props.triggerTitle}
            aria-describedby={props.triggerDescribedBy}
          />
        }
      >
        {props.triggerLabel}
      </DialogTrigger>
      <DialogPortal>
        <DialogBackdrop />
        <DialogPopup className="w-[min(96vw,64rem)] p-0 [overflow-wrap:anywhere] [&_pre]:[overflow-wrap:anywhere]">
          <DialogCloseButton label="Close provider setup" disabled={locked} />
          {open ? (
            <ProviderSetupDialogBody
              {...props}
              target={openedTarget}
              locked={locked}
              onSaved={() => {
                saved.current = true;
              }}
              onLockedChange={setLocked}
              onClose={close}
            />
          ) : null}
        </DialogPopup>
      </DialogPortal>
    </DialogRoot>
  );
}

function ProviderSetupDialogBody({
  workspaceId,
  target,
  mode = "choose",
  initialProfileId,
  initialStep = "provider",
  mutationsEnabled,
  modelOptions,
  gatewayAccounts,
  agentProfileOptions,
  onSaved,
  locked,
  onLockedChange,
  onClose,
  initialIntent,
}: ProviderSetupDialogProps &
  Readonly<{
    locked: boolean;
    onLockedChange: (locked: boolean) => void;
    onClose: () => void;
  }>): React.ReactElement {
  const repositoryIds =
    target.kind === "workspace"
      ? []
      : target.kind === "repository"
        ? [target.repository.id]
        : target.repositories.map((repository) => repository.id);
  const view = useProviderSetupView({
    workspaceId,
    repositoryIds,
    enabled: true,
  });
  const completion = useProviderSetupCompletion(workspaceId);
  const repository = target.kind === "repository" ? target.repository : null;
  const [step, setStep] = useState<
    "provider" | "credentials" | "results" | "workspace_saved"
  >(
    initialStep === "credentials" && repository?.effective
      ? "credentials"
      : "provider",
  );
  const [credentialBusy, setCredentialBusy] = useState(false);
  const [chooseOther, setChooseOther] = useState(false);
  const [chooseRoster, setChooseRoster] = useState(false);
  const [choiceVersion, setChoiceVersion] = useState(0);
  // An open connect request (79) keeps the provider form mounted; the ref
  // also stops a reload that was already reading when the request started.
  const [connecting, setConnecting] = useState(false);
  const connectingNow = useRef(false);
  const handleConnecting = useCallback((value: boolean) => {
    connectingNow.current = value;
    setConnecting(value);
  }, []);
  const openedRoster = useRef<boolean | null>(null);
  const [savedWorkspaceDefault, setSavedWorkspaceDefault] = useState(false);
  const handleCredentialBusy = useCallback(
    (busy: boolean) => {
      setCredentialBusy(busy);
      onLockedChange(busy);
    },
    [onLockedChange],
  );
  // A save that moves on replaces the content under the focus. Move focus in
  // the next frame, after the dialog's queued opening autofocus has run.
  const stepNav = useRef<HTMLOListElement>(null);
  const handledStep = useRef(step);
  useEffect(() => {
    if (step === handledStep.current) return;
    handledStep.current = step;
    // A completed save/result focuses its own content, not a stale step button.
    if (step === "results" || step === "workspace_saved") return;
    const frame = requestAnimationFrame(() => {
      stepNav.current
        ?.querySelector<HTMLButtonElement>('[aria-current="step"]')
        ?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [step]);
  // What the repository uses after a save, before the page refreshes.
  const [saved, setSaved] = useState<{
    readonly authMode: ProviderAuthMode;
    readonly credentialKind: ProviderCredentialKind;
  } | null>(null);
  const [results, setResults] = useState<
    readonly ProviderSetupAssignmentResult[]
  >([]);
  const [deliveryResults, setDeliveryResults] = useState<
    readonly ProviderApiKeyRepositoryResult[]
  >([]);
  const effective = saved ?? repository?.effective ?? null;
  const credentialStep =
    repository && effective ? credentialStepOf(effective) : null;

  if (openedRoster.current === null && view.data) {
    const current =
      target.kind === "repository"
        ? view.data.repositories.find((row) => row.id === target.repository.id)
        : null;
    const own =
      current?.selections ?? (current?.selection ? [current.selection] : []);
    const selections = own.length
      ? own
      : (view.data.defaultSelections ??
        (view.data.defaultSelection ? [view.data.defaultSelection] : []));
    openedRoster.current =
      (selections.length > 0 &&
        selections.every(
          (selection) =>
            view.data!.profiles.find(
              (profile) => profile.id === selection.profileId,
            )?.authMode === "codex_account_gateway",
        )) ||
      view.data.profiles.some(
        (profile) =>
          profile.id === initialProfileId &&
          profile.authMode === "codex_account_gateway",
      );
  }
  const adding = mode === "add" && target.kind === "workspace";
  const title = adding
    ? "Add a provider"
    : target.kind === "workspace"
      ? "Workspace default provider"
      : target.kind === "repository"
        ? `Provider for ${target.repository.fullName}`
        : `Provider for ${repositoryCountLabel(target.repositories.length)}`;
  const description = adding
    ? "It joins this workspace's providers. Repositories use it once it is chosen for them or made the default."
    : target.kind === "workspace"
      ? "Repositories without a provider of their own inherit this choice. Finish their connection and workflow setup in Repositories."
      : target.kind === "repository"
        ? step === "credentials"
          ? "Add the credential this provider needs in this repository."
          : "Choose which AI provider reviews pull requests in this repository."
        : "Every selected repository gets this provider. The workspace default does not change.";

  return (
    <div className="grid">
      <div className="border-b border-cyan-200/10 px-5 pb-4 pt-5 pr-14 sm:px-6">
        <DialogTitle className="text-xl text-cyan-50">{title}</DialogTitle>
        <DialogDescription className="text-sm leading-6 text-slate-300">
          {description}
        </DialogDescription>
        {repository && credentialStep ? (
          <nav aria-label="Provider setup steps" className="mt-4">
            <ol
              ref={stepNav}
              className="inline-flex rounded-xl border border-cyan-200/12 bg-slate-950/50 p-1"
            >
              <li>
                <StepButton
                  current={step === "provider"}
                  disabled={locked || connecting}
                  onSelect={() => setStep("provider")}
                >
                  1. Provider
                </StepButton>
              </li>
              <li>
                <StepButton
                  current={step === "credentials"}
                  disabled={locked || connecting}
                  onSelect={() => setStep("credentials")}
                >
                  2. {credentialStepLabel(credentialStep)}
                </StepButton>
              </li>
            </ol>
          </nav>
        ) : null}
      </div>
      <div className="px-5 py-5 sm:px-6">
        {step === "credentials" && repository && credentialStep ? (
          <div className="grid gap-5">
            <CredentialStep
              workspaceId={workspaceId}
              repository={repository}
              credentialStep={credentialStep}
              authMode={effective!.authMode}
              view={view.data}
              onInstalled={() => void completion.complete()}
              onBusyChange={handleCredentialBusy}
            />
            <div className="border-t border-cyan-200/10 pt-4">
              {credentialBusy ? (
                <Button type="button" variant="outline" size="sm" disabled>
                  Back to repository setup
                </Button>
              ) : (
                <LinkButton
                  href={`${dashboardPath({
                    section: "repositories",
                    workspace: workspaceId,
                    repository: repository.fullName,
                  })}#dashboard-section-content`}
                  variant="outline"
                  size="sm"
                  onClick={refreshCurrentSetupPage}
                >
                  Back to repository setup
                </LinkButton>
              )}
            </div>
          </div>
        ) : step === "workspace_saved" ? (
          <WorkspaceSaveResult
            workspaceId={workspaceId}
            madeDefault={savedWorkspaceDefault}
            onDone={onClose}
          />
        ) : step === "results" ? (
          <AssignmentResults
            results={results}
            deliveryResults={deliveryResults}
            onDone={onClose}
          />
        ) : view.isPending ? (
          <p role="status" className="text-sm text-slate-400">
            Loading providers...
          </p>
        ) : view.isError && !view.data ? (
          <div role="alert" className="grid gap-3 text-sm text-red-100">
            <p>{viewErrorText(view.error)}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              onClick={() => void view.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : (
          <div className="grid gap-5">
            {view.isError ? (
              <div role="alert" className="grid gap-3 text-sm text-red-100">
                <p>
                  {viewErrorText(view.error)} Your choices are kept. Try again
                  before saving.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  onClick={() => void view.refetch()}
                >
                  Try again
                </Button>
              </div>
            ) : null}
            {!adding &&
            !chooseOther &&
            (chooseRoster || openedRoster.current) ? (
              <GatewayReviewerRoster
                workspaceId={workspaceId}
                target={target}
                view={view.data!}
                initialProfileId={initialProfileId}
                gatewayAccounts={gatewayAccounts}
                modelOptions={modelOptions}
                agentProfileOptions={agentProfileOptions}
                mutationsEnabled={mutationsEnabled}
                readUnavailable={view.isError}
                onLockedChange={onLockedChange}
                onRefresh={async () => (await view.refetch()).data}
                onChooseOther={() => setChooseOther(true)}
                onSaved={async (assignments) => {
                  await completion.complete();
                  onSaved?.();
                  if (target.kind === "repositories") {
                    setResults(assignments);
                    setStep("results");
                  } else onClose();
                }}
              />
            ) : (
              <>
                {!adding &&
                view.data!.sources.some(
                  (source) => source.key === "gateway_binding",
                ) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-fit"
                    disabled={locked || connecting}
                    onClick={() => {
                      setChooseOther(false);
                      setChooseRoster(true);
                    }}
                  >
                    Configure connected-account reviewers
                  </Button>
                ) : null}
                <ProviderChoiceStep
                  key={choiceVersion}
                  onReload={async () => {
                    const latest = await view.refetch();
                    if (latest.isSuccess && !connectingNow.current)
                      setChoiceVersion((value) => value + 1);
                  }}
                  workspaceId={workspaceId}
                  target={target}
                  adding={adding}
                  initialProfileId={initialProfileId}
                  view={view.data!}
                  readUnavailable={view.isError}
                  mutationsEnabled={mutationsEnabled}
                  modelOptions={modelOptions}
                  gatewayAccounts={gatewayAccounts}
                  agentProfileOptions={agentProfileOptions}
                  onLockedChange={onLockedChange}
                  onConnectingChange={handleConnecting}
                  initialIntent={initialIntent}
                  onSaved={async (outcome) => {
                    await completion.complete();
                    onSaved?.();
                    if (outcome.kind === "workspace") {
                      setSavedWorkspaceDefault(outcome.madeDefault);
                      setStep("workspace_saved");
                      return;
                    }
                    if (outcome.kind === "results") {
                      setResults(outcome.results);
                      setDeliveryResults(outcome.deliveryResults ?? []);
                      setStep("results");
                      return;
                    }
                    if (outcome.kind === "repository" && outcome.provider) {
                      setSaved(outcome.provider);
                      if (credentialStepOf(outcome.provider)) {
                        setStep("credentials");
                        return;
                      }
                    }
                    onClose();
                  }}
                />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function WorkspaceSaveResult({
  workspaceId,
  madeDefault,
  onDone,
}: {
  readonly workspaceId: string;
  readonly madeDefault: boolean;
  readonly onDone: () => void;
}): React.ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Let the dialog's queued opening autofocus run before focusing the result.
    const frame = requestAnimationFrame(() => heading.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <section className="grid gap-4" aria-label="Provider saved">
      <div className="grid gap-2">
        <h3
          ref={heading}
          tabIndex={-1}
          className="text-base font-semibold text-cyan-50"
        >
          {madeDefault ? "Workspace default saved" : "Provider saved"}
        </h3>
        <p className="text-sm leading-6 text-slate-300">
          {madeDefault
            ? "Repositories without a provider of their own now inherit this choice."
            : "Choose this provider from a repository's setup when you want to use it."}{" "}
          Each repository still needs its workflow and connection ready before
          reviews can run.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <LinkButton
          href={dashboardSectionHref("repositories", workspaceId)}
          size="sm"
          onClick={refreshCurrentSetupPage}
        >
          Finish repository setup
        </LinkButton>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Done
        </Button>
      </div>
    </section>
  );
}

/** A return to the current repository must also close the modal and reread setup. */
function refreshCurrentSetupPage(event: MouseEvent<HTMLAnchorElement>): void {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const target = new URL(event.currentTarget.href);
  if (
    target.origin === window.location.origin &&
    target.pathname === window.location.pathname &&
    target.search === window.location.search
  ) {
    event.preventDefault();
    window.location.reload();
  }
}

/** One of the dialog's two steps; the current one carries `aria-current`. */
function StepButton({
  current,
  disabled = false,
  onSelect,
  children,
}: {
  readonly current: boolean;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
  readonly children: ReactNode;
}): React.ReactElement {
  return (
    <button
      type="button"
      aria-current={current ? "step" : undefined}
      disabled={disabled}
      onClick={onSelect}
      className={[
        "rounded-lg px-3 py-1.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60",
        current
          ? "bg-cyan-300/[0.12] text-cyan-50"
          : "text-slate-400 hover:text-cyan-50",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

type SaveOutcome =
  | Readonly<{
      kind: "repository";
      provider: Readonly<{
        authMode: ProviderAuthMode;
        credentialKind: ProviderCredentialKind;
      }> | null;
    }>
  | Readonly<{ kind: "workspace"; madeDefault: boolean }>
  | Readonly<{
      kind: "results";
      results: readonly ProviderSetupAssignmentResult[];
      deliveryResults?: readonly ProviderApiKeyRepositoryResult[];
    }>;

function ProviderChoiceStep({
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

function ProfileCard({
  option,
  inUse,
  bulk,
  total,
  disabledReason,
}: {
  readonly option: ProviderProfileOption;
  readonly inUse: boolean;
  readonly bulk: boolean;
  readonly total: number;
  readonly disabledReason: string | undefined;
}): React.ReactElement {
  return (
    <RadioCard
      value={option.id}
      icon={
        <ProviderAuthLogoFrame
          authMode={option.authMode}
          providerId={option.providerId}
        />
      }
      title={option.label}
      description={
        bulk && option.refusedRepositoryCount > 0
          ? `${sourceTitle(option.credentialKind, option.authMode)} · ${option.model}. Not allowed in ${option.refusedRepositoryCount} of ${repositoryCountLabel(total)}.`
          : `${sourceTitle(option.credentialKind, option.authMode)} · ${option.model}`
      }
      meta={
        <>
          {option.isDefault ? (
            <Badge tone="accent" size="xs">
              Default
            </Badge>
          ) : null}
          {inUse && !option.isDefault ? (
            <Badge tone="success" size="xs">
              In use
            </Badge>
          ) : null}
        </>
      }
      disabled={!option.decision.allowed}
      disabledReason={disabledReason}
    />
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

function CredentialStep({
  workspaceId,
  repository,
  credentialStep,
  authMode,
  view,
  onInstalled,
  onBusyChange,
}: {
  readonly workspaceId: string;
  readonly repository: ProviderSetupRepositoryContext;
  readonly credentialStep: CredentialStepKind;
  readonly authMode: ProviderAuthMode;
  readonly view: ProviderSetupView | undefined;
  readonly onInstalled: () => void;
  readonly onBusyChange: (busy: boolean) => void;
}): React.ReactElement {
  const common = {
    workspaceId,
    repositoryId: repository.id,
    repositoryFullName: repository.fullName,
  };
  switch (credentialStep) {
    case "ci_secret": {
      const ciAuthMode = authMode as UserCiSecretAuthMode;
      const guidance = repository.secretGuidance?.[ciAuthMode];
      return guidance ? (
        <CiSecretDelivery
          {...common}
          repositoryVisibility={repository.visibility}
          authMode={ciAuthMode}
          guidance={guidance}
          organizationLogin={repository.organizationLogin}
          organizationSecretPolicy={repository.organizationSecretPolicy}
          canManage={repository.canManageCredentials}
        />
      ) : (
        <p className="text-sm text-slate-300">
          Secrets are added on GitHub for GitHub repositories only.
        </p>
      );
    }
    case "managed_key": {
      const managedAuthMode = authMode as
        | "mimo_token_plan_api_key"
        | "openrouter_api_key"
        | "claude_code_api_key";
      const option = view?.sources.find(
        (candidate) => candidate.key === `managed_api_key:${managedAuthMode}`,
      );
      return (
        <ManagedKeyDelivery
          {...common}
          authMode={managedAuthMode}
          installed={
            option?.managedKey?.installedRepositoryIds.includes(
              repository.id,
            ) ?? false
          }
          installDecisionReason={
            option?.managedKey?.install.allowed === false
              ? deniedText(option.managedKey.install)
              : option
                ? null
                : "Loading..."
          }
          canManage={repository.canManageCredentials}
          onInstalled={onInstalled}
        />
      );
    }
    case "rotating":
      return (
        <RotatingProviderDelivery
          {...common}
          enabled={repository.rotatingEnabled}
          canManage={repository.canManageCredentials}
          onBusyChange={onBusyChange}
        />
      );
  }
}

function AssignmentResults({
  results,
  deliveryResults,
  onDone,
}: {
  readonly results: readonly ProviderSetupAssignmentResult[];
  readonly deliveryResults: readonly ProviderApiKeyRepositoryResult[];
  readonly onDone: () => void;
}): React.ReactElement {
  const applied = results.filter((result) => result.status === "applied");
  return (
    <div className="grid gap-4">
      <p role="status" className="text-sm text-slate-200">
        {applied.length === results.length
          ? results.length === 1
            ? "The provider is set for the repository."
            : `The provider is set for all ${results.length} repositories.`
          : `The provider is set for ${applied.length} of ${repositoryCountLabel(results.length)}.`}{" "}
        {deliveryResults.length > 0
          ? "The API key was installed before these provider settings were assigned. Finish each repository's workflow setup before running reviews."
          : "Repositories that need a secret or key show it as their next setup step."}
      </p>
      {deliveryResults.length > 0 ? (
        <ManagedKeyResults results={deliveryResults} />
      ) : null}
      <ul className="grid divide-y divide-cyan-200/10 border-y border-cyan-200/10">
        {results.map((result) => (
          <li
            key={result.repositoryId}
            className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-sm"
          >
            <span className="min-w-0 break-words font-semibold text-cyan-50">
              {result.fullName || result.repositoryId}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <Badge
                size="xs"
                tone={
                  result.status === "applied"
                    ? "success"
                    : result.status === "denied"
                      ? "warning"
                      : "danger"
                }
              >
                {result.status === "applied"
                  ? "Set"
                  : result.status === "denied"
                    ? "Not allowed"
                    : result.status === "conflict"
                      ? "Changed meanwhile"
                      : "Failed"}
              </Badge>
            </span>
            {result.status !== "applied" ? (
              <span className="w-full text-xs leading-5 text-slate-400">
                {assignmentText(result)}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="flex justify-end">
        <Button type="button" size="sm" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

function sourceDescription(option: ProviderSourceOption): string {
  switch (option.credentialKind) {
    case "gateway_binding":
      return "An account connected in Connections. The credential stays on the server; nothing is added to GitHub.";
    case "managed_api_key":
      return option.managedKey?.uploaded
        ? "ReviewRouter installs the saved key in each repository."
        : "An owner or admin pastes the key once; ReviewRouter installs it in each repository.";
    case "user_ci_secret":
      return option.authMode === "claude_code_oauth"
        ? "Use your Claude Code subscription. Add its token directly to GitHub Secrets during repository setup."
        : "You add the credential to the repository's GitHub secrets yourself.";
    case "repository_rotating":
      return "For this repository only. Connect from your computer; reviews refresh the session automatically. Finish the connection in repository setup.";
    case "hosted_pool":
      return "Uses this workspace's hosted Codex sessions.";
  }
}

function credentialRequest(
  source: ProviderSourceOption,
  refs: Readonly<{
    bindingId: string;
    gatewayProfileRef: string;
    repositoryId: string;
  }>,
): unknown {
  switch (source.credentialKind) {
    case "gateway_binding":
      return {
        kind: "gateway_binding",
        bindingId: refs.bindingId,
        gatewayProfileRef: refs.gatewayProfileRef,
      };
    case "managed_api_key":
      return { kind: "managed_api_key", authMode: source.authMode };
    case "user_ci_secret":
      return { kind: "user_ci_secret", authMode: source.authMode };
    case "repository_rotating":
      return { kind: "repository_rotating", repositoryId: refs.repositoryId };
    case "hosted_pool":
      return { kind: "hosted_pool" };
  }
}

function firstAllowedSource(
  sources: readonly ProviderSourceOption[],
): ProviderSourceOption | undefined {
  return sources.find((source) => source.decision.allowed);
}

function repositoryIds(target: ProviderSetupDialogTarget): readonly string[] {
  return target.kind === "workspace"
    ? []
    : target.kind === "repository"
      ? [target.repository.id]
      : target.repositories.map((repository) => repository.id);
}

function selectionSettings(
  selection: ProviderSetupView["defaultSelection"],
): ProviderSelectionSettings | null {
  if (!selection) return null;
  return {
    ...(selection.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: selection.reasoningEffort }),
    agenticContext: selection.agenticContext,
    fastMode: selection.fastMode,
    ...(selection.agentProfileRef === undefined
      ? {}
      : { agentProfileRef: selection.agentProfileRef }),
  };
}

function sameSettings(
  left: ProviderSelectionSettings | null,
  right: ProviderSelectionSettings | null,
): boolean {
  return (
    left?.reasoningEffort === right?.reasoningEffort &&
    left?.fastMode === right?.fastMode &&
    left?.agenticContext === right?.agenticContext &&
    left?.agentProfileRef === right?.agentProfileRef
  );
}

function deniedText(decision: ProviderSetupDecision | undefined): string {
  return decision && !decision.allowed
    ? providerSetupDenialText(decision.reason)
    : "";
}

function actionErrorText(
  result: Readonly<{ error: string; reason?: string }>,
): string {
  return result.reason
    ? providerSetupDenialText(
        result.reason as Parameters<typeof providerSetupDenialText>[0],
      )
    : dashboardErrorText(result.error);
}

function assignmentText(result: ProviderSetupAssignmentResult): string {
  if (result.status === "denied")
    return result.reason
      ? providerSetupDenialText(result.reason)
      : dashboardErrorText(
          result.error ?? "repository_config_mutation_forbidden",
        );
  if (result.status === "conflict")
    return "This repository changed while you were choosing. Open it and try again.";
  return dashboardErrorText(result.error ?? "dashboard_action_failed");
}

function viewErrorText(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  switch (code) {
    case "sign_in_required":
      return "Sign in again to choose a provider.";
    case "provider_setup_forbidden":
      return "You cannot change providers in this workspace.";
    case "repository_not_found":
    case "workspace_not_found":
      return "This repository or workspace is no longer available. Refresh the page.";
    default:
      return "Providers could not be loaded.";
  }
}
