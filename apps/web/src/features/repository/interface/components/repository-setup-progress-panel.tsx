"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { ProviderAuthMode } from "@reviewrouter/features-review-providers";
import type { ReviewRuntimeCompatibility } from "@reviewrouter/features-provider-setup";
import type { GatewayReviewV2ProvisioningResult } from "@reviewrouter/features-workflow-provisioning";
import { ActionToast } from "../../../dashboard-mutations/ui";
import type { RepositorySetupActions } from "./repository-form-actions";
import {
  dashboardErrorText as sharedDashboardErrorText,
  workflowSetupOutcomePresentation,
  dashboardNoticeText,
  repositoryAccessErrorPresentation,
} from "../../../dashboard-mutations/public";
import { repositorySetupProgressSummary } from "../../application/repository-setup-copy";
import {
  providerSetupConfirmedEventName,
  refreshAfterSetupEvent,
  setupPullRequestMergedEvent,
  setupPullRequestMergedEventName,
  type ProviderSetupConfirmedEventDetail,
  type SetupPullRequestMergedEventDetail,
} from "../../application/repository-setup-optimistic-events";
import {
  hasCompletedWorkflowSetup,
  repositorySetupScopeKey,
  setupStepNumber,
  runtimeQualifiedSetupStep,
  type SetupStep,
} from "./repository-setup-optimistic-status";
import {
  type SetupIssue,
  dashboardErrorText,
  normalizeSetupIssue,
} from "../../application/repository-setup-issues";
import {
  providerSetupConfirmationMatchesAnyExpectedAuthMode,
  providerSetupConfirmationsComplete,
} from "../../application/provider-setup-confirmations";
import {
  buildSetupSteps,
  RepositorySetupProgressStepItem,
  repositorySetupProgressTrackWidth,
} from "./repository-setup-progress-steps";

type SetupToast = {
  readonly tone: "success" | "danger" | "warning";
  readonly title: string;
  readonly body: string;
  readonly errorCode?: string;
  readonly actionUrl?: string;
  readonly actionLabel?: string;
};

export function RepositorySetupProgressPanel({
  actions,
  workspaceId,
  repositoryId,
  repositoryFullName,
  selected,
  archived,
  initialSetupStatus,
  initialSetupPullRequestUrl,
  initialSetupIssue,
  workflowCurrent,
  runtimeCompatibility = "compatible",
  mutationsEnabled,
  initialStep,
  verificationNeeded,
  gatewayAuthorizationBlocked = false,
  providerRequired = false,
  expectedProviderAuthModes = [],
  providerLine,
  enableReviewAction,
  providerSetupBeforeWorkflow = false,
  gatewayReviewV2Readiness,
}: {
  readonly actions: RepositorySetupActions;
  readonly workspaceId: string;
  readonly repositoryId: string;
  readonly repositoryFullName: string;
  readonly selected: boolean;
  readonly archived: boolean;
  readonly initialSetupStatus: string;
  readonly initialSetupPullRequestUrl: string | null;
  readonly initialSetupIssue?: string | null;
  readonly workflowCurrent: boolean;
  readonly runtimeCompatibility?: ReviewRuntimeCompatibility;
  readonly mutationsEnabled: boolean;
  readonly initialStep: SetupStep;
  /** The installed workflow is configured but not verified (readiness owns it). */
  readonly verificationNeeded: boolean;
  /** A pause, drain or safety block holds the hosted review authorization. */
  readonly gatewayAuthorizationBlocked?: boolean;
  /** No provider applies yet, so setup actions wait for one. */
  readonly providerRequired?: boolean;
  readonly expectedProviderAuthModes?: readonly ProviderAuthMode[];
  /** "Provider: X · Change" above the steps. */
  readonly providerLine?: ReactNode;
  readonly enableReviewAction?: ReactNode;
  readonly providerSetupBeforeWorkflow?: boolean;
  readonly gatewayReviewV2Readiness?:
    | GatewayReviewV2ProvisioningResult
    | undefined;
}): React.ReactElement {
  const router = useRouter();
  const scopeKey = repositorySetupScopeKey(
    repositoryId,
    expectedProviderAuthModes,
  );
  const [optimisticScopeKey, setOptimisticScopeKey] = useState(scopeKey);
  const [setupStatus, setSetupStatus] = useState(initialSetupStatus);
  const [setupPullRequestUrl, setSetupPullRequestUrl] = useState(
    initialSetupPullRequestUrl,
  );
  const [setupIssue, setSetupIssue] = useState<SetupIssue | null>(
    normalizeSetupIssue(initialSetupIssue),
  );
  const [currentStep, setCurrentStep] = useState(initialStep);
  const optimisticProviderAuthModesRef = useRef(new Set<ProviderAuthMode>());
  const [toast, setToast] = useState<SetupToast | null>(null);
  const canManage = mutationsEnabled && selected && !archived;
  const runtimeMigrationUpdate =
    runtimeCompatibility === "update_required" &&
    expectedProviderAuthModes.includes("codex_subscription_oauth_rotating");
  const gatewayBlocked =
    expectedProviderAuthModes.includes("codex_account_gateway") &&
    gatewayReviewV2Readiness?.status !== "ready";
  // Never render the previous scope's optimistic progress before its effect resets.
  const scopedStep =
    optimisticScopeKey === scopeKey ? currentStep : initialStep;
  const displayStep = runtimeQualifiedSetupStep(
    gatewayBlocked && scopedStep === "ready" ? "provider" : scopedStep,
    initialStep,
    runtimeCompatibility,
  );

  useEffect(() => {
    optimisticProviderAuthModesRef.current = new Set();
    setOptimisticScopeKey(scopeKey);
    setSetupStatus(initialSetupStatus);
    setSetupPullRequestUrl(initialSetupPullRequestUrl);
    setSetupIssue(normalizeSetupIssue(initialSetupIssue));
    setCurrentStep(initialStep);
    if (setupStepNumber[initialStep] > setupStepNumber.merge_setup_pr) {
      setToast((current) =>
        current?.errorCode === "setup_pr_not_merged" ? null : current,
      );
    }
  }, [
    initialSetupIssue,
    initialSetupPullRequestUrl,
    initialSetupStatus,
    initialStep,
    scopeKey,
  ]);

  useEffect(() => {
    function handleSetupPullRequestMerged(event: Event): void {
      const detail = (event as CustomEvent<SetupPullRequestMergedEventDetail>)
        .detail;
      if (detail?.repositoryId !== repositoryId) return;

      setSetupStatus("configured");
      setSetupIssue(null);
      setCurrentStep((current) =>
        setupStepNumber[current] < setupStepNumber.provider
          ? "provider"
          : current,
      );
    }

    function handleProviderSetupConfirmed(event: Event): void {
      const detail = (event as CustomEvent<ProviderSetupConfirmedEventDetail>)
        .detail;
      if (detail?.repositoryId !== repositoryId) return;
      if (
        !providerSetupConfirmationMatchesAnyExpectedAuthMode(
          detail,
          expectedProviderAuthModes,
        )
      ) {
        return;
      }

      if (detail.authMode !== undefined) {
        optimisticProviderAuthModesRef.current.add(detail.authMode);
      }
      refreshAfterSetupEvent(router);
      if (
        !providerSetupConfirmationsComplete(
          optimisticProviderAuthModesRef.current,
          expectedProviderAuthModes,
        )
      ) {
        return;
      }

      // Only workflow confirmation can clear a pending workflow or its issue.
      // Use the effective step so a preceding merge event counts immediately.
      if (!gatewayBlocked)
        setCurrentStep((current) =>
          hasCompletedWorkflowSetup(current) ? "ready" : current,
        );
    }

    window.addEventListener(
      setupPullRequestMergedEventName,
      handleSetupPullRequestMerged,
    );
    window.addEventListener(
      providerSetupConfirmedEventName,
      handleProviderSetupConfirmed,
    );
    return () => {
      window.removeEventListener(
        setupPullRequestMergedEventName,
        handleSetupPullRequestMerged,
      );
      window.removeEventListener(
        providerSetupConfirmedEventName,
        handleProviderSetupConfirmed,
      );
    };
  }, [expectedProviderAuthModes, repositoryId, router, gatewayBlocked]);

  const handleSetupMutation = (params: Record<string, string>) => {
    clearTransientDashboardUrlParams("repositories");

    const outcome = workflowSetupOutcomePresentation(params);
    if (outcome) {
      if (params.setupOutcome === "committed") {
        setSetupStatus("setup_pr_open");
        setSetupPullRequestUrl(params.pr || null);
        setSetupIssue(null);
        setCurrentStep("merge_setup_pr");
      }
      setToast(outcome);
      router.refresh();
      return;
    }

    if (params.error) {
      const issue = normalizeSetupIssue(params.error);
      const access = repositoryAccessErrorPresentation(params.error);
      if (issue) {
        setSetupStatus("needs_attention");
        setSetupIssue(issue);
        setCurrentStep("setup_pr");
        router.refresh();
      }
      setToast({
        tone: "danger",
        title:
          access?.title ??
          (issue ? "Setup PR needs recovery" : "Action needs attention"),
        body: dashboardErrorText(params.error),
        errorCode: params.error,
        ...(access?.actionUrl
          ? { actionUrl: access.actionUrl, actionLabel: access.actionLabel }
          : {}),
      });
      return;
    }

    if (params.notice?.startsWith("runtime_migration_")) {
      setToast({
        tone: "warning",
        title: "Workflow update",
        body: dashboardNoticeText(
          params.notice,
          params.repository || repositoryFullName,
        ),
        ...(params.pr
          ? { actionUrl: params.pr, actionLabel: "Open first update PR" }
          : {}),
      });
      openOnce(params.pr);
      router.refresh();
      return;
    }

    if (params.notice === "setup_pr_ready") {
      const pullRequestUrl = params.pr || setupPullRequestUrl || undefined;
      setSetupStatus("setup_pr_open");
      setSetupPullRequestUrl(pullRequestUrl ?? null);
      setSetupIssue(null);
      setCurrentStep("merge_setup_pr");
      setToast({
        tone: "success",
        title: "Setup PR ready",
        body: `Setup PR is ready for ${params.repository || repositoryFullName}.`,
        ...(pullRequestUrl ? { actionUrl: pullRequestUrl } : {}),
        actionLabel: "Open setup PR",
      });
      openOnce(pullRequestUrl);
      return;
    }

    if (params.notice === "workflow_already_current") {
      setSetupStatus("configured");
      setSetupIssue(null);
      setCurrentStep("provider");
      router.refresh();
      setToast({
        tone: "success",
        title: "Workflow installed",
        body: `ReviewRouter workflow is already current for ${
          params.repository || repositoryFullName
        }.`,
      });
      return;
    }
  };

  const handleMergeMutation = (params: Record<string, string>) => {
    clearTransientDashboardUrlParams("repositories");

    if (params.error) {
      const issue = normalizeSetupIssue(params.error);
      const access = repositoryAccessErrorPresentation(params.error);
      if (issue) {
        setSetupStatus("needs_attention");
        setSetupIssue(issue);
        setCurrentStep("setup_pr");
        router.refresh();
      }
      setToast({
        tone: "danger",
        title:
          access?.title ??
          (issue ? "Setup PR needs recovery" : "Action needs attention"),
        body: dashboardErrorText(params.error),
        errorCode: params.error,
        ...(access?.actionUrl
          ? { actionUrl: access.actionUrl, actionLabel: access.actionLabel }
          : {}),
      });
      return;
    }

    if (params.notice === "setup_pr_merged") {
      setSetupStatus("configured");
      setSetupIssue(null);
      setCurrentStep("provider");
      window.dispatchEvent(setupPullRequestMergedEvent({ repositoryId }));
      router.refresh();
      setToast({
        tone: "success",
        title: "Setup PR merged",
        body: `Setup PR merge was confirmed for ${
          params.repository || repositoryFullName
        }.`,
      });
    }
  };

  // The local status keeps a just-reported recovery issue on Recreate.
  const unverified = verificationNeeded && setupStatus === "configured";

  // Provisioning can fail for reasons outside the setup-PR family (an untrusted
  // legacy workflow, a rejected provider enrollment). They reach the card as
  // `errorMessage` but are not recovery issues, so without this the card shows a
  // neutral "add the workflow by PR" hint on a repository that cannot proceed.
  const setupIssueGuidance =
    displayStep === "setup_pr" &&
    setupIssue === null &&
    normalizeSetupIssue(initialSetupIssue) === null &&
    typeof initialSetupIssue === "string" &&
    initialSetupIssue.length > 0
      ? sharedDashboardErrorText(initialSetupIssue)
      : null;

  const steps = buildSetupSteps({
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
    runtimeVerificationNeeded: unverified,
    providerRequired,
    mutationsEnabled,
    currentStep: displayStep,
    enableReviewAction:
      canManage && !runtimeMigrationUpdate ? enableReviewAction : null,
    providerSetupBeforeWorkflow:
      providerSetupBeforeWorkflow && !runtimeMigrationUpdate,
    gatewayProviderSetup: expectedProviderAuthModes.includes(
      "codex_account_gateway",
    ),
    onSetupComplete: handleSetupMutation,
    onMergeComplete: handleMergeMutation,
    gatewayReviewV2Readiness,
  });

  return (
    <section className="mb-4 pt-1">
      {providerLine ? <div className="mb-4">{providerLine}</div> : null}
      {runtimeMigrationUpdate ? (
        <p className="mb-3 text-sm leading-6 text-slate-300" role="status">
          This update uses two setup PRs. The first installs a temporary
          migration workflow; after existing reviews finish, it preserves your
          current GitHub credentials. The final PR updates the review workflow
          and resumes reviews after verification.
        </p>
      ) : null}
      {gatewayBlocked &&
      (gatewayAuthorizationBlocked ||
        setupStepNumber[displayStep] >= setupStepNumber.provider) ? (
        <p className="mb-3 text-sm text-slate-300" role="status">
          {gatewayReviewV2Readiness?.status === "draining"
            ? `Review migration is draining until ${gatewayReviewV2Readiness.drainNotBefore}. Reviews remain unavailable.`
            : gatewayReviewV2Readiness?.status === "legacy_migration_required"
              ? "This repository has a legacy review enrollment. Complete its migration before reviews can run."
              : gatewayReviewV2Readiness?.status === "paused"
                ? "Review authorization is paused. Complete its recovery before reviews can run."
                : gatewayReviewV2Readiness &&
                    "issue" in gatewayReviewV2Readiness
                  ? sharedDashboardErrorText(gatewayReviewV2Readiness.issue)
                  : "Review authorization is not ready. Confirm the merged workflow or check workspace configuration."}
        </p>
      ) : null}
      {toast ? (
        <ActionToast
          tone={toast.tone}
          title={toast.title}
          body={toast.body}
          actionUrl={toast.actionUrl}
          actionLabel={toast.actionLabel}
          storageKey={
            toast.actionUrl
              ? `reviewrouter:dashboard-setup-pr:${toast.actionUrl}`
              : undefined
          }
        />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-[0.68rem] font-semibold uppercase tracking-[0.16em] text-cyan-100">
          Setup progress
        </p>
        <span className="font-mono text-xs text-slate-400">
          {repositorySetupProgressSummary(displayStep, {
            providerSetupBeforeWorkflow:
              providerSetupBeforeWorkflow && !runtimeMigrationUpdate,
            verificationNeeded: unverified,
            workflowUpdateRequired: runtimeCompatibility === "update_required",
          })}
        </span>
      </div>

      <div className="relative mt-3">
        <span
          aria-hidden="true"
          className="absolute left-4 right-4 top-6 hidden h-px bg-cyan-300/12 md:block"
        />
        <span
          aria-hidden="true"
          className="absolute left-4 top-6 hidden h-px bg-cyan-300/45 md:block"
          style={{ width: repositorySetupProgressTrackWidth(displayStep) }}
        />
        <ol className="relative z-10 grid gap-3 md:grid-cols-4">
          {steps.map((step) => (
            <RepositorySetupProgressStepItem
              key={step.id}
              step={step}
              currentStep={displayStep}
            />
          ))}
        </ol>
      </div>
    </section>
  );
}

function clearTransientDashboardUrlParams(section: string): void {
  const url = new URL(window.location.href);
  let changed = false;

  for (const key of [
    "notice",
    "error",
    "pr",
    "setupOutcome",
    "recoveryError",
    "workflowPath",
  ]) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }

  if (url.searchParams.get("section") !== section) {
    url.searchParams.set("section", section);
    changed = true;
  }

  if (!changed) return;

  const search = url.searchParams.toString();
  window.history.replaceState(
    window.history.state,
    "",
    `${url.pathname}${search ? `?${search}` : ""}${url.hash}`,
  );
}

function openOnce(url: string | undefined): void {
  if (!url) return;

  const storageKey = `reviewrouter:dashboard-setup-pr:${url}`;
  try {
    if (window.sessionStorage.getItem(storageKey) === "1") return;
    window.sessionStorage.setItem(storageKey, "1");
  } catch {
    // Privacy settings can block storage. The explicit link remains visible.
  }

  window.open(url, "_blank", "noopener,noreferrer");
}
