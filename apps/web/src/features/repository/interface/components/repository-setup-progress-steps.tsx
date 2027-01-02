"use client";

import type { ReactNode } from "react";
import { Button, LinkButton } from "@reviewrouter/ui";
import type { ReviewRuntimeCompatibility } from "@reviewrouter/features-provider-setup";
import type { GatewayReviewV2ProvisioningResult } from "@reviewrouter/features-workflow-provisioning";
import {
  RepositorySetupActionButton,
  RepositorySetupMergedButton,
} from "./repository-setup-action-button";
import type { RepositorySetupActions } from "./repository-form-actions";
import {
  repositoryWorkflowUpdateCopy,
  repositoryWorkflowVerificationCopy,
} from "../../application/repository-setup-copy";
import {
  setupStepNumber,
  type SetupStep,
} from "./repository-setup-optimistic-status";
import {
  type SetupIssue,
  setupIssueHelperText,
} from "../../application/repository-setup-issues";

export function buildSetupSteps({
  actions,
  workspaceId,
  repositoryId,
  selected,
  archived,
  setupStatus,
  setupPullRequestUrl,
  setupIssue,
  setupIssueGuidance,
  workflowCurrent,
  runtimeCompatibility,
  runtimeVerificationNeeded,
  providerRequired,
  mutationsEnabled,
  currentStep,
  enableReviewAction,
  providerSetupBeforeWorkflow,
  gatewayProviderSetup,
  gatewayReviewV2Readiness,
  onSetupComplete,
  onMergeComplete,
}: {
  readonly actions: RepositorySetupActions;
  readonly workspaceId: string;
  readonly repositoryId: string;
  readonly selected: boolean;
  readonly archived: boolean;
  readonly setupStatus: string;
  readonly setupPullRequestUrl: string | null;
  readonly setupIssue: SetupIssue | null;
  readonly setupIssueGuidance: string | null;
  readonly workflowCurrent: boolean;
  readonly runtimeCompatibility: ReviewRuntimeCompatibility;
  readonly runtimeVerificationNeeded: boolean;
  readonly providerRequired: boolean;
  readonly mutationsEnabled: boolean;
  readonly currentStep: SetupStep;
  readonly enableReviewAction?: ReactNode;
  readonly providerSetupBeforeWorkflow: boolean;
  readonly gatewayProviderSetup: boolean;
  readonly gatewayReviewV2Readiness?:
    | GatewayReviewV2ProvisioningResult
    | undefined;
  readonly onSetupComplete: (params: Record<string, string>) => void;
  readonly onMergeComplete: (params: Record<string, string>) => void;
}): readonly RepositorySetupProgressStep[] {
  const position = setupStepNumber[currentStep];
  const providerUnavailableReason = providerRequired
    ? "Choose a provider above first."
    : undefined;
  // Unverified workflows verify on step 1; a merged Gateway setup on step 2.
  const verifyAtFirstStep =
    runtimeVerificationNeeded && currentStep === "setup_pr";
  const workflowRefresh =
    runtimeCompatibility === "update_required" ||
    (providerSetupBeforeWorkflow && currentStep === "provider") ||
    (gatewayProviderSetup && currentStep === "provider");
  const setupPrAction =
    setupStatus === "setup_pr_open" && setupPullRequestUrl ? (
      <LinkButton
        href={setupPullRequestUrl}
        target="_blank"
        rel="noreferrer"
        variant="outline"
        size="sm"
        className="min-h-11 w-full min-w-0 rounded-lg px-3 sm:w-auto sm:min-w-[9.5rem] sm:px-5"
      >
        {workflowRefresh
          ? repositoryWorkflowUpdateCopy.openActionLabel
          : "Open setup PR"}
        <span aria-hidden="true" className="text-xs">
          ↗
        </span>
      </LinkButton>
    ) : verifyAtFirstStep ? (
      <RepositorySetupMergedButton
        action={actions.confirmSetupPullRequestMerged}
        workspaceId={workspaceId}
        repositoryId={repositoryId}
        selected={selected}
        archived={archived}
        mutationsEnabled={mutationsEnabled}
        unavailableReason={providerUnavailableReason}
        onComplete={onMergeComplete}
        label="Verify setup"
      />
    ) : currentStep === "setup_pr" || workflowRefresh ? (
      <RepositorySetupActionButton
        action={actions.createSetupPullRequest}
        workspaceId={workspaceId}
        repositoryId={repositoryId}
        selected={selected}
        archived={archived}
        setupStatus={setupStatus}
        workflowCurrent={workflowCurrent}
        workflowRefresh={workflowRefresh}
        mutationsEnabled={mutationsEnabled}
        unavailableReason={providerUnavailableReason}
        onComplete={onSetupComplete}
      />
    ) : null;
  const mergeConfirmAction =
    currentStep === "merge_setup_pr" ||
    (gatewayProviderSetup &&
      workflowCurrent &&
      position >= setupStepNumber.provider &&
      (!gatewayReviewV2Readiness ||
        gatewayReviewV2Readiness.status === "blocked" ||
        gatewayReviewV2Readiness.status === "conflict")) ? (
      <RepositorySetupMergedButton
        action={actions.confirmSetupPullRequestMerged}
        workspaceId={workspaceId}
        repositoryId={repositoryId}
        selected={selected}
        archived={archived}
        mutationsEnabled={mutationsEnabled}
        unavailableReason={providerUnavailableReason}
        onComplete={onMergeComplete}
        {...(workflowRefresh || runtimeVerificationNeeded
          ? { label: "Verify setup" as const }
          : {})}
      />
    ) : null;
  const preWorkflowProviderAction =
    providerSetupBeforeWorkflow && currentStep === "setup_pr"
      ? enableReviewAction
      : null;
  const setupPreparationAction = preWorkflowProviderAction ? (
    <div className="flex w-full flex-col gap-2 sm:w-auto">
      {preWorkflowProviderAction}
      {setupPrAction}
    </div>
  ) : (
    setupPrAction
  );
  const shouldRenderProviderAction =
    Boolean(enableReviewAction) && position >= setupStepNumber.provider;
  const lockedReviewAction =
    currentStep !== "ready" &&
    !(currentStep === "provider" && providerRequired) ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11 w-full min-w-0 rounded-lg px-3 sm:w-auto sm:min-w-[9.5rem] sm:px-5"
        disabled
      >
        Enable review
        <SetupProgressLockIcon />
      </Button>
    ) : null;
  const reviewAction = shouldRenderProviderAction
    ? enableReviewAction
    : lockedReviewAction;

  const setupPrHelper = setupIssue
    ? setupIssueHelperText(setupIssue)
    : setupIssueGuidance
      ? setupIssueGuidance
      : verifyAtFirstStep
        ? repositoryWorkflowVerificationCopy.helper
        : position > setupStepNumber.setup_pr
          ? "Setup PR exists."
          : workflowRefresh
            ? repositoryWorkflowUpdateCopy.status
            : providerUnavailableReason
              ? providerUnavailableReason
              : providerSetupBeforeWorkflow
                ? "Connect Codex, then create and merge the setup PR."
                : "Add the workflow by PR.";

  return [
    {
      id: "setup_pr",
      title: setupIssue
        ? "Recover setup PR"
        : verifyAtFirstStep
          ? "Verify setup"
          : workflowRefresh
            ? repositoryWorkflowUpdateCopy.stepTitle
            : providerSetupBeforeWorkflow
              ? "Prepare setup PR"
              : "Create setup PR",
      helper: setupPrHelper,
      action: setupPreparationAction,
    },
    {
      id: "merge_setup_pr",
      title: "Merge setup PR",
      helper:
        position > setupStepNumber.merge_setup_pr
          ? "Workflow is on the default branch."
          : runtimeVerificationNeeded && currentStep === "merge_setup_pr"
            ? "Merged. Verify the workflow to start reviews."
            : "Merge on GitHub.",
      action: mergeConfirmAction,
    },
    {
      id: "provider",
      title: providerSetupBeforeWorkflow
        ? "Check Codex setup"
        : gatewayProviderSetup
          ? "Configure account"
          : "Enable review",
      helper:
        currentStep === "ready"
          ? "Provider access is configured."
          : currentStep === "provider"
            ? (providerUnavailableReason ??
              (providerSetupBeforeWorkflow
                ? "Check the Codex connection for this repository."
                : gatewayProviderSetup
                  ? "Choose an active workspace account and model. Credentials stay on the server."
                  : "Add the credential the provider needs."))
            : providerSetupBeforeWorkflow
              ? "After merge, check the Codex connection."
              : "Available after merge.",
      action: reviewAction,
    },
    {
      id: "ready",
      title: "Ready",
      helper: null,
    },
  ];
}

type RepositorySetupProgressStep = {
  readonly id: SetupStep;
  readonly title: string;
  readonly helper: string | null;
  readonly action?: ReactNode;
};

export function RepositorySetupProgressStepItem({
  step,
  currentStep,
}: {
  readonly step: RepositorySetupProgressStep;
  readonly currentStep: SetupStep;
}): React.ReactElement {
  const isActive = step.id === currentStep;
  const isComplete = setupStepNumber[step.id] < setupStepNumber[currentStep];
  const isFuture = setupStepNumber[step.id] > setupStepNumber[currentStep];
  const circleClass = isActive
    ? "border-cyan-200 bg-cyan-200 text-slate-950 shadow-[0_0_18px_rgba(103,232,249,0.28)]"
    : isComplete
      ? "border-cyan-300/45 bg-slate-950 text-cyan-100 shadow-[inset_0_0_18px_rgba(103,232,249,0.12)]"
      : "border-slate-700 bg-slate-950 text-slate-500";
  const desktopAlignment =
    step.id === "setup_pr"
      ? "md:items-start md:text-left"
      : step.id === "ready"
        ? "md:items-end md:text-right"
        : "md:items-center md:text-center";

  return (
    <li className="relative min-w-0">
      <div
        className={[
          "relative z-10 flex min-w-0 items-start gap-3 py-2 pr-3 md:flex-col md:gap-0 md:pr-0",
          "md:min-h-[8.25rem]",
          desktopAlignment,
        ].join(" ")}
      >
        <span
          className={[
            "grid h-8 w-8 shrink-0 place-items-center rounded-full border font-mono text-xs font-bold leading-none",
            circleClass,
          ].join(" ")}
        >
          {setupStepNumber[step.id]}
        </span>
        <div className="min-w-0 md:mt-3">
          <p
            className={[
              "text-sm font-semibold leading-5",
              isFuture ? "text-slate-500" : "text-cyan-50",
            ].join(" ")}
          >
            {step.title}
          </p>
          {step.helper ? (
            <p
              role={
                step.helper === repositoryWorkflowUpdateCopy.status
                  ? "status"
                  : undefined
              }
              className={
                step.helper === repositoryWorkflowUpdateCopy.status
                  ? "mt-1 text-xs leading-5 text-amber-200"
                  : "mt-1 text-xs leading-5 text-slate-500"
              }
            >
              {step.helper}
            </p>
          ) : null}
          {step.action ? (
            <div
              className={[
                "mt-3",
                step.id === "ready"
                  ? "md:flex md:justify-end"
                  : step.id === "setup_pr"
                    ? "md:flex md:justify-start"
                    : "md:flex md:justify-center",
              ].join(" ")}
            >
              {step.action}
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export function repositorySetupProgressTrackWidth(step: SetupStep): string {
  switch (step) {
    case "setup_pr":
      return "0";
    case "merge_setup_pr":
      return "calc(37.5% - 1rem)";
    case "provider":
      return "calc(62.5% - 1rem)";
    case "ready":
      return "calc(100% - 2rem)";
  }
}

function SetupProgressLockIcon(): React.ReactElement {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="h-3.5 w-3.5 shrink-0"
      fill="none"
    >
      <path
        d="M5 7V5.4C5 3.7 6.3 2.5 8 2.5s3 1.2 3 2.9V7"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M4.2 7h7.6v5.8H4.2z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}
