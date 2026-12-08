"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, SelectField } from "@reviewrouter/ui";
import { PullRequestList, PullRequestTimeline } from "@pr-monitor/react";
import type { PullRequestPage, ReaderResult } from "@pr-monitor/core";
import { usePrivateQueryScope } from "../../../workspace-access/ui";
import { isPrMonitorPullRequestNumber } from "../../domain/limits";
import {
  isPrMonitorAccessFailure,
  isPrMonitorScopeMismatch,
  prMonitorRetryDelay,
  safePrMonitorError,
  type PrMonitorRepository,
} from "../../adapters/outbound-http/pr-monitor-api";
import { usePrMonitorQueries } from "../hooks/use-pr-monitor-queries";

const styles = {
  root: "min-w-0 text-[color:var(--rr-color-text)] [--color-text:var(--rr-color-text)] [--color-border:var(--rr-color-border)] [--pr-monitor-positive:var(--rr-chart-green)] [--pr-monitor-warning:var(--rr-chart-amber)]",
  header: "mb-5 flex flex-wrap items-end justify-between gap-5",
  title: "m-0 text-[1.65rem] font-[650] tracking-[-0.04em]",
  subtitle:
    "mt-[0.4rem] max-w-[38rem] text-sm leading-[1.65] text-[color:var(--rr-color-text-muted)]",
  repository: "min-w-60 max-w-full max-[900px]:w-full max-[900px]:min-w-0",
  toolbar: "mb-4 flex items-center justify-between gap-3",
  live: "text-xs text-[color:var(--rr-color-text-muted)]",
  columns:
    "grid grid-cols-[minmax(220px,0.8fr)_minmax(0,1.7fr)] items-start gap-6 max-[900px]:grid-cols-1",
  list: "min-w-0",
  detail:
    "min-w-0 border-l border-[color:var(--rr-color-border)] pl-6 max-[900px]:border-t max-[900px]:border-l-0 max-[900px]:pt-5 max-[900px]:pl-0",
  notice:
    "mt-3 mb-5 border-l-2 border-[color:var(--rr-chart-amber)] px-4 py-3 text-[0.85rem] leading-[1.6] text-[color:var(--rr-color-text-muted)] [&_p]:m-0 [&_p]:mb-2",
  empty: "py-4 text-sm leading-[1.7] text-[color:var(--rr-color-text-muted)]",
};

export interface PrMonitorViewProps {
  readonly actorId: string;
  readonly workspaceId: string;
  readonly seedId: string;
  readonly repositories: readonly PrMonitorRepository[];
  readonly initialRepositoryId: string | null;
  readonly initialPage: ReaderResult<PullRequestPage> | null;
  readonly initialNumber?: number | null;
  readonly now: string;
}

export function PrMonitorView(props: PrMonitorViewProps) {
  return (
    <PrMonitorInstance
      key={JSON.stringify([props.actorId, props.workspaceId, props.seedId])}
      {...props}
    />
  );
}

function PrMonitorInstance(props: PrMonitorViewProps) {
  const router = useRouter();
  const access = usePrivateQueryScope(
    {
      namespace: "pr-monitor",
      actorId: props.actorId,
      workspaceId: props.workspaceId,
      seedId: props.seedId,
    },
    isPrMonitorAccessFailure,
    isPrMonitorScopeMismatch,
  );
  const [repositoryId, setRepositoryId] = useState(props.initialRepositoryId);
  const [selectedNumber, setSelectedNumber] = useState(
    isPrMonitorPullRequestNumber(props.initialNumber)
      ? props.initialNumber
      : null,
  );
  const chooseRepository = (value: string) => {
    if (!props.repositories.some((repository) => repository.id === value))
      return;
    setRepositoryId(value);
    setSelectedNumber(null);
    updateSelectionUrl(value, null);
  };
  return (
    <section
      id="dashboard-section-content"
      aria-label="Repository pull requests"
      className={styles.root}
    >
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Pull requests</h1>
          <p className={styles.subtitle}>
            Follow checks, workflow attempts and reviews for your GitHub
            repositories.
          </p>
        </div>
        {!access.denied && props.repositories.length > 0 && (
          <SelectField
            name="pr-monitor-repository"
            label="Repository"
            value={repositoryId ?? ""}
            options={props.repositories.map((repository) => ({
              value: repository.id,
              label: repository.fullName,
            }))}
            onValueChange={chooseRepository}
            className={styles.repository}
          />
        )}
      </header>
      {access.denied ? (
        <div role="alert" className={styles.notice}>
          <p>
            Access to these pull requests has changed. Reload to check your
            current workspace access.
          </p>
          <Button variant="outline" size="sm" onClick={() => router.refresh()}>
            Reload access
          </Button>
        </div>
      ) : repositoryId ? (
        <RepositoryMonitor
          key={repositoryId}
          {...props}
          repositoryId={repositoryId}
          selectedNumber={selectedNumber}
          access={access}
          onSelect={(number) => {
            setSelectedNumber(number);
            updateSelectionUrl(repositoryId, number);
          }}
        />
      ) : (
        <p role="status" className={styles.empty}>
          No GitHub repositories are available in this workspace. Connect a
          repository in Repositories to follow its pull requests.
        </p>
      )}
    </section>
  );
}

function updateSelectionUrl(repositoryId: string, number: number | null): void {
  const url = new URL(window.location.href);
  url.searchParams.set("repositoryId", repositoryId);
  if (number === null) url.searchParams.delete("prNumber");
  else url.searchParams.set("prNumber", String(number));
  window.history.replaceState(null, "", url.href);
}

function RepositoryMonitor(
  props: PrMonitorViewProps & {
    repositoryId: string;
    selectedNumber: number | null;
    access: ReturnType<typeof usePrivateQueryScope>;
    onSelect: (number: number) => void;
  },
) {
  const {
    list,
    snapshot,
    error,
    listError,
    isReconciling,
    live,
    reconciledRevision,
    refresh,
    loadMore,
  } = usePrMonitorQueries({
    scope: {
      actorId: props.actorId,
      workspaceId: props.workspaceId,
      repositoryId: props.repositoryId,
    },
    seedId: props.seedId,
    selectedNumber: props.selectedNumber,
    access: props.access,
    initialPage:
      props.repositoryId === props.initialRepositoryId
        ? props.initialPage
        : null,
  });
  const [now, setNow] = useState(props.now);
  useEffect(() => {
    setNow(new Date().toISOString());
  }, [
    list.dataUpdatedAt,
    snapshot.dataUpdatedAt,
    list.isFetching,
    snapshot.isFetching,
  ]);
  const items = [
    ...new Map(
      (list.data?.pages.flatMap((page) => page.items) ?? []).map((item) => [
        item.number,
        item,
      ]),
    ).values(),
  ];
  const problem = error ? safePrMonitorError(error) : null;
  const blocked = prMonitorRetryDelay(error) > 0;
  return (
    <>
      <div
        className={styles.toolbar}
        data-pr-monitor-reconciled-revision={reconciledRevision ?? undefined}
      >
        <p role="status" className={styles.live}>
          {live === "connected"
            ? "Live updates connected"
            : live === "paused"
              ? "Updates paused while this tab is hidden"
              : "Reconnecting to live updates"}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={refresh}
          disabled={
            list.isFetching || snapshot.isFetching || blocked || isReconciling
          }
        >
          Refresh
        </Button>
      </div>
      {problem && (
        <div role="alert" className={styles.notice}>
          {problem.message}
          {problem.retryAt && (
            <p>
              Updates resume after{" "}
              <time dateTime={problem.retryAt}>
                {new Date(problem.retryAt)
                  .toISOString()
                  .replace("T", " ")
                  .slice(0, 19)}{" "}
                UTC
              </time>
              .
            </p>
          )}
        </div>
      )}
      <div className={styles.columns}>
        <div className={styles.list}>
          <PullRequestList
            items={items}
            selectedNumber={props.selectedNumber ?? undefined}
            onSelect={(item) => props.onSelect(item.number)}
            loading={list.isFetching}
            error={listError ? safePrMonitorError(listError) : null}
            onLoadMore={
              list.hasNextPage && !blocked && !isReconciling
                ? loadMore
                : undefined
            }
          />
        </div>
        <div className={styles.detail}>
          {snapshot.data ? (
            <PullRequestTimeline
              snapshot={snapshot.data}
              now={now}
              refreshing={snapshot.isFetching}
              error={snapshot.error ? safePrMonitorError(snapshot.error) : null}
            />
          ) : (
            <p role="status" className={styles.empty}>
              {snapshot.isFetching
                ? "Loading pull request…"
                : props.selectedNumber === null
                  ? "Select a pull request to see checks, workflow attempts and reviews."
                  : "This pull request could not be loaded. Refresh to try again."}
            </p>
          )}
        </div>
      </div>
    </>
  );
}
