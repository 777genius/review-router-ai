"use client";

import { Badge, Button } from "@reviewrouter/ui";
import {
  Check,
  CircleDot,
  ExternalLink,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import {
  onboardingReviewStatusLabel,
  providerPathLabel,
  type OnboardingProviderOption,
  type OnboardingRepositoryOption,
  type OnboardingSnapshot,
  type OnboardingTaskView,
} from "../../application/onboarding-view-model";
import type { OnboardingReviewStatus } from "../../domain/onboarding-progress";

function reviewTone(status: OnboardingReviewStatus) {
  if (status === "completed" || status === "partial") return "success" as const;
  if (status === "failed" || status === "superseded" || status === "unknown")
    return "danger" as const;
  if (status === "queued" || status === "running") return "accent" as const;
  return "neutral" as const;
}

export function TaskStateIcon({ task }: { readonly task: OnboardingTaskView }) {
  if (task.status === "complete")
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-emerald-300/40 bg-emerald-300/10 text-emerald-200"
      >
        <Check className="h-3.5 w-3.5" />
      </span>
    );
  if (task.status === "current")
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-cyan-300/60 bg-cyan-300/10 text-cyan-100"
      >
        <CircleDot className="h-3.5 w-3.5" />
      </span>
    );
  if (task.status === "blocked" || task.status === "unknown")
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-amber-300/50 bg-amber-300/10 text-amber-100"
      >
        {task.status === "blocked" ? (
          <TriangleAlert className="h-3.5 w-3.5" />
        ) : (
          "?"
        )}
      </span>
    );
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-600/60 text-[0.65rem] font-mono text-slate-500"
    >
      {task.id === "repositories"
        ? "1"
        : task.id === "provider"
          ? "2"
          : task.id === "repository"
            ? "3"
            : "4"}
    </span>
  );
}

export function currentTaskIndex(snapshot: OnboardingSnapshot): number {
  const index = snapshot.tasks.findIndex(
    (task) =>
      task.status === "current" ||
      task.status === "blocked" ||
      task.status === "unknown",
  );
  return index >= 0 ? index : snapshot.tasks[0] ? 0 : 0;
}

export function ProviderOptions({
  options,
  repositoryOptions,
}: {
  readonly options: readonly OnboardingProviderOption[];
  readonly repositoryOptions: readonly OnboardingRepositoryOption[];
}) {
  const names = new Map(repositoryOptions.map((item) => [item.id, item.fullName]));
  const rows = [...new Map(options.map((item) => [`${item.repositoryId}:${item.kind}`, item])).values()];
  if (rows.length === 0) return null;
  return (
    <ul className="mt-3 space-y-1.5 text-xs text-slate-400">
      {rows.map((option) => (
        <li key={`${option.repositoryId}:${option.kind}`} className="flex items-center gap-2">
          <Badge tone={option.ready ? "success" : "neutral"} size="xs">
            {option.ready ? "Ready" : "Needs setup"}
          </Badge>
          <span>{providerPathLabel(option.kind)}</span>
          <span className="text-slate-600">·</span>
          <span className="truncate">{names.get(option.repositoryId) ?? "Repository"}</span>
        </li>
      ))}
    </ul>
  );
}

export function ReviewRow({
  snapshot,
  onRefresh,
}: {
  readonly snapshot: OnboardingSnapshot;
  readonly onRefresh: () => void;
}) {
  const tracked = snapshot.trackedTestPullRequest;
  if (!tracked) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
      <a
        href={tracked.url}
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-w-0 items-center gap-1 break-all text-cyan-200 underline"
      >
        {tracked.repositoryFullName} #{tracked.number}
        <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0" />
      </a>
      <Badge tone={reviewTone(tracked.reviewStatus)} size="xs">
        {onboardingReviewStatusLabel(tracked.reviewStatus)}
      </Badge>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 gap-1 px-2 text-xs"
        onClick={onRefresh}
      >
        <RefreshCw aria-hidden="true" className="h-3 w-3" />
        Refresh
      </Button>
      {tracked.reviewStatus === "waiting" ? (
        <p className="w-full text-slate-500">
          Waiting for a review signal. If nothing appears after a minute, open
          the repository health page or check the connection.
        </p>
      ) : null}
    </div>
  );
}

export function ConfirmTestPullRequest({
  repository,
  creating,
  error,
  onConfirm,
  onCancel,
}: {
  readonly repository: OnboardingRepositoryOption | null;
  readonly creating: boolean;
  readonly error: string | null;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  if (!repository) return null;
  return (
    <div className="mt-3 rounded-xl border border-cyan-200/20 bg-cyan-950/20 p-3">
      <p className="text-xs leading-5 text-cyan-100">
        A real pull request or merge request will be opened in{" "}
        <span className="font-medium">{repository.fullName}</span>. Other CI
        workflows may also run on this branch.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="solid"
          size="sm"
          className="min-h-9 rounded-lg"
          disabled={creating}
          onClick={onConfirm}
        >
          {creating ? "Creating..." : "Create pull request"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-9 rounded-lg"
          disabled={creating}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-xs leading-5 text-amber-100">
          {error}
        </p>
      ) : null}
    </div>
  );
}

