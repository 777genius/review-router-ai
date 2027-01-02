"use client";

import { scmProviderCapability } from "@reviewrouter/shared/scm";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { ScmRepositoryCatalogPage } from "@reviewrouter/shared";
import { Badge, Button, LinkButton } from "@reviewrouter/ui";

const errors: Record<string, string> = {
  "sign-in": "Sign in again to browse your GitLab projects.",
  "reconnect-required": "Reconnect your GitLab account and try again.",
  expired: "Your connection changed. Reload the page and try again.",
  busy: "GitLab access is being renewed. Try again.",
  conflict: "The GitLab account has an ownership conflict.",
  "invalid-query": "Narrow your repository search and try again.",
};

export function GitLabRepositoryCatalogue({
  setupAllowed = false,
  instance,
}: {
  readonly setupAllowed?: boolean;
  /** A self-managed instance; GitLab.com when absent. */
  readonly instance?: { readonly id: string; readonly baseUrl: string };
}): React.ReactElement {
  const apiBase = instance
    ? `/api/connections/gitlab/instances/${instance.id}`
    : "/api/connections/gitlab";
  const sourceBaseUrl = instance?.baseUrl ?? "https://gitlab.com";
  const [search, setSearch] = useState("");
  const [result, setResult] = useState<{
    query: string;
    page: ScmRepositoryCatalogPage;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const lastRequest = useRef({ page: 1, query: "" });

  const load = useCallback(
    async (page: number, query: string): Promise<void> => {
      lastRequest.current = { page, query };
      activeRequest.current?.abort();
      const controller = new AbortController();
      activeRequest.current = controller;
      setPending(true);
      setError(null);
      // Do not retain a private project list after an expired/revoked grant.
      setResult(null);
      try {
        const params = new URLSearchParams({
          page: String(page),
          perPage: "50",
        });
        if (query) params.set("search", query);
        const response = await fetch(`${apiBase}/projects?${params}`, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        if (activeRequest.current !== controller || controller.signal.aborted)
          return;
        if (!response.ok) {
          const payload: unknown = await response.json();
          if (activeRequest.current !== controller || controller.signal.aborted)
            return;
          const code =
            payload &&
            typeof payload === "object" &&
            "error" in payload &&
            payload.error &&
            typeof payload.error === "object" &&
            "code" in payload.error &&
            typeof payload.error.code === "string"
              ? payload.error.code
              : "";
          setError(
            (Object.hasOwn(errors, code) ? errors[code] : undefined) ??
              "Could not load GitLab projects.",
          );
          return;
        }
        const data = (await response.json()) as ScmRepositoryCatalogPage;
        if (activeRequest.current !== controller || controller.signal.aborted)
          return;
        if (
          !data ||
          data.page !== page ||
          data.perPage !== 50 ||
          !Array.isArray(data.repositories) ||
          data.repositories.length > 50 ||
          (data.nextPage !== null && data.nextPage !== page + 1) ||
          data.repositories.some(
            (repository) =>
              !repository ||
              !scmProviderCapability(
                repository.provider,
                "managedReviewSetup",
              ) ||
              repository.sourceBaseUrl !== sourceBaseUrl ||
              typeof repository.externalRepositoryId !== "string" ||
              typeof repository.fullName !== "string" ||
              !["public", "internal", "private"].includes(
                repository.visibility,
              ),
          )
        ) {
          throw new Error("gitlab_catalogue_response_invalid");
        }
        setResult({ query, page: data });
      } catch {
        if (activeRequest.current === controller && !controller.signal.aborted)
          setError("Could not load GitLab projects. Try again.");
      } finally {
        if (activeRequest.current === controller) {
          activeRequest.current = null;
          if (!controller.signal.aborted) setPending(false);
        }
      }
    },
    [apiBase, sourceBaseUrl],
  );

  useEffect(() => {
    void load(1, "");
    return () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [load]);

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void load(1, search.trim());
  }

  return (
    <section
      aria-label="GitLab repository catalogue"
      className="space-y-3 border-t border-cyan-200/10 pt-4"
    >
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 text-sm text-slate-300">
          Search GitLab repositories
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            maxLength={255}
            disabled={pending}
            className="min-h-10 rounded-xl border border-cyan-200/15 bg-slate-950/70 px-3 text-cyan-50"
          />
        </label>
        <Button type="submit" disabled={pending}>
          Browse repositories
        </Button>
      </form>
      {pending ? <p role="status">Loading GitLab repositories…</p> : null}
      {error ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-amber-100">
            {error}
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              void load(lastRequest.current.page, lastRequest.current.query)
            }
          >
            Retry loading repositories
          </Button>
        </div>
      ) : null}
      {result ? (
        <>
          <p role="status" className="text-sm text-slate-300">
            {result.page.repositories.length} repositories on page{" "}
            {result.page.page}. Discovery only — no repositories are installed
            by this action.
          </p>
          {result.page.repositories.length === 0 ? (
            <p className="text-sm text-slate-300">No matching repositories.</p>
          ) : (
            <ul className="divide-y divide-cyan-200/10">
              {result.page.repositories.map((repository) => (
                <li
                  key={repository.externalRepositoryId}
                  className="flex flex-wrap items-center gap-2 py-2"
                >
                  <span className="min-w-0 flex-1 text-sm text-cyan-50 [overflow-wrap:anywhere]">
                    {repository.fullName}
                  </span>
                  <Badge tone="neutral">{repository.visibility}</Badge>
                  {repository.defaultBranch === null ? (
                    <Badge tone="warning">Empty repository</Badge>
                  ) : null}
                  {setupAllowed && repository.defaultBranch !== null ? (
                    <LinkButton
                      href={`/setup/gitlab?projectId=${encodeURIComponent(repository.externalRepositoryId)}${instance ? `&instanceId=${instance.id}` : ""}`}
                    >
                      Set up reviews
                    </LinkButton>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => void load(result.page.page, result.query)}
            >
              Refresh repositories
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={result.page.page <= 1}
              onClick={() => void load(result.page.page - 1, result.query)}
            >
              Previous page
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={result.page.nextPage === null}
              onClick={() => {
                if (result.page.nextPage !== null)
                  void load(result.page.nextPage, result.query);
              }}
            >
              Next page
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );
}
