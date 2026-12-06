"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, SelectField } from "@reviewrouter/ui";
import {
  memoryDashboardApi,
  memoryExportHref,
  memoryOperationKey,
  memoryPageKey,
  type MemoryDashboardApi,
} from "../../adapters/outbound-http/memory-dashboard-api";
import { redactForgottenEntryAcrossCachedPages } from "../state/memory-dashboard-cache";
import type {
  MemoryDashboardMutation,
  MemoryKnowledgePage,
  MemoryOperationView,
  MemoryUnconfirmedChange,
} from "../../application/memory-knowledge-view";
import {
  type Dialog,
  inputClass,
  MemoryChangeDialog,
} from "./memory-change-dialog";
import { Notice } from "./memory-notice";
import { dateLabel } from "../../application/memory-date-label";

const pending = (state?: MemoryOperationView["state"]) =>
  state !== undefined && !["published", "completed", "failed"].includes(state);

export function MemoryKnowledgeScreen({
  initialData,
  api = memoryDashboardApi,
  onScopeChange,
  onPageChange,
  onTopicChange,
  unconfirmedChange,
  onUnconfirmedChange,
}: {
  readonly initialData: MemoryKnowledgePage;
  readonly api?: MemoryDashboardApi;
  readonly onScopeChange: (repositoryId: string | null) => void;
  readonly onPageChange: (cursor: string | null) => void;
  readonly onTopicChange: (topicId: string | null) => void;
  readonly unconfirmedChange: MemoryUnconfirmedChange | null;
  readonly onUnconfirmedChange: (
    change: MemoryUnconfirmedChange | null,
    commandId: string,
  ) => void;
}): React.ReactElement {
  const client = useQueryClient();
  const selection = {
    workspaceId: initialData.workspaceId,
    repositoryId: initialData.repositoryId,
  };
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const scopedChange =
    unconfirmedChange?.request.workspaceId === selection.workspaceId &&
    unconfirmedChange.request.repositoryId === selection.repositoryId
      ? unconfirmedChange
      : null;
  const [commandId, setCommandId] = useState<string | null>(
    scopedChange?.request.commandId ?? null,
  );
  const operation = useQuery({
    queryKey: memoryOperationKey(selection, commandId),
    queryFn: ({ signal }) =>
      api.progress({ ...selection, commandId: commandId! }, signal),
    enabled: commandId !== null,
    staleTime: 1_000,
    retry: 1,
    refetchInterval: (query) =>
      pending(query.state.data?.state) ? 2_000 : false,
  });
  const pageQuery = useQuery({
    queryKey: memoryPageKey(initialData),
    queryFn: ({ signal }) =>
      api.list(
        {
          ...selection,
          cursor: initialData.cursor,
          topicId: initialData.topicId,
        },
        signal,
      ),
    initialData,
    staleTime: 20_000,
    retry: 1,
    refetchInterval: (query) =>
      pending(operation.data?.state) ||
      query.state.data?.entries.some((entry) => entry.pendingCommandId)
        ? 3_000
        : false,
  });
  useEffect(() => {
    let active = true;
    const progress = operation.data;
    const acknowledged = progress?.id === scopedChange?.request.commandId;
    if (progress && (acknowledged || !pending(progress.state))) {
      const reconcile = async () => {
        if (
          acknowledged &&
          scopedChange?.request.action === "forget" &&
          scopedChange.request.entryId === progress.entryId
        )
          await redactForgottenEntryAcrossCachedPages(
            client,
            selection,
            progress,
          );
        if (!active) return;
        void client.invalidateQueries({
          queryKey: [
            "memory-knowledge",
            selection.workspaceId,
            selection.repositoryId,
          ],
        });
        if (acknowledged) {
          onUnconfirmedChange(null, progress.id);
          setDialog((current) =>
            current?.requestId === progress.id ? null : current,
          );
        }
      };
      void reconcile();
    }
    return () => {
      active = false;
    };
  }, [
    client,
    operation.data?.state,
    operation.data?.id,
    selection.workspaceId,
    selection.repositoryId,
    scopedChange?.request.commandId,
    onUnconfirmedChange,
  ]);
  const page = pageQuery.data;
  const busy =
    pending(operation.data?.state) &&
    operation.data?.state !== "cleanup_pending";
  const pendingEntryId = pending(operation.data?.state)
    ? operation.data?.entryId
    : null;
  const accepted = async (
    result: MemoryOperationView,
    input: MemoryDashboardMutation,
  ) => {
    if (
      input.action === "forget" &&
      input.commandId === result.id &&
      input.entryId === result.entryId
    )
      await redactForgottenEntryAcrossCachedPages(client, selection, result);
    client.setQueryData(memoryOperationKey(selection, result.id), result);
    setDialog((current) => (current?.requestId === result.id ? null : current));
    onUnconfirmedChange(null, result.id);
    await client.invalidateQueries({
      queryKey: [
        "memory-knowledge",
        selection.workspaceId,
        selection.repositoryId,
      ],
    });
  };
  const activeCount = page.entries.filter(
    (entry) => entry.status === "active",
  ).length;
  return (
    <section
      id="dashboard-section-content"
      aria-label="Memory management"
      className="mx-auto w-full min-w-0 max-w-5xl pb-10 text-slate-100"
    >
      <div className="flex flex-wrap items-start justify-between gap-5 border-b border-white/10 pb-6">
        <div className="max-w-2xl">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-cyan-200">
            Shared review knowledge
          </p>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Memory
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-400">
            Maintain team rules and useful observations learned from authorized
            discussions. Workspace rules are shared across repositories;
            repository knowledge applies to one project.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          {page.canExport ? (
            <a
              href={memoryExportHref(selection)}
              className="inline-flex min-h-11 items-center rounded-xl border border-white/15 px-4 text-sm font-medium text-slate-200 transition hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
            >
              Export
            </a>
          ) : null}
          {page.canManage ? (
            <Button
              tone="accent"
              disabled={
                !page.writesEnabled || busy || unconfirmedChange !== null
              }
              onClick={() => setDialog({ action: "save", entry: null })}
            >
              Add memory
            </Button>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-5 py-6">
        <div className="w-full sm:max-w-sm">
          <SelectField
            name="memory-scope"
            label="Show knowledge for"
            value={page.repositoryId ?? "workspace"}
            onValueChange={(value) =>
              onScopeChange(value === "workspace" ? null : value)
            }
            options={[
              ...(page.workspaceVisible
                ? [{ value: "workspace", label: "Workspace · shared rules" }]
                : []),
              ...page.repositories.map((repository) => ({
                value: repository.id,
                label: repository.label,
              })),
            ]}
          />
        </div>
        <p className="text-sm text-slate-400">
          {activeCount} active on this page{" "}
          <span aria-hidden="true" className="mx-2 text-slate-600">
            ·
          </span>{" "}
          {page.canManage ? "You can edit these memories" : "View only"}
        </p>
      </div>
      <form
        className="mb-6 flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          const value = String(
            new FormData(event.currentTarget).get("memory-topic") ?? "",
          ).trim();
          onTopicChange(value || null);
        }}
      >
        <label className="grid w-full gap-2 text-sm text-slate-300 sm:w-64">
          Filter by topic
          <input
            name="memory-topic"
            defaultValue={page.topicId ?? ""}
            list="memory-topics"
            maxLength={100}
            pattern="[a-zA-Z0-9_-]+"
            placeholder="Any topic, e.g. database"
            className={inputClass}
          />
        </label>
        <datalist id="memory-topics">
          {[...new Set(page.entries.flatMap((entry) => entry.topics))]
            .sort()
            .map((topic) => (
              <option key={topic} value={topic} />
            ))}
        </datalist>
        <Button type="submit" variant="outline">
          Apply filter
        </Button>
        {page.topicId ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => onTopicChange(null)}
          >
            All entries
          </Button>
        ) : null}
        {page.topicId ? (
          <p className="w-full break-words text-xs leading-5 text-slate-400">
            Showing stored knowledge tagged {page.topicId}. Select All entries
            to check changes that are still processing.
          </p>
        ) : null}
      </form>
      {page.availability !== "ready" || !page.writesEnabled ? (
        <Notice>
          {page.availability === "unavailable"
            ? "Memory is temporarily unavailable. Some text cannot be loaded. Existing reviews continue without memory when it is unavailable."
            : "Memory saving is turned off for this selection. You can still view available knowledge and remove entries you manage."}
        </Notice>
      ) : null}
      {pageQuery.isError ? (
        <Notice>
          We could not refresh this list. The last loaded view is shown.{" "}
          <Button
            size="sm"
            variant="ghost"
            className="underline"
            onClick={() => void pageQuery.refetch()}
          >
            Try again
          </Button>
        </Notice>
      ) : null}
      {commandId ? (
        <div
          role="status"
          aria-live="polite"
          className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-300/20 bg-cyan-300/5 px-4 py-3 text-sm text-cyan-100"
        >
          <span>
            {operation.data?.message ?? "Checking the status of your change…"}
            {operation.isError
              ? " Status is temporarily unavailable; your original request is preserved."
              : ""}
          </span>
          <div className="flex flex-wrap gap-3">
            {operation.isError ? (
              <Button
                size="sm"
                variant="ghost"
                className="underline"
                onClick={() => void operation.refetch()}
              >
                Check status again
              </Button>
            ) : null}
            {scopedChange ? (
              <Button
                size="sm"
                variant="ghost"
                className="underline"
                onClick={() => {
                  const { request, entry } = scopedChange;
                  setCommandId(request.commandId);
                  setDialog(
                    request.action === "save"
                      ? { action: "save", entry, requestId: request.commandId }
                      : entry
                        ? {
                            action: request.action,
                            entry,
                            requestId: request.commandId,
                          }
                        : null,
                  );
                }}
              >
                Resume same request
              </Button>
            ) : null}
            {operation.data && !pending(operation.data.state) ? (
              <Button
                size="sm"
                variant="ghost"
                className="underline"
                onClick={() => setCommandId(null)}
              >
                Dismiss
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="border-y border-white/10">
        {page.entries.length === 0 ? (
          <div className="py-16 text-center">
            <h2 className="text-lg font-medium">
              {page.topicId
                ? "No matching memory on this page"
                : "No memory here yet"}
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-400">
              {page.topicId
                ? "Continue to the next page if one is available, or choose All entries to clear the filter."
                : "Add a clear rule that will help reviewers understand how your team works."}
            </p>
          </div>
        ) : (
          page.entries.map((entry) => (
            <article
              key={entry.id}
              className="flex min-w-0 flex-col gap-4 border-b border-white/10 py-6 last:border-b-0 sm:flex-row sm:justify-between sm:gap-7"
            >
              <div className="min-w-0 flex-1">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <Badge
                    size="xs"
                    tone={entry.status === "active" ? "success" : "neutral"}
                  >
                    {entry.status === "active"
                      ? "Active"
                      : entry.status === "retired"
                        ? "Not used"
                        : entry.status === "forget_pending"
                          ? "Forgetting"
                          : entry.status === "forgotten"
                            ? "Forgotten"
                            : "Expired"}
                  </Badge>
                  <Badge size="xs">
                    {entry.kind === "observation"
                      ? "Historical observation"
                      : entry.kind === "exception"
                        ? "Explicit exception"
                        : "Rule"}
                  </Badge>
                  {entry.pendingCommandId ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-xs text-amber-200 underline underline-offset-2"
                      onClick={() => setCommandId(entry.pendingCommandId)}
                    >
                      Check change status
                    </Button>
                  ) : null}
                </div>
                <p className="whitespace-pre-wrap break-words text-[0.95rem] leading-7 text-slate-100">
                  {entry.body ??
                    (entry.status === "forgotten"
                      ? "This memory has been forgotten."
                      : entry.status === "forget_pending"
                        ? "Removed from new reviews. Stored-copy cleanup is still pending."
                        : entry.unavailable === "unsettled"
                          ? "The memory text is still processing."
                          : "The text is temporarily unavailable.")}
                </p>
                {entry.topics.length ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {entry.topics.map((topic) => (
                      <span
                        key={topic}
                        className="max-w-full break-words rounded-md bg-white/5 px-2 py-1 text-xs text-slate-300"
                      >
                        {topic}
                      </span>
                    ))}
                  </div>
                ) : null}
                <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-slate-500">
                  {entry.sourceUrl ? (
                    <a
                      href={entry.sourceUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex min-h-11 items-center text-slate-400 underline decoration-slate-600 underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
                    >
                      {entry.sourceLabel} ↗
                    </a>
                  ) : (
                    <span>{entry.sourceLabel}</span>
                  )}
                  {entry.statementAt ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        Statement{" "}
                        <time dateTime={entry.statementAt}>
                          {dateLabel(entry.statementAt)}
                        </time>
                      </span>
                    </>
                  ) : null}
                  {entry.lastVerifiedAt ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        Verified{" "}
                        <time dateTime={entry.lastVerifiedAt}>
                          {dateLabel(entry.lastVerifiedAt)}
                        </time>
                      </span>
                    </>
                  ) : null}
                </p>
              </div>
              {page.canManage && entry.status !== "forgotten" ? (
                <div className="flex shrink-0 flex-wrap gap-1 self-start">
                  {entry.status === "active" ? (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={
                          !page.writesEnabled ||
                          busy ||
                          !!entry.pendingCommandId ||
                          entry.id === pendingEntryId ||
                          unconfirmedChange !== null ||
                          entry.body === null
                        }
                        onClick={() => setDialog({ action: "save", entry })}
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={
                          unconfirmedChange !== null ||
                          pageQuery.isFetching ||
                          pageQuery.isError
                        }
                        onClick={() => setDialog({ action: "retire", entry })}
                      >
                        Stop using
                      </Button>
                    </>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    tone="danger"
                    disabled={
                      unconfirmedChange !== null ||
                      pageQuery.isFetching ||
                      pageQuery.isError ||
                      (entry.id === pendingEntryId &&
                        operation.data?.state === "cleanup_pending") ||
                      entry.status === "forget_pending"
                    }
                    onClick={() => setDialog({ action: "forget", entry })}
                  >
                    Forget
                  </Button>
                </div>
              ) : null}
            </article>
          ))
        )}
      </div>
      {page.cursor || page.nextCursor ? (
        <nav
          aria-label="Memory pages"
          className="mt-5 flex justify-between gap-3"
        >
          {page.cursor ? (
            <Button variant="outline" onClick={() => onPageChange(null)}>
              First page
            </Button>
          ) : (
            <span />
          )}
          {page.nextCursor ? (
            <Button
              variant="outline"
              onClick={() => onPageChange(page.nextCursor)}
            >
              Next page
            </Button>
          ) : null}
        </nav>
      ) : null}
      <p className="mt-5 max-w-3xl text-xs leading-5 text-slate-500">
        Stopping use removes a memory from new reviews. Forgetting also requests
        removal of its stored text. Historical observations describe an earlier
        point in time and do not establish a current rule.
      </p>
      {dialog ? (
        <MemoryChangeDialog
          key={`${dialog.action}:${dialog.entry?.id ?? "new"}`}
          dialog={dialog}
          selection={selection}
          api={api}
          onClose={() => setDialog(null)}
          onAccepted={accepted}
          initialRequest={scopedChange?.request ?? null}
          onRequest={(request) => {
            setDialog((current) =>
              current ? { ...current, requestId: request.commandId } : null,
            );
            onUnconfirmedChange(
              { request, entry: dialog.entry },
              request.commandId,
            );
            setCommandId(request.commandId);
          }}
          onRejected={(rejectedId) => {
            onUnconfirmedChange(null, rejectedId);
            setCommandId((current) =>
              current === rejectedId ? null : current,
            );
          }}
        />
      ) : null}
    </section>
  );
}
