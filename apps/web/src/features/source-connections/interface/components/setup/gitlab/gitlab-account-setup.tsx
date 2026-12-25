"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button, LinkButton } from "@reviewrouter/ui";

type Outcome =
  | { readonly mode: "skipped" }
  | { readonly mode: "ci_config_path" | "already_configured" }
  | { readonly mode: "protected_setup_ready" }
  | { readonly mode: "setup_merge_request"; readonly mergeRequestUrl: string };

type ProjectError =
  | "permission-required"
  | "archived"
  | "reconnect-required"
  | "consent-required"
  | "sign-in"
  | "unavailable";

const projectErrors: Record<ProjectError, string> = {
  archived: "This GitLab project is archived and cannot run reviews.",
  "permission-required":
    "GitLab requires Maintainer or Owner access to set up this project.",
  "reconnect-required": "Reconnect your GitLab account to check this project.",
  "consent-required": "Authorize GitLab setup on the repositories page first.",
  "sign-in": "Sign in again to check this project.",
  unavailable:
    "Could not confirm this GitLab project. Check your connection and project permissions.",
};

function parseOutcome(payload: unknown, fullName: string): Outcome {
  if (
    !payload ||
    typeof payload !== "object" ||
    !("result" in payload) ||
    !payload.result ||
    typeof payload.result !== "object" ||
    !("mode" in payload.result)
  )
    throw new Error("invalid_result");
  const result = payload.result;
  if (result.mode === "skipped") {
    if (!("installationId" in payload) || payload.installationId !== null)
      throw new Error("invalid_result");
    return { mode: "skipped" };
  }
  if (result.mode === "setup_merge_request") {
    if (
      !("installationId" in payload) ||
      (payload.installationId !== null &&
        (typeof payload.installationId !== "string" || !payload.installationId))
    )
      throw new Error("invalid_result");
  } else if (
    !("installationId" in payload) ||
    typeof payload.installationId !== "string" ||
    !payload.installationId
  )
    throw new Error("invalid_result");
  if (result.mode === "ci_config_path" || result.mode === "already_configured")
    return { mode: result.mode };
  if (result.mode === "protected_setup_ready") return { mode: result.mode };
  if (
    result.mode !== "setup_merge_request" ||
    !("mergeRequestUrl" in result) ||
    typeof result.mergeRequestUrl !== "string"
  )
    throw new Error("invalid_result");
  const url = new URL(result.mergeRequestUrl);
  if (
    url.origin !== "https://gitlab.com" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !decodeURIComponent(url.pathname).startsWith(
      `/${fullName}/-/merge_requests/`,
    ) ||
    !/^[1-9][0-9]*\/?$/u.test(
      decodeURIComponent(url.pathname).slice(
        `/${fullName}/-/merge_requests/`.length,
      ),
    )
  )
    throw new Error("invalid_result");
  return { mode: "setup_merge_request", mergeRequestUrl: url.href };
}

export function GitLabAccountSetup({
  projectId,
  workspaces,
  initialWorkspaceId,
}: {
  readonly projectId: string;
  readonly workspaces: readonly {
    readonly id: string;
    readonly name: string;
  }[];
  readonly initialWorkspaceId: string;
}): React.ReactElement {
  const [project, setProject] = useState<
    | { kind: "loading" }
    | { kind: "ready"; projectId: string; fullName: string }
    | { kind: "error"; code: ProjectError }
  >({ kind: "loading" });
  const [projectAttempt, setProjectAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setProject({ kind: "loading" });
    void (async () => {
      try {
        const params = new URLSearchParams({ projectId });
        const response = await fetch(
          `/api/connections/gitlab/install?${params}`,
          {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          },
        );
        if (!response.ok) {
          const payload: unknown = await response.json();
          const code =
            payload &&
            typeof payload === "object" &&
            "error" in payload &&
            payload.error &&
            typeof payload.error === "object" &&
            "code" in payload.error &&
            typeof payload.error.code === "string" &&
            Object.hasOwn(projectErrors, payload.error.code)
              ? (payload.error.code as ProjectError)
              : "unavailable";
          if (!controller.signal.aborted) setProject({ kind: "error", code });
          return;
        }
        const value: unknown = await response.json();
        if (
          !value ||
          typeof value !== "object" ||
          !("projectId" in value) ||
          value.projectId !== projectId ||
          !("fullName" in value) ||
          typeof value.fullName !== "string" ||
          value.fullName.length < 3 ||
          value.fullName.length > 1024 ||
          /[\p{Cc}]/u.test(value.fullName)
        )
          throw new Error("project_unavailable");
        if (!controller.signal.aborted)
          setProject({ kind: "ready", projectId, fullName: value.fullName });
      } catch {
        if (!controller.signal.aborted)
          setProject({ kind: "error", code: "unavailable" });
      }
    })();
    return () => controller.abort();
  }, [projectId, projectAttempt]);
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId);
  const [pending, setPending] = useState(false);
  const [checkingAccess, setCheckingAccess] = useState(false);
  const [error, setError] = useState<{
    projectId: string;
    workspaceId: string;
    message: string;
  } | null>(null);
  const [outcome, setOutcome] = useState<{
    projectId: string;
    workspaceId: string;
    value: Outcome;
  } | null>(null);
  const currentError =
    error?.projectId === projectId && error.workspaceId === workspaceId
      ? error.message
      : null;
  const currentOutcome =
    outcome?.projectId === projectId && outcome.workspaceId === workspaceId
      ? outcome.value
      : null;
  const [reviewStatus, setReviewStatus] = useState<{
    projectId: string;
    workspaceId: string;
    status: "active" | "pending" | "paused" | "needs_attention" | "unavailable";
  } | null>(null);
  const [statusAttempt, setStatusAttempt] = useState(0);
  useEffect(() => {
    if (currentOutcome?.mode !== "protected_setup_ready" || !workspaceId)
      return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const response = await fetch("/api/connections/gitlab/install", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId,
            workspaceId,
            operation: "check_status",
          }),
          signal: controller.signal,
        });
        const payload: unknown = await response.json();
        if (
          !response.ok ||
          !payload ||
          typeof payload !== "object" ||
          !("result" in payload) ||
          !payload.result ||
          typeof payload.result !== "object" ||
          !("mode" in payload.result) ||
          payload.result.mode !== "review_status" ||
          !("status" in payload.result) ||
          !["active", "pending", "paused", "needs_attention"].includes(
            String(payload.result.status),
          )
        )
          throw new Error("status_unavailable");
        if (controller.signal.aborted) return;
        const status = payload.result.status as
          | "active"
          | "pending"
          | "paused"
          | "needs_attention";
        setReviewStatus({ projectId, workspaceId, status });
        if (status === "pending") timer = setTimeout(() => void check(), 5000);
      } catch {
        if (!controller.signal.aborted)
          setReviewStatus({ projectId, workspaceId, status: "unavailable" });
      }
    };
    void check();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [currentOutcome?.mode, projectId, workspaceId, statusAttempt]);
  const currentReviewStatus =
    reviewStatus?.projectId === projectId &&
    reviewStatus.workspaceId === workspaceId
      ? reviewStatus.status
      : "pending";
  async function checkAccess(): Promise<void> {
    if (
      !workspaceId ||
      pending ||
      checkingAccess ||
      project.kind !== "error" ||
      !["permission-required", "archived"].includes(project.code)
    )
      return;
    setCheckingAccess(true);
    setError(null);
    try {
      const response = await fetch("/api/connections/gitlab/install", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          workspaceId,
          operation: "check_access",
        }),
      });
      if (response.ok) {
        setProjectAttempt((value) => value + 1);
      } else {
        const payload: unknown = await response.json();
        const denied =
          payload &&
          typeof payload === "object" &&
          "error" in payload &&
          payload.error &&
          typeof payload.error === "object" &&
          "code" in payload.error &&
          [
            "gitlab_project_permission_required",
            "gitlab_project_archived",
          ].includes(String(payload.error.code));
        const workspaceDenied =
          payload &&
          typeof payload === "object" &&
          "error" in payload &&
          payload.error &&
          typeof payload.error === "object" &&
          "code" in payload.error &&
          payload.error.code === "gitlab_workspace_admin_required";
        setError({
          projectId,
          workspaceId,
          message: workspaceDenied
            ? "Choose a workspace where you are an owner or administrator."
            : denied
              ? "Access is unavailable. ReviewRouter paused managed reviews for this project if this account set them up."
              : "Could not recheck access. Try again or reconnect GitLab.",
        });
      }
    } catch {
      setError({
        projectId,
        workspaceId,
        message: "Could not recheck access. Try again or reconnect GitLab.",
      });
    } finally {
      setCheckingAccess(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (
      pending ||
      checkingAccess ||
      !workspaceId ||
      project.kind !== "ready" ||
      project.projectId !== projectId
    )
      return;
    setPending(true);
    setError(null);
    setOutcome(null);
    setReviewStatus(null);
    try {
      const response = await fetch("/api/connections/gitlab/install", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, workspaceId }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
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
        const messages: Record<string, string> = {
          gitlab_setup_consent_required:
            "Authorize GitLab setup on the repositories page first.",
          gitlab_workspace_admin_required:
            "Choose a workspace where you are an owner or administrator.",
          gitlab_project_permission_required:
            "GitLab requires Maintainer or Owner access to this project.",
          gitlab_project_archived:
            "This GitLab project is archived. Managed reviews have been paused.",
          gitlab_project_selection_unavailable:
            "This project is unavailable, archived, or empty.",
          gitlab_project_variable_conflict:
            "A ReviewRouter variable already exists in this project. Existing values were not changed.",
          gitlab_project_setup_existing_or_repair_required:
            "This project already has a setup or needs repair. No duplicate was created.",
          gitlab_project_setup_repair_required:
            "Setup needs repair before it can be retried. No automatic retry was attempted.",
          gitlab_webhook_setup_repair_required:
            "ReviewRouter could not confirm the GitLab webhook. Wait and retry setup; duplicate hooks will not be created.",
          gitlab_webhook_setup_busy:
            "Setup is already in progress for this project. Try again shortly.",
          gitlab_protected_runtime_unavailable:
            "Protected GitLab reviews are not available yet. Try again later.",
          gitlab_publisher_custody_unavailable:
            "GitLab review setup is temporarily unavailable. Try again later.",
          gitlab_protected_branch_policy_invalid:
            "Protect the default branch for Maintainers and disable pipeline variable overrides before setup.",
          gitlab_protected_ci_attestation_invalid:
            "Protected reviews currently require a CI configuration without other runnable jobs, includes, or workflow rules. Your existing CI was not changed.",
          gitlab_protected_ci_lint_invalid:
            "GitLab could not validate the proposed CI configuration. Check your project pipeline settings.",
          gitlab_protected_ci_merge_conflict:
            "The existing ReviewRouter CI configuration cannot be updated safely. Check the managed job and its runtime image, then retry setup.",
          gitlab_protected_ci_changed:
            "The protected branch changed during setup. Retry to use its current CI configuration.",
          gitlab_managed_branch_repair_required:
            "The ReviewRouter review branch needs repair before setup can continue.",
          gitlab_managed_branch_update_required:
            "ReviewRouter is updating this project's review branch to the current runtime. Try again in a few minutes.",
          gitlab_connection_reconnect_required:
            "Reconnect GitLab and try again.",
          gitlab_connection_requires_sign_in: "Sign in again and retry.",
        };
        setError({
          projectId,
          workspaceId,
          message:
            (Object.hasOwn(messages, code) ? messages[code] : undefined) ??
            "Could not set up this project. Check your workspace and GitLab permissions.",
        });
        return;
      }
      setOutcome({
        projectId,
        workspaceId,
        value: parseOutcome(payload, project.fullName),
      });
    } catch {
      setError({
        projectId,
        workspaceId,
        message:
          "Could not set up this project. Check its status before retrying.",
      });
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="space-y-4" aria-labelledby="gitlab-account-setup-title">
      <div>
        <h2
          id="gitlab-account-setup-title"
          className="text-xl font-semibold text-cyan-50"
        >
          Set up selected GitLab project
        </h2>
        <p className="text-sm text-slate-300">
          Choose a workspace you administer. ReviewRouter will configure only
          this project.
        </p>
        <p className="text-sm text-slate-300">
          For managed reviews, requests to your configured AI provider may pass
          through ReviewRouter and include repository content. ReviewRouter
          stores review findings and uses them to publish comments to GitLab.
        </p>
        {workspaces.length === 0 ? (
          <p role="status" className="text-sm text-amber-100">
            No workspaces are available. Ask a workspace owner to add you as an
            administrator, then return to this page.
          </p>
        ) : null}
      </div>
      {project.kind === "loading" ? (
        <p role="status">Checking the selected GitLab project…</p>
      ) : null}
      {project.kind === "ready" && project.projectId === projectId ? (
        <p className="text-sm text-slate-300 [overflow-wrap:anywhere]">
          GitLab project:{" "}
          <strong className="text-cyan-50">{project.fullName}</strong>
        </p>
      ) : null}
      {project.kind === "error" ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-amber-100">
            {projectErrors[project.code]}
          </p>
          {project.code === "reconnect-required" ||
          project.code === "consent-required" ? (
            <LinkButton href="/account/repositories">
              Open repository connections
            </LinkButton>
          ) : null}
          <Button
            type="button"
            variant="outline"
            onClick={() => setProjectAttempt((value) => value + 1)}
          >
            Retry project check
          </Button>
        </div>
      ) : null}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <label className="grid w-full min-w-0 gap-1 text-sm text-slate-300 sm:w-auto sm:flex-1">
          Workspace
          <select
            required
            value={workspaceId}
            title={
              workspaces.find((workspace) => workspace.id === workspaceId)?.name
            }
            onChange={(event) => setWorkspaceId(event.target.value)}
            disabled={pending || checkingAccess}
            className="min-h-10 w-full max-w-full rounded-xl border border-cyan-200/15 bg-slate-950 px-3 text-cyan-50"
          >
            <option value="">Choose workspace</option>
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </select>
        </label>
        <Button
          type="submit"
          disabled={
            pending ||
            checkingAccess ||
            !workspaceId ||
            project.kind !== "ready" ||
            project.projectId !== projectId
          }
        >
          {pending
            ? "Checking setup…"
            : currentOutcome?.mode === "setup_merge_request"
              ? "Check merge and finish setup"
              : currentOutcome?.mode === "protected_setup_ready" &&
                  currentReviewStatus === "needs_attention"
                ? "Recheck review setup"
                : "Set up reviews"}
        </Button>
        {project.kind === "error" &&
        ["permission-required", "archived"].includes(project.code) ? (
          <Button
            type="button"
            variant="outline"
            disabled={!workspaceId || pending || checkingAccess}
            onClick={() => void checkAccess()}
          >
            {checkingAccess
              ? "Checking access…"
              : "Recheck access and pause unavailable reviews"}
          </Button>
        ) : null}
      </form>
      {currentError ? (
        <p role="alert" className="text-sm text-amber-100">
          {currentError}
        </p>
      ) : null}
      {currentOutcome?.mode === "skipped" ? (
        <p role="status">
          Setup was not applied. Check the project configuration before
          retrying.
        </p>
      ) : null}
      {currentOutcome?.mode === "ci_config_path" ||
      currentOutcome?.mode === "already_configured" ? (
        <p role="status">
          Project CI configuration is ready. The GitLab CI job also needs access
          to AI model credentials before running a review.
        </p>
      ) : null}
      {currentOutcome?.mode === "protected_setup_ready" ? (
        <div>
          <p>Automatic reviews currently require a GitLab-hosted runner.</p>
          <p role="status">
            {currentReviewStatus === "active"
              ? "GitLab review setup is active."
              : currentReviewStatus === "paused"
                ? "GitLab reviews are paused for this workspace or repository."
                : currentReviewStatus === "needs_attention"
                  ? "GitLab review setup needs attention. Recheck review setup to refresh its connection, or check your GitLab project access."
                  : currentReviewStatus === "unavailable"
                    ? "Could not check GitLab review readiness."
                    : "Protected GitLab setup is connected. ReviewRouter enables automatic reviews when the review service is ready."}
          </p>
          {currentReviewStatus === "unavailable" ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setStatusAttempt((value) => value + 1)}
            >
              Check status again
            </Button>
          ) : null}
        </div>
      ) : null}
      {currentOutcome?.mode === "setup_merge_request" ? (
        <>
          <p role="status">
            Open and merge the setup merge request, then return here and select
            “Check merge and finish setup”.
          </p>
          <LinkButton href={currentOutcome.mergeRequestUrl}>
            Open setup merge request
          </LinkButton>
        </>
      ) : null}
      <LinkButton href="/setup/gitlab" variant="outline">
        Use advanced manual setup
      </LinkButton>
    </section>
  );
}
