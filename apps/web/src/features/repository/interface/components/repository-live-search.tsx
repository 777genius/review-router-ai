"use client";

import { useRouter } from "next/navigation";
import { Children, useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  Circle,
  CircleAlert,
  Globe2,
  ListFilter,
  LockKeyhole,
  Search,
  Wrench,
} from "lucide-react";
import { Badge } from "@reviewrouter/ui";
import {
  RepositorySetupRowDisclosureController,
  RepositorySetupStepPillBody,
  repositorySetupStepPillClassName,
  type SetupStep,
} from "./repository-setup-optimistic-status";
import {
  RepositorySelectionCheckbox,
  RepositorySelectionToolbar,
} from "./repository-action-selection";
import {
  RepositoryNameLink,
  RepositoryStarsBadge,
} from "./repository-row-display";
import { RepositoryVisibilityBadge } from "./repository-visibility-badge";
import {
  readRepositorySetupFilter,
  readRepositoryProviderFilter,
  repositoryMatchesSetupFilter,
  tokenizeRepositorySearch,
  type RepositorySetupFilter,
  type RepositoryProviderFilter,
  type RepositorySetupState,
} from "../../application/repository-setup-state";
import {
  SourceProviderLogo,
  sourceProviderName,
  type SourceProvider,
} from "../../../provider-catalog/ui";
import {
  buildRepositorySearchHelperText,
  selectVisibleRepositoryIds,
} from "../../application/repository-search-results";
import {
  buildRepositorySelectionUrl,
  isCurrentRepositoryScope,
  buildSearchUrl,
  searchUrlMatchesCurrentPage,
} from "../state/repository-search-url";

export type RepositorySearchIndexItem = {
  readonly id: string;
  readonly fullName: string;
  readonly sourceUrl: string | null;
  readonly searchText: string;
  readonly provider: SourceProvider;
  readonly visibility: string;
  readonly state: RepositorySetupState;
  readonly setupProgressStep: SetupStep;
  readonly providerStatus?: string;
  readonly stargazersCount: number;
  readonly archived: boolean;
};

const repositoryFilterOptions = [
  { value: "all", label: "All", icon: ListFilter },
  { value: "private", label: "Private", icon: LockKeyhole },
  { value: "public", label: "Public", icon: Globe2 },
  { value: "attention", label: "Needs attention", icon: CircleAlert },
  { value: "setting_up", label: "Setting up", icon: Wrench },
  { value: "unverified", label: "Awaiting verification", icon: CircleAlert },
  { value: "ready", label: "Ready", icon: CheckCircle2 },
  { value: "not_set_up", label: "Not set up", icon: Circle },
] as const satisfies readonly {
  readonly value: RepositorySetupFilter;
  readonly label: string;
  readonly icon: unknown;
}[];

export function RepositoryLiveSearch({
  workspaceKey,
  initialWorkspaceParam,
  selectedRepositoryFullName,
  selectedRepositoryId,
  initialQuery,
  initialFilter,
  initialProvider = "all",
  searchIndex,
  totalRepositoryCount,
  rowLimit,
  richRowIds,
  selectable = false,
  children,
}: {
  readonly workspaceKey: string;
  readonly initialWorkspaceParam: string | null;
  readonly selectedRepositoryFullName: string | null;
  readonly selectedRepositoryId: string | null;
  readonly initialQuery: string;
  readonly initialFilter: RepositorySetupFilter;
  readonly initialProvider?: RepositoryProviderFilter;
  readonly searchIndex: readonly RepositorySearchIndexItem[];
  readonly totalRepositoryCount: number;
  readonly rowLimit: number;
  readonly richRowIds: readonly string[];
  /** Rows carry a checkbox of the table-wide repository selection. */
  readonly selectable?: boolean;
  readonly children: React.ReactNode;
}): React.ReactElement {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [activeFilter, setActiveFilter] =
    useState<RepositorySetupFilter>(initialFilter);
  const [provider, setProvider] =
    useState<RepositoryProviderFilter>(initialProvider);
  const [pendingRepositoryId, setPendingRepositoryId] = useState<string | null>(
    null,
  );
  const [visibleLimit, setVisibleLimit] = useState(rowLimit);
  const normalizedQuery = query.trim();
  const matchingIds = useMemo(
    () =>
      filterLocalSearch(searchIndex, normalizedQuery, activeFilter, provider),
    [searchIndex, normalizedQuery, activeFilter, provider],
  );
  const visibleIds = selectVisibleRepositoryIds(
    matchingIds,
    visibleLimit,
    selectedRepositoryId,
  );
  const richRows = Children.toArray(children);
  const richRowById = new Map(
    richRowIds.map((id, index) => [id, richRows[index]] as const),
  );
  const visibleIdSet = new Set(visibleIds);
  const orderedIds = [
    ...visibleIds,
    ...richRowIds.filter((id) => !visibleIdSet.has(id)),
  ];
  const summaryById = new Map(searchIndex.map((item) => [item.id, item]));
  const matchingCount = matchingIds.length;
  const hasActiveQuery = normalizedQuery.length > 0;
  const hasActiveFilter =
    hasActiveQuery || activeFilter !== "all" || provider !== "all";
  const renderedCountLabel = visibleIds.length;
  const helperText = useRepositorySearchHelperText({
    hasActiveQuery: hasActiveQuery || provider !== "all",
    activeFilter,
    matchingCount,
    renderedCountLabel,
    renderedRepositoryCount: visibleIds.length,
    rowLimit,
    totalRepositoryCount,
  });

  useEffect(() => {
    if (!isCurrentRepositoryScope(workspaceKey, initialWorkspaceParam)) return;
    const nextUrl = buildSearchUrl({
      workspaceKey,
      query: normalizedQuery,
      filter: activeFilter,
      provider,
    });

    if (!searchUrlMatchesCurrentPage(nextUrl)) {
      // Next copies its current history state when the patched API receives null.
      window.history.replaceState(null, "", nextUrl);
    }
  }, [
    activeFilter,
    initialWorkspaceParam,
    normalizedQuery,
    provider,
    workspaceKey,
  ]);

  useEffect(() => {
    const restoreSearchFromUrl = () => {
      if (!isCurrentRepositoryScope(workspaceKey, initialWorkspaceParam))
        return;
      const params = new URLSearchParams(window.location.search);
      const restoredQuery = params.get("q") ?? "";
      const restoredFilter = readRepositorySetupFilter((name) =>
        params.get(name),
      );
      setQuery(restoredQuery);
      setActiveFilter(restoredFilter);
      setProvider(readRepositoryProviderFilter(params.get("provider")));
      setPendingRepositoryId(null);
    };

    window.addEventListener("popstate", restoreSearchFromUrl);
    return () => window.removeEventListener("popstate", restoreSearchFromUrl);
  }, [initialWorkspaceParam, workspaceKey]);

  useEffect(() => {
    setPendingRepositoryId(null);
  }, [selectedRepositoryFullName, workspaceKey]);

  useEffect(() => {
    setVisibleLimit(rowLimit);
  }, [activeFilter, normalizedQuery, provider, rowLimit]);

  const searchControls = (
    <section
      className="border-b border-cyan-200/10 bg-transparent px-4 py-4 sm:px-5 sm:py-5 xl:px-7 xl:py-6"
      data-repository-live-search
    >
      <p className="mb-3 font-mono text-[0.62rem] font-semibold uppercase tracking-[0.22em] text-slate-500">
        Find repository
      </p>

      <div className="grid gap-3 xl:grid-cols-[minmax(20rem,1fr)_auto] xl:items-start">
        <div className="grid min-w-0 gap-2">
          <label className="relative block min-w-0">
            <span className="sr-only">Find repository</span>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
              strokeWidth={2}
            />
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPendingRepositoryId(null);
              }}
              placeholder="repo, branch, setup status..."
              className="h-11 w-full rounded-xl border border-cyan-300/45 bg-slate-950/70 pl-10 pr-3 text-sm font-medium text-cyan-50 shadow-[0_0_44px_-34px_rgba(103,232,249,0.95),inset_0_1px_0_rgba(255,255,255,0.04)] outline-none transition placeholder:text-slate-600 hover:border-cyan-300/70 focus:border-cyan-200 focus:ring-2 focus:ring-cyan-300/20 2xl:pr-14"
              autoComplete="off"
              spellCheck={false}
            />
            <span
              aria-hidden="true"
              className="absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md border border-cyan-200/12 bg-cyan-200/[0.035] px-1.5 py-0.5 font-mono text-[0.65rem] font-semibold text-slate-500 2xl:inline-flex"
            >
              ⌘ K
            </span>
          </label>

          {helperText || hasActiveFilter ? (
            <div className="flex flex-wrap items-center gap-3 px-1">
              {helperText ? (
                <p
                  className={[
                    "text-xs font-medium leading-5",
                    "text-slate-500",
                  ].join(" ")}
                  aria-live="polite"
                  aria-atomic="true"
                >
                  <span>{helperText}</span>
                </p>
              ) : null}
              {hasActiveFilter ? (
                <>
                  {helperText ? (
                    <span
                      aria-hidden="true"
                      className="hidden h-3.5 w-px bg-slate-700/75 sm:block"
                    />
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setActiveFilter("all");
                      setProvider("all");
                      setPendingRepositoryId(null);
                    }}
                    className="inline-flex text-xs font-semibold text-cyan-200 transition hover:text-cyan-50"
                  >
                    Clear
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="grid gap-2">
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <span>Source</span>
            <select
              aria-label="Repository source"
              value={provider}
              onChange={(event) => {
                setProvider(readRepositoryProviderFilter(event.target.value));
                setPendingRepositoryId(null);
              }}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            >
              <option value="all">All sources</option>
              <option value="github">GitHub</option>
              <option value="gitlab">GitLab</option>
            </select>
          </label>
          <div
            className="grid items-stretch gap-1 rounded-xl border border-slate-700/70 bg-slate-950/55 p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)] grid-cols-2 sm:grid-cols-4 2xl:h-11 2xl:grid-cols-8"
            role="group"
            aria-label="Repository filters"
          >
            {repositoryFilterOptions.map((option) => {
              const selected = activeFilter === option.value;
              const Icon = option.icon;

              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setActiveFilter(option.value);
                    setPendingRepositoryId(null);
                  }}
                  className={[
                    "relative flex min-h-9 min-w-0 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition duration-200 ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-cyan-200 2xl:min-h-0 2xl:h-full",
                    selected
                      ? "bg-cyan-300/[0.08] text-cyan-100 ring-1 ring-inset ring-cyan-300/70 shadow-[0_0_45px_-32px_rgba(103,232,249,0.95)]"
                      : "text-slate-500 hover:bg-cyan-300/[0.035] hover:text-slate-300",
                  ].join(" ")}
                >
                  <Icon
                    aria-hidden="true"
                    className={[
                      "h-4 w-4 shrink-0",
                      selected ? "text-cyan-200" : "text-slate-500",
                    ].join(" ")}
                    strokeWidth={2.1}
                  />
                  <span className="whitespace-nowrap">{option.label}</span>
                  {selected ? (
                    <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-cyan-200 text-slate-950">
                      <Check
                        aria-hidden="true"
                        className="h-2.5 w-2.5"
                        strokeWidth={3}
                      />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {selectable ? (
        <RepositorySelectionToolbar matchingIds={matchingIds} />
      ) : null}

      {hasActiveFilter && matchingCount === 0 ? (
        <div className="mt-3 rounded-xl border border-amber-300/20 bg-amber-300/[0.055] p-3">
          <p className="font-mono text-xs font-semibold uppercase tracking-[0.16em] text-amber-100">
            No matches
          </p>
          <p className="mt-2 text-sm leading-6 text-slate-300">
            No synced repository matches
            {normalizedQuery ? ` "${normalizedQuery}"` : " these filters"}. Try
            repo name, branch, visibility, setup status, or refresh repositories
            from the Setup section if the repo was recently added.
          </p>
        </div>
      ) : null}
    </section>
  );

  return (
    <>
      {searchControls}
      <div data-repository-results className="grid text-slate-200">
        <RepositorySetupRowDisclosureController />
        {orderedIds.map((id, rowIndex) => {
          const visible = visibleIdSet.has(id);
          const richRow = richRowById.get(id);
          const item = summaryById.get(id);
          const stripeClass = repositoryRowStripeClass({
            rowIndex,
            selected: id === selectedRepositoryId,
            setupComplete: item?.setupProgressStep === "ready",
          });
          return (
            <div
              key={id}
              hidden={!visible}
              data-repository-result-slot
              className={
                visible
                  ? [
                      selectable
                        ? "grid grid-cols-[2.75rem_minmax(0,1fr)] items-start"
                        : "grid items-start",
                      "border-t border-cyan-200/10 transition-colors",
                      stripeClass,
                    ].join(" ")
                  : "hidden"
              }
            >
              {selectable ? (
                <RepositorySelectionCheckbox repositoryId={id} />
              ) : null}
              <div className="min-w-0">
                {richRow ??
                  (item ? (
                    <RepositorySummaryRow
                      item={item}
                      pending={pendingRepositoryId === id}
                      onOpen={() => {
                        setPendingRepositoryId(id);
                        router.replace(
                          buildRepositorySelectionUrl(
                            workspaceKey,
                            item.fullName,
                            item.id,
                          ),
                          { scroll: false },
                        );
                      }}
                    />
                  ) : null)}
              </div>
            </div>
          );
        })}
        {matchingIds.length > visibleIds.length ? (
          <div className="border-t border-cyan-200/10 px-4 py-4 sm:px-5 lg:px-6">
            <button
              type="button"
              data-repository-load-more
              onClick={() => setVisibleLimit((limit) => limit + rowLimit)}
              className="w-full rounded-xl border border-cyan-300/35 px-4 py-2.5 text-sm font-semibold text-cyan-100 transition hover:bg-cyan-300/[0.08]"
            >
              Show {Math.min(rowLimit, matchingIds.length - visibleIds.length)}{" "}
              more
            </button>
          </div>
        ) : null}
      </div>
    </>
  );
}

function useRepositorySearchHelperText({
  hasActiveQuery,
  activeFilter,
  matchingCount,
  renderedCountLabel,
  renderedRepositoryCount,
  rowLimit,
  totalRepositoryCount,
}: {
  readonly hasActiveQuery: boolean;
  readonly activeFilter: RepositorySetupFilter;
  readonly matchingCount: number;
  readonly renderedCountLabel: number;
  readonly renderedRepositoryCount: number;
  readonly rowLimit: number;
  readonly totalRepositoryCount: number;
}): string {
  return useMemo(() => {
    return buildRepositorySearchHelperText({
      hasActiveQuery,
      activeFilter,
      matchingCount,
      renderedCountLabel,
      renderedRepositoryCount,
      rowLimit,
      totalRepositoryCount,
    });
  }, [
    activeFilter,
    hasActiveQuery,
    matchingCount,
    renderedCountLabel,
    renderedRepositoryCount,
    rowLimit,
    totalRepositoryCount,
  ]);
}

function filterLocalSearch(
  searchIndex: readonly RepositorySearchIndexItem[],
  query: string,
  filter: RepositorySetupFilter,
  provider: RepositoryProviderFilter,
): string[] {
  const tokens = tokenizeRepositorySearch(query);
  return searchIndex
    .filter(
      (item) =>
        (provider === "all" || item.provider === provider) &&
        repositoryMatchesSetupFilter(item, filter) &&
        tokens.every((token) => item.searchText.includes(token)),
    )
    .map((item) => item.id);
}

function repositoryRowStripeClass({
  rowIndex,
  selected,
  setupComplete,
}: {
  readonly rowIndex: number;
  readonly selected: boolean;
  readonly setupComplete: boolean;
}): string {
  if (selected) {
    return setupComplete ? "bg-emerald-400/[0.075]" : "bg-cyan-300/[0.045]";
  }
  if (setupComplete) {
    return rowIndex % 2 === 0
      ? "bg-emerald-400/[0.04] hover:bg-emerald-400/[0.07]"
      : "bg-emerald-300/[0.07] hover:bg-emerald-300/[0.095]";
  }
  return rowIndex % 2 === 0
    ? "bg-slate-950/[0.2] hover:bg-cyan-300/[0.035]"
    : "bg-cyan-300/[0.035] hover:bg-cyan-300/[0.06]";
}

function RepositorySummaryRow({
  item,
  pending,
  onOpen,
}: {
  readonly item: RepositorySearchIndexItem;
  readonly pending: boolean;
  readonly onOpen: () => void;
}): React.ReactElement {
  return (
    <div
      data-repository-row-id={item.id}
      data-repository-summary-row
      className="grid gap-3 px-4 py-3 lg:px-6 lg:py-3.5"
    >
      <div className="repository-setup-row-header grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span
            title={`${sourceProviderName(item.provider)} repository`}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-cyan-200/15 bg-cyan-300/[0.07]"
          >
            <SourceProviderLogo
              provider={item.provider}
              className="h-3.5 w-3.5"
            />
          </span>
          <RepositoryNameLink
            fullName={item.fullName}
            repositoryUrl={item.sourceUrl}
            className="min-w-0 break-words text-sm font-semibold leading-snug text-cyan-50 sm:text-[0.95rem]"
          />
          <Badge tone="neutral">{sourceProviderName(item.provider)}</Badge>
          {item.provider === "github" ? (
            <RepositoryStarsBadge stargazersCount={item.stargazersCount} />
          ) : null}
        </div>
        <div className="repository-setup-toggle-row flex flex-wrap items-center gap-2 sm:justify-end">
          <RepositoryVisibilityBadge visibility={item.visibility} />
          {item.archived ? <Badge tone="warning">Archived</Badge> : null}
          <button
            type="button"
            onClick={onOpen}
            disabled={pending}
            title={`Open setup/settings for ${item.fullName}`}
            aria-label={`Open setup/settings for ${item.fullName}`}
            className={[
              repositorySetupStepPillClassName(
                item.provider === "github" &&
                  item.setupProgressStep === "ready",
              ),
              "disabled:cursor-wait disabled:opacity-70",
            ].join(" ")}
          >
            {pending ? (
              "Opening..."
            ) : item.provider === "gitlab" ? (
              (item.providerStatus ?? "View GitLab setup")
            ) : (
              <RepositorySetupStepPillBody step={item.setupProgressStep} />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
