"use client";

import { useState } from "react";
import { Badge, Button, LinkButton } from "@reviewrouter/ui";
import {
  Check,
  ChevronDown,
  CircleDot,
  ExternalLink,
  RefreshCw,
  X,
} from "lucide-react";
import {
  onboardingReviewStatusLabel,
  onboardingStepHref,
  type OnboardingStatus,
  type OnboardingStepView,
} from "../../application/onboarding-view-model";
import type { OnboardingReviewStatus } from "../../domain/onboarding-progress";
import {
  useOnboardingDismissed,
  useOnboardingStatus,
} from "../hooks/use-onboarding-progress";

export type DashboardOnboardingProgressProps = Readonly<{
  workspaceId: string;
  workspaceKey: string;
}>;

function errorText(error: string): string {
  switch (error) {
    case "forbidden":
      return "You do not have permission to create a pull request in this workspace.";
    case "repository_not_found":
      return "The repository is no longer available. Refresh and try again.";
    case "repository_not_ready":
      return "Finish repository setup before creating a test pull request.";
    case "provider_connection_missing":
      return "Reconnect GitHub or GitLab in Connections, then try again.";
    default:
      return "The test pull request could not be created. Try again after checking the repository connection.";
  }
}

function reviewTone(status: OnboardingReviewStatus) {
  if (status === "completed" || status === "partial") return "success" as const;
  if (status === "failed" || status === "superseded") return "danger" as const;
  if (status === "queued" || status === "running") return "accent" as const;
  return "neutral" as const;
}

function StepMarker({ step }: { readonly step: OnboardingStepView }) {
  if (step.state === "complete")
    return (
      <span
        aria-hidden="true"
        className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-emerald-300/40 bg-emerald-300/10 text-emerald-200"
      >
        <Check className="h-3.5 w-3.5" />
      </span>
    );
  if (step.state === "current")
    return (
      <span
        aria-hidden="true"
        className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-cyan-300/60 bg-cyan-300/10 text-cyan-100"
      >
        <CircleDot className="h-3.5 w-3.5" />
      </span>
    );
  return (
    <span
      aria-hidden="true"
      className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-600/60 text-[0.65rem] font-mono text-slate-500"
    >
      {ONBOARDING_STEP_NUMBER[step.id]}
    </span>
  );
}

const ONBOARDING_STEP_NUMBER: Record<OnboardingStepView["id"], number> = {
  repositories: 1,
  account: 2,
  provider: 3,
  repository: 4,
  first_review: 5,
};

export function DashboardOnboardingProgress({
  workspaceId,
  workspaceKey,
}: DashboardOnboardingProgressProps): React.ReactElement | null {
  const [dismissed, dismiss] = useOnboardingDismissed();
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const {
    query,
    refresh,
    createTestPullRequest,
    testPullRequest,
    setTestPullRequest,
  } = useOnboardingStatus(workspaceId);

  if (dismissed) return null;

  const status: OnboardingStatus | undefined = query.data;
  if (!status) {
    return (
      <section
        data-onboarding-checklist
        aria-label="Getting started"
        className="border-y border-cyan-200/15 py-5"
      >
        <p className="font-mono text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-cyan-100/80">
          Getting started
        </p>
        <p className="mt-2 text-sm text-slate-400">
          {query.isError
            ? "Getting started progress is unavailable right now."
            : "Loading getting started progress..."}
        </p>
        {query.isError ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={refresh}
          >
            Retry
          </Button>
        ) : null}
      </section>
    );
  }

  const facts = status.facts;
  const reviewStatus: OnboardingReviewStatus =
    facts.testPullRequest?.reviewStatus ?? "waiting";
  const progressPercent =
    status.total > 0 ? Math.round((status.completed / status.total) * 100) : 0;

  async function handleCreateTestPullRequest() {
    setCreating(true);
    setActionError(null);
    const result = await createTestPullRequest(
      facts.repositoryTarget?.id ?? null,
    );
    if (result.ok) {
      setTestPullRequest({
        number: result.number,
        url: result.url,
        repositoryId: result.repositoryId,
        repositoryFullName: result.repositoryFullName,
        provider: result.provider,
      });
    } else {
      setActionError(errorText(result.error));
    }
    setCreating(false);
  }

  return (
    <section
      data-onboarding-checklist
      aria-labelledby="dashboard-onboarding-title"
      className="border-y border-cyan-200/15 py-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-cyan-100/80">
            Getting started
          </p>
          <h2
            id="dashboard-onboarding-title"
            className="mt-1 text-lg font-semibold text-cyan-50 sm:text-xl"
          >
            Get your first review running
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-400 sm:text-sm">
            Follow these steps to connect a repository and see ReviewRouter
            review a pull request.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs text-cyan-100/90">
            {status.completed} / {status.total} complete
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Dismiss getting started checklist"
            className="h-8 w-8 px-0"
            onClick={dismiss}
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div
        role="progressbar"
        aria-label="Getting started progress"
        aria-valuemin={0}
        aria-valuemax={status.total}
        aria-valuenow={status.completed}
        className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-cyan-200/10"
      >
        <div
          className="h-full rounded-full bg-cyan-300 transition-[width] duration-300"
          style={{ width: `${progressPercent}%` }}
        />
      </div>
      <ol className="mt-4 divide-y divide-cyan-200/10 border-y border-cyan-200/10">
        {status.steps.map((step) => (
          <li
            key={step.id}
            data-onboarding-step={step.id}
            data-state={step.state}
            className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:gap-4"
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <StepMarker step={step} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3
                    className={[
                      "text-sm font-semibold",
                      step.state === "upcoming"
                        ? "text-slate-300"
                        : "text-cyan-50",
                    ].join(" ")}
                  >
                    {step.title}
                  </h3>
                  {step.state === "complete" ? (
                    <Badge tone="success" size="xs">
                      Done
                    </Badge>
                  ) : step.state === "current" ? (
                    <Badge tone="accent" size="xs">
                      Next
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-0.5 text-xs leading-5 text-slate-400 sm:text-sm">
                  {step.summary}
                </p>
                {step.id === "first_review" && testPullRequest ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    <a
                      href={testPullRequest.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-w-0 items-center gap-1 break-all text-cyan-200 underline"
                    >
                      {testPullRequest.repositoryFullName} #
                      {testPullRequest.number}
                      <ExternalLink
                        aria-hidden="true"
                        className="h-3 w-3 shrink-0"
                      />
                    </a>
                    <Badge tone={reviewTone(reviewStatus)} size="xs">
                      {onboardingReviewStatusLabel(reviewStatus)}
                    </Badge>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={refresh}
                    >
                      <RefreshCw aria-hidden="true" className="h-3 w-3" />
                      Refresh
                    </Button>
                  </div>
                ) : null}
                {step.id === "first_review" && actionError ? (
                  <p
                    role="alert"
                    className="mt-2 text-xs leading-5 text-amber-100"
                  >
                    {actionError}
                  </p>
                ) : null}
                <details className="group mt-1">
                  <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs text-cyan-200/80 transition-colors hover:text-cyan-100">
                    Details
                    <ChevronDown
                      aria-hidden="true"
                      className="h-3 w-3 transition-transform group-open:rotate-180"
                    />
                  </summary>
                  <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-400">
                    {step.detail}
                  </p>
                </details>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2 pl-9 sm:pl-0">
              {step.actionKind === "create-pr" ? (
                <Button
                  type="button"
                  variant={step.state === "current" ? "solid" : "outline"}
                  size="sm"
                  className="min-h-9 rounded-lg"
                  disabled={step.actionDisabled || creating}
                  onClick={handleCreateTestPullRequest}
                >
                  {creating ? "Creating..." : step.actionLabel}
                </Button>
              ) : step.actionLabel && !step.actionDisabled ? (
                <LinkButton
                  href={onboardingStepHref(step.id, workspaceKey, facts)}
                  variant={step.state === "current" ? "solid" : "outline"}
                  size="sm"
                  className="min-h-9 rounded-lg"
                >
                  {step.actionLabel}
                </LinkButton>
              ) : step.actionLabel ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-9 rounded-lg"
                  disabled
                >
                  {step.actionLabel}
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
