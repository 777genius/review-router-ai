"use client";

import { scmProviderCapability } from "@reviewrouter/shared/scm";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ProviderApiKeyRepositoryResult } from "@reviewrouter/features-provider-setup";
import type {
  ProviderAuthMode,
  ReviewModelOption,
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
  LinkButton,
} from "@reviewrouter/ui";
import type { ProviderCredentialKind } from "@reviewrouter/features-review-config/workspace-provider-profile";
import {
  consumeApiKeySetupIntent,
  type ApiKeySetupIntent,
} from "../../../provider-catalog/public";
import { GatewayReviewerRoster } from "./gateway-reviewer-roster";
import { repositoryCountLabel } from "../../application/provider-setup-model";
import {
  credentialStepLabel,
  credentialStepOf,
} from "../../application/provider-credential-source";
import type {
  AccountsPage,
  AccountsResult,
  GatewayAgentProfileOption,
} from "../../../account-gateway/public";
import { dashboardPath } from "../../../dashboard-navigation/public";
import {
  providerSetupDialogClosed,
  providerSetupDialogOpened,
} from "../../../repository/public";
import type { ProviderSetupAssignmentResult } from "../../application/provider-setup-action-results";
import {
  useProviderSetupCompletion,
  useProviderSetupView,
} from "../../adapters/outbound-http/provider-setup-api";
import type { ProviderSetupDialogTarget } from "../../application/provider-setup-target";
import { viewErrorText } from "../../application/provider-setup-dialog-copy";
import {
  WorkspaceSaveResult,
  refreshCurrentSetupPage,
  AssignmentResults,
} from "./provider-setup-results";
import { CredentialStep } from "./provider-credential-step";
import { StepButton } from "./provider-setup-step-button";
import { ProviderChoiceStep } from "./provider-setup-dialog";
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
  /** Reports the mounted dialog lifecycle to its compact provider row. */
  onOpenChange?: (open: boolean) => void;
  finalFocus?: React.ComponentProps<typeof DialogPopup>["finalFocus"];
  /** Validated navigation hints; never an authorization source. */
  initialIntent?: ApiKeySetupIntent | undefined;
  initiallyOpen?: boolean;
}>;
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
  useEffect(() => {
    if (!open) return;
    providerSetupDialogOpened();
    return () => providerSetupDialogClosed();
  }, [open]);
  const [locked, setLocked] = useState(false);
  // The target the dialog opened with: a selection the page clears after a
  // save must not retarget the dialog or the results it still shows.
  const [openedTarget, setOpenedTarget] = useState(props.target);
  const saved = useRef(false);
  const close = () => {
    props.onOpenChange?.(false);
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
          props.onOpenChange?.(true);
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
        <DialogPopup
          className="w-[min(96vw,64rem)] p-0 [overflow-wrap:anywhere] [&_pre]:[overflow-wrap:anywhere]"
          finalFocus={props.finalFocus}
        >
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
  target: initialTarget,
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
  const [retryRepositoryIds, setRetryRepositoryIds] = useState<
    readonly string[] | null
  >(null);
  const target: ProviderSetupDialogTarget =
    initialTarget.kind === "repositories" && retryRepositoryIds
      ? {
          ...initialTarget,
          repositories: initialTarget.repositories.filter((repository) =>
            retryRepositoryIds.includes(repository.id),
          ),
        }
      : initialTarget;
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
  const gitLab = scmProviderCapability(
    repository?.provider,
    "managedReviewSetup",
  );
  const [step, setStep] = useState<
    "provider" | "credentials" | "results" | "workspace_saved"
  >(
    !gitLab && initialStep === "credentials" && repository?.effective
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
    !gitLab && repository && effective ? credentialStepOf(effective) : null;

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
        ? gitLab
          ? "Choose a connected account to review merge requests in this project."
          : step === "credentials"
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
              onInstalled={() =>
                void completion.complete({ refreshDashboard: false })
              }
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
            onRetry={
              initialTarget.kind === "repositories"
                ? () => {
                    setRetryRepositoryIds(
                      results
                        .filter((result) => result.status !== "applied")
                        .map((result) => result.repositoryId),
                    );
                    setStep("provider");
                  }
                : undefined
            }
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
                    setResults((previous) => [
                      ...previous.filter(
                        (row) =>
                          !assignments.some(
                            (next) => next.repositoryId === row.repositoryId,
                          ),
                      ),
                      ...assignments,
                    ]);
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
                  initialIntent={
                    view.data!.gatewayOnly ? undefined : initialIntent
                  }
                  onSaved={async (outcome) => {
                    const credentialStep =
                      !gitLab &&
                      outcome.kind === "repository" &&
                      outcome.provider
                        ? credentialStepOf(outcome.provider)
                        : null;
                    // Refreshing the server-rendered parent while this dialog
                    // advances can remount its ProviderLine and discard the
                    // credential step. Credential completion invalidates the
                    // dialog's reads; explicit back navigation refreshes
                    // the server-rendered repository.
                    await completion.complete({
                      refreshDashboard:
                        outcome.kind === "workspace"
                          ? outcome.madeDefault
                          : credentialStep === null,
                    });
                    onSaved?.();
                    if (outcome.kind === "workspace") {
                      setSavedWorkspaceDefault(outcome.madeDefault);
                      setStep("workspace_saved");
                      return;
                    }
                    if (outcome.kind === "results") {
                      setResults((previous) => [
                        ...previous.filter(
                          (row) =>
                            !outcome.results.some(
                              (next) => next.repositoryId === row.repositoryId,
                            ),
                        ),
                        ...outcome.results,
                      ]);
                      setDeliveryResults(outcome.deliveryResults ?? []);
                      setStep("results");
                      return;
                    }
                    if (
                      !gitLab &&
                      outcome.kind === "repository" &&
                      outcome.provider
                    ) {
                      setSaved(outcome.provider);
                      if (credentialStep) {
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
