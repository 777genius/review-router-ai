"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Checkbox, LinkButton } from "@reviewrouter/ui";

import type {
  GitLabProject,
  DiscoveryResult,
  InstallResult,
  CodexCommandResult,
} from "./gitlab-connect-types";
import { GitLabInstallResult } from "./gitlab-install-result";
import { GitLabConsentStartForm } from "../../connections/gitlab/consent-controls";
import type { GitLabConnectionView } from "../../../src/server/gitlab-connection-view";

type Phase = "discover" | "select" | "installing" | "result";

export function GitLabConnectWizard({
  initialSourceUrl = "",
  workspaceId,
  connection,
}: {
  readonly initialSourceUrl?: string;
  readonly workspaceId: string;
  readonly connection: GitLabConnectionView;
}): React.ReactElement {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(true);
  }, []);
  const restored =
    connection.resume?.workspaceId === workspaceId ? connection.resume : null;
  const [sourceUrl, setSourceUrl] = useState(
    restored?.sourceUrl ?? initialSourceUrl,
  );
  const [setupConsumed, setSetupConsumed] = useState(false);
  const [reviewToken, setReviewToken] = useState("");
  const [phase, setPhase] = useState<Phase>("discover");
  const [discovery, setDiscovery] = useState<DiscoveryResult | null>(null);
  const [selectedProjectIds, setSelectedProjectIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [installResult, setInstallResult] = useState<InstallResult | null>(
    null,
  );
  const [codexCommand, setCodexCommand] = useState<CodexCommandResult | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const selectedCount = selectedProjectIds.size;
  const setupReady =
    !setupConsumed &&
    connection.setup?.state === "connected" &&
    restored !== null &&
    restored.sourceUrl === sourceUrl &&
    JSON.stringify([...selectedProjectIds].sort()) ===
      JSON.stringify(restored.projectIds);
  const canDiscover =
    connection.configured &&
    !connection.unavailable &&
    connection.inventory?.state === "connected" &&
    connection.confirmation === null;
  const selectedProjects = useMemo(
    () =>
      discovery?.projects.filter((project) =>
        selectedProjectIds.has(project.projectId),
      ) ?? [],
    [discovery, selectedProjectIds],
  );

  async function discover(): Promise<void> {
    setError(null);
    setPhase("discover");
    try {
      const result = await postJson<DiscoveryResult>(
        "/api/dashboard/gitlab/discover",
        { workspaceId, sourceUrl },
      );
      setDiscovery(result);
      setSelectedProjectIds(
        new Set(
          restored?.projectIds.length
            ? result.projects
                .filter((project) =>
                  restored.projectIds.includes(project.projectId),
                )
                .map((project) => project.projectId)
            : result.projects.map((project) => project.projectId),
        ),
      );
      setPhase("select");
    } catch (caught) {
      setError(errorText(caught));
    }
  }

  async function install(): Promise<void> {
    setError(null);
    setPhase("installing");
    try {
      const result = await postJson<InstallResult>(
        "/api/dashboard/gitlab/install",
        {
          workspaceId,
          sourceUrl,
          reviewToken,
          selectedProjectIds: [...selectedProjectIds],
        },
      );
      setSetupConsumed(true);
      setReviewToken("");
      setInstallResult(result);
      setCodexCommand(null);
      setPhase("result");
      void loadCodexCommand(result.installationId);
    } catch (caught) {
      setSetupConsumed(true);
      setReviewToken("");
      setPhase(shouldReturnToAuthorization(caught) ? "discover" : "select");
      setError(errorText(caught));
    }
  }

  async function loadCodexCommand(installationId: string): Promise<void> {
    try {
      setCodexCommand(
        await postJson<CodexCommandResult>(
          "/api/dashboard/gitlab/codex-command",
          { workspaceId, installationId },
        ),
      );
    } catch {
      setCodexCommand(null);
    }
  }

  return (
    <section className="rounded-[1.5rem] border border-cyan-200/10 bg-slate-950/62 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <StepBadge active={phase === "discover"} done={phase !== "discover"}>
          1. Discover
        </StepBadge>
        <StepBadge
          active={phase === "select"}
          done={phase === "installing" || phase === "result"}
        >
          2. Select
        </StepBadge>
        <StepBadge active={phase === "installing"} done={phase === "result"}>
          3. Install
        </StepBadge>
      </div>

      {phase === "discover" ? (
        <div className="mt-6 grid gap-5">
          <FieldLabel htmlFor="gitlab-source-url">
            Paste your GitLab group or project URL
          </FieldLabel>
          <input
            id="gitlab-source-url"
            disabled={!ready}
            value={sourceUrl}
            onChange={(event) => setSourceUrl(event.target.value)}
            placeholder={
              connection.providerInstance
                ? connection.providerInstance + "/group/project"
                : "Your configured GitLab project URL"
            }
            className="min-h-12 rounded-xl border border-cyan-200/15 bg-slate-950/70 px-4 text-cyan-50 outline-none transition placeholder:text-slate-600 focus:border-cyan-200/45 focus:ring-2 focus:ring-cyan-300/20"
          />

          {!canDiscover &&
          connection.configured &&
          !connection.unavailable &&
          connection.confirmation === null ? (
            <GitLabConsentStartForm
              purpose="inventory"
              revision={connection.inventory?.revision ?? null}
              resume={{
                workspaceId,
                sourceUrl: sourceUrl || null,
                projectIds: [],
              }}
              disabled={
                !sourceUrl.trim() ||
                !ready ||
                connection.inventory?.state === "busy"
              }
            />
          ) : null}

          {error ? <ErrorNotice message={error} /> : null}

          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              onClick={() => void discover()}
              disabled={!ready || !sourceUrl.trim() || !canDiscover}
              className="rounded-xl"
            >
              Find projects
            </Button>
            <LinkButton href="/dashboard" variant="outline">
              Back to dashboard
            </LinkButton>
          </div>
        </div>
      ) : null}

      {phase === "select" && discovery ? (
        <div className="mt-6 grid gap-5">
          <div>
            <Badge tone="success">
              {discovery.source.resolvedKind === "group"
                ? "Group discovered"
                : "Project discovered"}
            </Badge>
            <h2 className="mt-3 text-2xl font-semibold text-cyan-50">
              Select repositories
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-300">
              Found {discovery.projects.length} project
              {discovery.projects.length === 1 ? "" : "s"} under{" "}
              <code>{discovery.source.inputPath}</code>.
            </p>
          </div>

          <div className="grid max-h-[28rem] gap-2 overflow-y-auto rounded-2xl border border-cyan-200/10 bg-slate-950/50 p-2">
            {discovery.projects.map((project) => (
              <label
                key={project.projectId}
                className="grid cursor-pointer gap-3 rounded-xl border border-cyan-200/10 bg-cyan-300/[0.035] p-3 transition hover:border-cyan-200/25 hover:bg-cyan-300/[0.065] sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center"
              >
                <Checkbox
                  checked={selectedProjectIds.has(project.projectId)}
                  onChange={() => toggleProject(project.projectId)}
                  className="mt-1 h-4 w-4 sm:mt-0"
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-cyan-50">
                    {project.fullName}
                  </span>
                  <span className="mt-1 block text-xs text-slate-500">
                    Default branch {project.defaultBranch ?? "not set"}
                  </span>
                </span>
                {project.archived ? (
                  <Badge tone="warning">Archived</Badge>
                ) : (
                  <Badge tone="neutral">Project #{project.projectId}</Badge>
                )}
              </label>
            ))}
          </div>

          {!setupReady && !setupConsumed ? (
            <GitLabConsentStartForm
              purpose="setup"
              revision={connection.setup?.revision ?? null}
              resume={{
                workspaceId,
                sourceUrl,
                projectIds: [...selectedProjectIds].sort(),
              }}
              disabled={
                selectedCount === 0 || connection.setup?.state === "busy"
              }
            />
          ) : null}
          {setupConsumed ? (
            <p role="status" className="text-sm leading-6 text-slate-300">
              This installation approval has been consumed.{" "}
              <a
                className="underline"
                href={
                  "/setup/gitlab?workspaceId=" +
                  encodeURIComponent(workspaceId) +
                  (connection.consent
                    ? "&consent=" + encodeURIComponent(connection.consent)
                    : "")
                }
              >
                Reload setup
              </a>{" "}
              to review the current state and authorize another attempt.
            </p>
          ) : null}

          <FieldLabel htmlFor="gitlab-review-token">
            Project or group review token
          </FieldLabel>
          <input
            id="gitlab-review-token"
            value={reviewToken}
            onChange={(event) => setReviewToken(event.target.value)}
            type="password"
            autoComplete="off"
            maxLength={16_384}
            placeholder="glpat-..."
            aria-describedby="gitlab-review-token-help"
            className="min-h-12 rounded-xl border border-cyan-200/15 bg-slate-950/70 px-4 text-cyan-50 outline-none transition placeholder:text-slate-600 focus:border-cyan-200/45 focus:ring-2 focus:ring-cyan-300/20"
          />
          <p
            id="gitlab-review-token-help"
            className="-mt-2 text-xs leading-5 text-slate-500"
          >
            Use a separate token with access only to these projects. It is saved
            in GitLab CI/CD variables for reviews. Installation approval is
            separate, is never copied to CI, and is erased after this attempt.
            ReviewRouter does not retain the review token. Enter it after
            returning from GitLab.
          </p>

          {error ? <ErrorNotice message={error} /> : null}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={() => void install()}
              disabled={
                selectedCount === 0 || !setupReady || !reviewToken.trim()
              }
              className="rounded-xl"
            >
              Install ReviewRouter
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setSelectedProjectIds(
                  new Set(
                    selectedCount === discovery.projects.length
                      ? []
                      : discovery.projects.map((project) => project.projectId),
                  ),
                )
              }
              className="rounded-xl"
            >
              {selectedCount === discovery.projects.length
                ? "Clear selection"
                : "Select all"}
            </Button>
            <span className="text-sm text-slate-400">
              {selectedCount} selected
            </span>
          </div>
        </div>
      ) : null}

      {phase === "installing" ? (
        <div className="mt-6 rounded-2xl border border-cyan-200/10 bg-cyan-300/[0.045] p-5">
          <Badge tone="accent">Installing</Badge>
          <p className="mt-3 text-sm leading-6 text-slate-300">
            Writing GitLab CI variables and configuring selected projects.
          </p>
        </div>
      ) : null}

      {phase === "result" && installResult ? (
        <GitLabInstallResult
          workspaceId={workspaceId}
          result={installResult}
          selectedProjects={selectedProjects}
          codexCommand={codexCommand}
        />
      ) : null}
    </section>
  );

  function toggleProject(projectId: string): void {
    setSelectedProjectIds((current) => {
      const next = new Set(current);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  }
}

function StepBadge({
  active,
  done,
  children,
}: {
  readonly active: boolean;
  readonly done: boolean;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <Badge tone={done ? "success" : active ? "accent" : "neutral"}>
      {children}
    </Badge>
  );
}

function FieldLabel({
  htmlFor,
  children,
}: {
  readonly htmlFor: string;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <label
      htmlFor={htmlFor}
      className="font-mono text-[0.68rem] font-semibold uppercase tracking-[0.16em] text-cyan-100"
    >
      {children}
    </label>
  );
}

function ErrorNotice({ message }: { readonly message: string }) {
  return (
    <div className="rounded-2xl border border-red-300/25 bg-red-300/10 p-4 text-sm leading-6 text-red-50">
      {message}
    </div>
  );
}

async function postJson<T>(
  url: string,
  body: Record<string, unknown>,
): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as unknown;
  if (!response.ok) {
    throw new Error(readApiError(data));
  }
  return data as T;
}

function readApiError(data: unknown): string {
  if (
    typeof data === "object" &&
    data !== null &&
    "error" in data &&
    typeof data.error === "object" &&
    data.error !== null &&
    "code" in data.error &&
    typeof data.error.code === "string"
  ) {
    return data.error.code;
  }
  if (
    typeof data === "object" &&
    data !== null &&
    "error" in data &&
    typeof data.error === "string"
  ) {
    return data.error;
  }
  return "gitlab_connect_failed";
}

function errorText(error: unknown): string {
  const code = error instanceof Error ? error.message : "gitlab_connect_failed";
  switch (code) {
    case "gitlab_source_url_required":
      return "Paste your GitLab group or project URL.";
    case "gitlab_source_url_host_unsupported":
      return "This setup currently supports the configured GitLab host only.";
    case "gitlab_api_error_401":
    case "gitlab_api_error_403":
      return "GitLab refused this access. Reconnect or ask the project owner for the required permission.";
    case "gitlab_api_error_404":
      return "GitLab could not find that group or project for this connection.";
    case "gitlab_connect_projects_required":
      return "Select at least one GitLab project.";
    case "gitlab_review_token_missing":
      return "Enter a separate project or group token for reviews.";
    case "gitlab_review_token_must_be_separate":
      return "Use a separate review token limited to the selected projects.";
    case "gitlab_reconnect_required":
    case "gitlab_connection_changed":
    case "gitlab_setup_expired":
      return "This approval is no longer usable. Reload setup and authorize a fresh attempt.";
    default:
      return "GitLab setup could not complete. Reload the page to check the current connection and try again.";
  }
}

function shouldReturnToAuthorization(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.message === "gitlab_api_error_401" ||
    error.message === "gitlab_api_error_403" ||
    error.message === "gitlab_api_error_404"
  );
}
