"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import useEmblaCarousel from "embla-carousel-react";
import {
  Badge,
  Button,
  LinkButton,
  SearchSelectField,
} from "@reviewrouter/ui";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import type { OnboardingSnapshot } from "../../application/onboarding-view-model";
import {
  ConfirmTestPullRequest,
  ProviderOptions,
  ReviewRow,
  TaskStateIcon,
  currentTaskIndex,
} from "./onboarding-parts";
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
    case "forbidden_origin":
      return "You do not have permission to create a test pull request in this workspace.";
    case "repository_not_found":
      return "That repository is no longer available. Refresh and try again.";
    case "repository_not_ready":
      return "Finish repository setup before creating a test pull request.";
    case "repository_empty":
      return "The repository has no default branch, so a test pull request cannot be created.";
    case "provider_connection_missing":
      return "Reconnect GitHub or GitLab in Connections, then try again.";
    case "repository_write_forbidden":
      return "ReviewRouter cannot write to this repository. Open a pull request manually instead.";
    case "rate_limited":
      return "Too many test pull requests. Try again later or open one manually.";
    default:
      return "The test pull request could not be created. Check the repository connection and try again.";
  }
}

function OnboardingCarousel({
  snapshot,
  onDismiss,
  onRefresh,
  creating,
  error,
  confirming,
  onBeginConfirm,
  onCancelConfirm,
  onConfirmTestPullRequest,
  selectedRepositoryId,
  onSelectedRepositoryChange,
}: {
  readonly snapshot: OnboardingSnapshot;
  readonly onDismiss: () => void;
  readonly onRefresh: () => void;
  readonly creating: boolean;
  readonly error: string | null;
  readonly confirming: boolean;
  readonly onBeginConfirm: () => void;
  readonly onCancelConfirm: () => void;
  readonly onConfirmTestPullRequest: () => void;
  readonly selectedRepositoryId: string;
  readonly onSelectedRepositoryChange: (repositoryId: string) => void;
}) {
  const initialIndex = currentTaskIndex(snapshot);
  const [emblaRef, emblaApi] = useEmblaCarousel({
    align: "center",
    loop: false,
    startIndex: initialIndex,
  });
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [search, setSearch] = useState("");
  const selectedRepository =
    snapshot.readyRepositories.find(
      (repository) => repository.id === selectedRepositoryId,
    ) ??
    snapshot.readyRepositories[0] ??
    null;

  useEffect(() => {
    if (!emblaApi) return;
    const onSelect = () => setActiveIndex(emblaApi.selectedScrollSnap());
    onSelect();
    emblaApi.on("select", onSelect);
    return () => {
      emblaApi.off("select", onSelect);
    };
  }, [emblaApi]);

  const scrollTo = (index: number) => {
    emblaApi?.scrollTo(index);
    setActiveIndex(index);
  };

  const repositorySearch = (
    <div className="mt-3">
      {snapshot.readyRepositories.length > 1 ? (
        <SearchSelectField
          label="Repository"
          value={{
            value: selectedRepository?.id ?? "",
            label: selectedRepository?.fullName ?? "Choose a repository",
          }}
          options={snapshot.readyRepositories
            .filter(
              (repository) =>
                !search.trim() ||
                repository.fullName
                  .toLowerCase()
                  .includes(search.trim().toLowerCase()),
            )
            .map((repository) => ({
              value: repository.id,
              label: repository.fullName,
            }))}
          search={search}
          onSearchChange={setSearch}
          onValueChange={(option) => onSelectedRepositoryChange(option.value)}
          className="max-w-md"
        />
      ) : selectedRepository ? (
        <p className="text-xs text-slate-400">
          Repository: <span className="text-cyan-100">{selectedRepository.fullName}</span>
        </p>
      ) : null}
    </div>
  );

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
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs text-cyan-100/90">
            {snapshot.progress.completed} / {snapshot.progress.total} complete
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Dismiss getting started checklist"
            className="h-8 w-8 px-0"
            onClick={onDismiss}
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <ol
        className="mt-4 flex gap-1 overflow-x-auto border-b border-cyan-200/10 pb-3"
        aria-label="Getting started steps"
      >
        {snapshot.tasks.map((task, index) => (
          <li key={task.id} className="min-w-max">
            <button
              type="button"
              onClick={() => scrollTo(index)}
              aria-current={activeIndex === index ? "step" : undefined}
              className={[
                "flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors motion-reduce:transition-none",
                activeIndex === index
                  ? "bg-cyan-200/10 text-cyan-50"
                  : "text-slate-400 hover:text-cyan-100",
              ].join(" ")}
            >
              <TaskStateIcon task={task} />
              <span>{task.title}</span>
            </button>
          </li>
        ))}
      </ol>

      <div className="relative mt-4">
        <div ref={emblaRef} className="overflow-hidden">
          <div className="-ml-3 flex">
            {snapshot.tasks.map((task) => {
              const taskError = task.id === "first_review" ? error : null;
              return (
                <div
                  key={task.id}
                  className="min-w-0 shrink-0 basis-[88%] pl-3 sm:basis-[50%] lg:basis-[34%]"
                >
                  <article className="flex h-full min-h-[13rem] flex-col rounded-2xl border border-cyan-200/10 bg-slate-950/35 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-cyan-50">
                        {task.title}
                      </h3>
                      {task.status === "complete" ? (
                        <Badge tone="success" size="xs">Done</Badge>
                      ) : task.status === "current" ? (
                        <Badge tone="accent" size="xs">Next</Badge>
                      ) : task.status === "blocked" ? (
                        <Badge tone="warning" size="xs">Needs attention</Badge>
                      ) : task.status === "unknown" ? (
                        <Badge tone="neutral" size="xs">Unknown</Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs leading-5 text-slate-400 sm:text-sm">
                      {task.summary}
                    </p>
                    {task.id === "provider" ? (
                      <ProviderOptions
                        options={snapshot.providerOptions}
                        repositoryOptions={snapshot.readyRepositories}
                      />
                    ) : null}
                    {task.id === "first_review" ? (
                      <>
                        <ReviewRow snapshot={snapshot} onRefresh={onRefresh} />
                        {selectedRepository && task.status !== "complete" ? (
                          repositorySearch
                        ) : null}
                        {selectedRepository &&
                        task.status !== "complete" &&
                        confirming ? (
                          <ConfirmTestPullRequest
                            repository={selectedRepository}
                            creating={creating}
                            error={taskError}
                            onConfirm={onConfirmTestPullRequest}
                            onCancel={onCancelConfirm}
                          />
                        ) : null}
                      </>
                    ) : null}
                    <p className="mt-3 flex-1 text-xs leading-5 text-slate-500">
                      {task.detail}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {task.action.kind === "link" ? (
                        <LinkButton
                          href={task.action.href}
                          variant={task.status === "current" ? "solid" : "outline"}
                          size="sm"
                          className="min-h-9 rounded-lg"
                        >
                          {task.action.label}
                        </LinkButton>
                      ) : task.action.kind === "create_test_pull_request" ? (
                        <Button
                          type="button"
                          variant={task.status === "current" ? "solid" : "outline"}
                          size="sm"
                          className="min-h-9 rounded-lg"
                          disabled={creating}
                          onClick={onBeginConfirm}
                        >
                          {task.action.label}
                        </Button>
                      ) : null}
                      {task.id === "first_review" && task.status === "complete" ? (
                        <Button type="button" variant="ghost" size="sm" onClick={onRefresh}>
                          Refresh
                        </Button>
                      ) : null}
                    </div>
                  </article>
                </div>
              );
            })}
          </div>
        </div>
        {snapshot.tasks.length > 1 ? (
          <>
            <button
              type="button"
              aria-label="Previous step"
              className="absolute left-0 top-1/2 z-10 -translate-x-2 -translate-y-1/2 rounded-full border border-cyan-200/20 bg-slate-950/90 p-1.5 text-cyan-100 disabled:opacity-30"
              disabled={activeIndex === 0}
              onClick={() => scrollTo(Math.max(0, activeIndex - 1))}
            >
              <ChevronLeft aria-hidden="true" className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label="Next step"
              className="absolute right-0 top-1/2 z-10 -translate-y-1/2 translate-x-2 rounded-full border border-cyan-200/20 bg-slate-950/90 p-1.5 text-cyan-100 disabled:opacity-30"
              disabled={activeIndex === snapshot.tasks.length - 1}
              onClick={() => scrollTo(Math.min(snapshot.tasks.length - 1, activeIndex + 1))}
            >
              <ChevronRight aria-hidden="true" className="h-4 w-4" />
            </button>
          </>
        ) : null}
      </div>
    </section>
  );
}

export function DashboardOnboardingProgress({
  workspaceId,
}: DashboardOnboardingProgressProps): React.ReactElement | null {
  const searchParams = useSearchParams();
  const preview = searchParams.get("onboarding") === "preview";
  const [dismissed, dismiss] = useOnboardingDismissed(workspaceId);
  const { query, refresh, createTestPullRequest, pointer, setPointer } =
    useOnboardingStatus(workspaceId, { enabled: !dismissed, preview });
  const [creating, setCreating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedRepositoryId, setSelectedRepositoryId] = useState("");
  const attemptKeyRef = useRef<string | null>(null);
  const data = query.data;

  useEffect(() => {
    if (!data) return;
    if (pointer && data.trackedTestPullRequest === null) setPointer(null);
  }, [data, pointer, setPointer]);

  useEffect(() => {
    if (!data || data.readyRepositories.length === 0) return;
    setSelectedRepositoryId((current) =>
      data.readyRepositories.some((repository) => repository.id === current)
        ? current
        : data.readyRepositories[0]!.id,
    );
  }, [data]);

  if (dismissed) return null;

  const beginConfirm = () => {
    if (!attemptKeyRef.current) attemptKeyRef.current = crypto.randomUUID();
    setConfirming(true);
  };

  const cancelConfirm = () => {
    if (creating) return;
    attemptKeyRef.current = null;
    setConfirming(false);
    setError(null);
  };

  const handleConfirm = async () => {
    const repository = data?.readyRepositories.find(
      (candidate) => candidate.id === selectedRepositoryId,
    );
    if (!repository || creating) return;
    setCreating(true);
    setError(null);
    const idempotencyKey =
      attemptKeyRef.current ?? (attemptKeyRef.current = crypto.randomUUID());
    const result = await createTestPullRequest({
      repositoryId: repository.id,
      idempotencyKey,
    });
    if (!result.ok) {
      setError(errorText(result.error));
    } else {
      attemptKeyRef.current = null;
      setConfirming(false);
    }
    setCreating(false);
  };

  if (!data) {
    return (
      <section
        data-onboarding-loading
        aria-label="Getting started"
        className="min-h-[13rem] border-y border-cyan-200/15 py-5"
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
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={refresh}>
            Retry
          </Button>
        ) : null}
      </section>
    );
  }

  if (data.hidden) return null;

  return (
    <OnboardingCarousel
      snapshot={data}
      onDismiss={dismiss}
      onRefresh={refresh}
      creating={creating}
      error={error}
      confirming={confirming}
      onBeginConfirm={beginConfirm}
      onCancelConfirm={cancelConfirm}
      onConfirmTestPullRequest={() => void handleConfirm()}
      selectedRepositoryId={selectedRepositoryId}
      onSelectedRepositoryChange={setSelectedRepositoryId}
    />
  );
}
