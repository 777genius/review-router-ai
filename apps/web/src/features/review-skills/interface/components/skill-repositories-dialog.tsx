"use client";

import { useRef, useState } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { Button, Checkbox } from "@reviewrouter/ui";
import type {
  ReviewSkillSummary,
  ReviewSkillRepositoryTarget,
  RepositorySkillsReadiness,
  ReviewSkillsInput,
} from "../../application/contracts";
import {
  requestReviewSkills,
  ReviewSkillsClientError,
} from "../../adapters/outbound-http/client-adapter";
import { reviewSkillsKeys } from "../../application/query-keys";
import {
  SkillsReadiness,
  skillsReadinessLabel,
} from "./review-skills-readiness";
import {
  SkillsDialog,
  SkillsError,
  SkillSearch,
  skillFieldClass,
} from "./review-skills-ui";

export type RepositorySkill = Pick<ReviewSkillSummary, "skillId" | "name"> & {
  readonly available?: boolean;
};

type RepositoryTarget = ReviewSkillRepositoryTarget & {
  readonly readiness: RepositorySkillsReadiness;
};

export function SkillRepositoriesDialog({
  workspaceId,
  viewerId,
  skill,
  onClose,
}: {
  readonly workspaceId: string;
  readonly viewerId: string;
  readonly skill: RepositorySkill;
  readonly onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<
    ReadonlyMap<string, RepositoryTarget>
  >(() => new Map());
  const [mode, setMode] = useState<"add" | "remove">(
    skill.available === false ? "remove" : "add",
  );
  const [include, setInclude] = useState("**");
  const [exclude, setExclude] = useState("");
  const [success, setSuccess] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const client = useQueryClient();
  const selectedInactive = [...selected.values()].some((repo) => !repo.active);
  const removalOnly = skill.available === false || selectedInactive;
  const effectiveMode = removalOnly ? "remove" : mode;
  const overLimit = selected.size > 1000;
  const targets = useInfiniteQuery({
    queryKey: [
      ...reviewSkillsKeys.workspace(viewerId, workspaceId),
      "targets",
      skill.skillId,
      search,
    ],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      requestReviewSkills("listSkillRepositoryTargets", {
        workspaceId,
        skillId: skill.skillId,
        search,
        cursor: pageParam,
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    staleTime: 10_000,
    retry: false,
  });
  const apply = useMutation({
    mutationFn: (command: ReviewSkillsInput<"applyAssignments">) =>
      requestReviewSkills("applyAssignments", command),
    onSuccess: async (result) => {
      setSuccess(
        `${result.added} added, ${result.removed} removed, ${result.unchanged} already in the requested state.`,
      );
      setSelected(new Map());
      await client.invalidateQueries({
        queryKey: reviewSkillsKeys.workspace(viewerId, workspaceId),
      });
    },
  });
  const completionUnknown =
    apply.error instanceof ReviewSkillsClientError &&
    apply.error.code === "unknown";
  const locked = apply.isPending || completionUnknown;
  const submit = () => {
    setSuccess("");
    if (completionUnknown && apply.variables) {
      apply.mutate(apply.variables);
      return;
    }
    apply.mutate({
      workspaceId,
      repositoryIds: [...selected.keys()],
      skillIds: [skill.skillId],
      mode: effectiveMode,
      ...(effectiveMode === "add"
        ? {
            scope: {
              includePaths: include
                .split("\n")
                .map((value) => value.trim())
                .filter(Boolean),
              excludePaths: exclude
                .split("\n")
                .map((value) => value.trim())
                .filter(Boolean),
            },
          }
        : {}),
    });
  };
  return (
    <SkillsDialog
      open
      onClose={onClose}
      initialFocus={searchInput}
      pending={apply.isPending}
      title={
        effectiveMode === "remove"
          ? "Remove skill assignments"
          : "Assign skill to repositories"
      }
      description={
        skill.available === false
          ? `Choose assigned repositories to remove unavailable skill ${skill.skillId}. The original remains unchanged.`
          : `Choose repositories for “${skill.name}”. Adding preserves existing assignments and their file scopes. No existing assignments are preselected.`
      }
      feedback={
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p aria-live="polite" className="text-xs text-slate-400">
              {selected.size} repositories checked. Search keeps checked
              repositories.
            </p>
            {selected.size > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={locked}
                onClick={() => setSelected(new Map())}
              >
                Clear checked repositories
              </Button>
            ) : null}
          </div>
          {overLimit ? (
            <p role="alert" className="text-sm text-amber-100">
              All {selected.size} checked repositories are preserved. You can
              update up to 1000 repositories at once. Uncheck repositories
              before applying; no changes have been submitted.
            </p>
          ) : null}
          <SkillsError error={apply.error} />
          {apply.isError ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={targets.isFetching}
              onClick={() => {
                void targets.refetch();
              }}
            >
              Refresh repository assignments
            </Button>
          ) : null}
          {success ? (
            <p role="status" className="text-sm text-emerald-200">
              {success}
            </p>
          ) : null}
        </>
      }
      footer={
        <Button
          type="button"
          disabled={
            apply.isPending ||
            (!completionUnknown &&
              (selected.size === 0 || overLimit || targets.isError))
          }
          onClick={submit}
        >
          {apply.isPending
            ? "Applying…"
            : completionUnknown
              ? "Retry exact operation"
              : effectiveMode === "add"
                ? `Assign to ${selected.size} ${selected.size === 1 ? "repository" : "repositories"}`
                : `Remove from ${selected.size} ${selected.size === 1 ? "repository" : "repositories"}`}
        </Button>
      }
    >
      <div
        role="group"
        aria-label="Skill assignment operation"
        className="flex flex-wrap gap-2"
      >
        {(["add", "remove"] as const).map((value) => (
          <Button
            key={value}
            type="button"
            variant={effectiveMode === value ? "solid" : "outline"}
            disabled={locked || (removalOnly && value === "add")}
            aria-pressed={effectiveMode === value}
            onClick={() => {
              setMode(value);
              setSuccess("");
              apply.reset();
            }}
          >
            {value === "add" ? "Add" : "Remove"}
          </Button>
        ))}
      </div>
      <SkillSearch
        value={search}
        onChange={setSearch}
        disabled={locked}
        inputRef={searchInput}
        label="Search repositories"
        placeholder="Owner or repository name"
      />
      {selected.size > 0 ? (
        <SkillsReadiness
          values={[...selected.values()].map((repo) => repo.readiness)}
          workspaceId={workspaceId}
        />
      ) : (
        <p className="text-xs text-slate-400">
          Choose repositories to see configured runtime support.
        </p>
      )}
      <SkillsError error={targets.error} />
      {selectedInactive ? (
        <p role="status" className="text-sm text-amber-100">
          This selection includes inactive repositories. Only removing skill
          assignments is available.
        </p>
      ) : null}
      {targets.isPending ? <p role="status">Loading repositories…</p> : null}
      {!targets.isPending &&
      !targets.isError &&
      targets.data?.pages.every((page) => page.items.length === 0) ? (
        <p className="text-sm text-slate-400">
          {skill.available === false
            ? "No matching assigned repositories are available. Clear the search to check the remaining assignments, or close and remove the workspace link once all assignments are cleared."
            : "No matching repositories are available. Change the search or check your repository access."}
        </p>
      ) : null}
      <div className="divide-y divide-cyan-200/10">
        {targets.data?.pages
          .flatMap((page) => page.items)
          .map((repo) => (
            <label
              key={repo.repositoryId}
              className="flex cursor-pointer items-start gap-3 py-3 text-sm"
            >
              <Checkbox
                checked={selected.has(repo.repositoryId)}
                disabled={locked}
                aria-label={`Select ${repo.name}`}
                aria-description={
                  repo.active
                    ? undefined
                    : "Inactive repository. Assignments can only be removed."
                }
                onChange={() =>
                  setSelected((prior) => {
                    const next = new Map(prior);
                    if (next.has(repo.repositoryId))
                      next.delete(repo.repositoryId);
                    else next.set(repo.repositoryId, repo);
                    return next;
                  })
                }
              />
              <span className="min-w-0 flex-1">
                <span className="block break-words">{repo.name}</span>
                {repo.readiness.status !== "ready" ? (
                  <span className="mt-1 block text-xs leading-5 text-slate-400">
                    {skillsReadinessLabel(repo.readiness)}
                  </span>
                ) : null}
              </span>
              <span className="text-xs text-slate-400">
                {repo.active
                  ? repo.assigned
                    ? "Assigned"
                    : "Not assigned"
                  : "Inactive · remove assignments only"}
              </span>
            </label>
          ))}
      </div>
      {targets.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          disabled={targets.isFetchingNextPage || locked}
          onClick={() => {
            void targets.fetchNextPage();
          }}
        >
          Load more repositories
        </Button>
      ) : null}
      {effectiveMode === "add" ? (
        <details className="border-t border-cyan-200/15 pt-3">
          <summary className="cursor-pointer text-sm text-slate-300">
            File scope for new assignments
          </summary>
          <p className="my-3 text-xs text-slate-400">
            Existing scopes are preserved. One repository-relative POSIX glob
            per line.
          </p>
          <label className="block text-sm">
            Include paths
            <textarea
              className={`${skillFieldClass} my-2 font-mono`}
              disabled={locked}
              value={include}
              onChange={(event) => setInclude(event.target.value)}
              rows={2}
            />
          </label>
          <label className="block text-sm">
            Exclude paths
            <textarea
              className={`${skillFieldClass} my-2 font-mono`}
              disabled={locked}
              value={exclude}
              onChange={(event) => setExclude(event.target.value)}
              rows={2}
            />
          </label>
        </details>
      ) : null}
    </SkillsDialog>
  );
}
