"use client";

import { useEffect, useState, type FormEvent } from "react";
import { presentGitLabReview } from "../../../../application/gitlab-review-presentation";
import {
  parseOutcome,
  projectMergeRequestUrl,
  type Outcome,
  parseReviewStatus,
  type ReviewStatus,
} from "./gitlab-review-status";
import { gitLabRunnerTagPattern } from "@reviewrouter/shared/scm";
import { Button, LinkButton, TextField } from "@reviewrouter/ui";
import {
  GitLabTargetNotes,
  gitLabNamespaceOwnerRequired,
  parseTarget,
  type Target,
} from "./gitlab-account-target";
import { GitLabRunnerGuide } from "./gitlab-runner-guide";
import {
  gitLabPrivilegedRunnerWarning,
  gitLabRunnerWarning,
} from "./gitlab-runner-warnings";

type ProjectError =
  | "permission-required"
  | "archived"
  | "reconnect-required"
  | "consent-required"
  | "sign-in"
  | "namespace-unavailable"
  | "workspace-deleted"
  | "unavailable";

const projectErrors: Record<ProjectError, string> = {
  archived: "This GitLab project is archived and cannot run reviews.",
  "permission-required":
    "GitLab requires Maintainer or Owner access to set up this project.",
  "reconnect-required": "Reconnect your GitLab account to check this project.",
  "consent-required": "Authorize GitLab setup on the repositories page first.",
  "sign-in": "Sign in again to check this project.",
  "namespace-unavailable":
    "GitLab did not show the top-level group of this project. Ask an Owner of that group to connect ReviewRouter first.",
  "workspace-deleted":
    "The workspace for this GitLab namespace was deleted. Contact support to connect it again.",
  unavailable:
    "Could not confirm this GitLab project. Check your connection and project permissions.",
};

export function GitLabAccountSetup({
  projectId,
  instance,
}: {
  readonly projectId: string;
  readonly instance?:
    | { readonly id: string; readonly baseUrl: string }
    | undefined;
}): React.ReactElement {
  const installUrl = instance
    ? `/api/connections/gitlab/instances/${instance.id}/install`
    : "/api/connections/gitlab/install";
  const [project, setProject] = useState<
    | { kind: "loading" }
    | { kind: "ready"; projectId: string; fullName: string; target: Target }
    | { kind: "error"; code: ProjectError }
  >({ kind: "loading" });
  const [projectAttempt, setProjectAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setProject({ kind: "loading" });
    void (async () => {
      try {
        const params = new URLSearchParams({ projectId });
        const response = await fetch(`${installUrl}?${params}`, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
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
        if (!controller.signal.aborted) {
          const initialStatus = parseReviewStatus(
            "reviewStatus" in value ? value.reviewStatus : null,
          );
          if (initialStatus) {
            setReviewStatus({ projectId, ...initialStatus });
            setStatusAttempt(0);
            setOutcome({
              projectId,
              value: { mode: "protected_setup_ready" },
              initialStatus: initialStatus.status,
            });
          }
          setProject({
            kind: "ready",
            projectId,
            fullName: value.fullName,
            target: parseTarget("target" in value ? value.target : null),
          });
        }
      } catch {
        if (!controller.signal.aborted)
          setProject({ kind: "error", code: "unavailable" });
      }
    })();
    return () => controller.abort();
  }, [installUrl, projectId, projectAttempt]);
  const target =
    project.kind === "ready" && project.projectId === projectId
      ? project.target
      : null;
  const blocked =
    !target ||
    !target.canConnect ||
    target.connectedByOther ||
    target.connectedElsewhere !== null;
  const [pending, setPending] = useState(false);
  const [runnerTag, setRunnerTag] = useState("");
  const [checkingAccess, setCheckingAccess] = useState(false);
  const [error, setError] = useState<{
    projectId: string;
    message: string;
  } | null>(null);
  const [outcome, setOutcome] = useState<{
    projectId: string;
    value: Outcome;
    initialStatus?: ReviewStatus["status"];
  } | null>(null);
  const currentError = error?.projectId === projectId ? error.message : null;
  const currentOutcome =
    outcome?.projectId === projectId ? outcome.value : null;
  const [reviewStatus, setReviewStatus] = useState<
    (ReviewStatus & { projectId: string }) | null
  >(null);
  const exactRepositoryId =
    reviewStatus?.projectId === projectId
      ? reviewStatus.repositoryId
      : undefined;
  const projectSettingsHref =
    project.kind === "ready" && project.projectId === projectId && target
      ? `/dashboard?${new URLSearchParams({
          workspace: target.workspaceSlug,
          section: "repositories",
          repository: project.fullName,
          ...(exactRepositoryId ? { repository_id: exactRepositoryId } : {}),
        })}`
      : null;
  const [statusAttempt, setStatusAttempt] = useState(0);
  useEffect(() => {
    if (currentOutcome?.mode !== "protected_setup_ready") return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const response = await fetch(installUrl, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId, operation: "check_status" }),
          signal: controller.signal,
        });
        const payload: unknown = await response.json();
        const status =
          payload && typeof payload === "object" && "result" in payload
            ? parseReviewStatus(payload.result)
            : null;
        if (!response.ok || !status) throw new Error("status_unavailable");
        if (controller.signal.aborted) return;
        setReviewStatus({ projectId, ...status });
        if (status.status === "pending")
          timer = setTimeout(() => void check(), 5000);
      } catch {
        if (!controller.signal.aborted)
          setReviewStatus({
            projectId,
            status: "unavailable",
            presentation: presentGitLabReview({ setupStatus: "unknown" }),
          });
      }
    };
    if (statusAttempt === 0 && outcome?.initialStatus) {
      if (outcome.initialStatus === "pending")
        timer = setTimeout(() => void check(), 5000);
    } else void check();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [
    currentOutcome?.mode,
    outcome?.initialStatus,
    installUrl,
    projectId,
    statusAttempt,
  ]);
  const currentReviewStatus =
    reviewStatus?.projectId === projectId ? reviewStatus.status : "pending";
  const lastReviewUrl =
    project.kind === "ready" &&
    project.projectId === projectId &&
    reviewStatus?.projectId === projectId
      ? projectMergeRequestUrl(
          reviewStatus.lastReviewUrl,
          project.fullName,
          instance?.baseUrl ?? "https://gitlab.com",
        )
      : null;
  async function checkAccess(): Promise<void> {
    if (
      pending ||
      checkingAccess ||
      project.kind !== "error" ||
      !["permission-required", "archived"].includes(project.code)
    )
      return;
    setCheckingAccess(true);
    setError(null);
    try {
      const response = await fetch(installUrl, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, operation: "check_access" }),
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
        setError({
          projectId,
          message: denied
            ? "Access is unavailable. ReviewRouter paused managed reviews for this project if this account set them up."
            : "Could not recheck access. Try again or reconnect GitLab.",
        });
      }
    } catch {
      setError({
        projectId,
        message: "Could not recheck access. Try again or reconnect GitLab.",
      });
    } finally {
      setCheckingAccess(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending || checkingAccess || blocked || project.kind !== "ready")
      return;
    setPending(true);
    setError(null);
    setOutcome(null);
    setReviewStatus(null);
    try {
      const response = await fetch(installUrl, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          ...(instance && runnerTag ? { runnerTag } : {}),
        }),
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
          gitlab_namespace_owner_required: gitLabNamespaceOwnerRequired,
          gitlab_project_namespace_unavailable:
            "GitLab did not show the top-level group of this project. Ask an Owner of that group to connect ReviewRouter first.",
          gitlab_project_already_connected:
            "Another person already connected this project. Only that person can continue its setup.",
          gitlab_workspace_deleted:
            "The workspace for this GitLab namespace was deleted. Contact support to connect it again.",
          gitlab_project_permission_required:
            "GitLab requires Maintainer or Owner access to this project.",
          gitlab_project_archived:
            "This GitLab project is archived. Managed reviews have been paused.",
          gitlab_project_selection_unavailable:
            "This project is unavailable, archived, or empty.",
          gitlab_project_variable_conflict:
            "Existing ReviewRouter project variables or publisher files need review. Ask the project owner to check the current setup before switching.",
          gitlab_repository_installation_conflict:
            "This project has an existing ReviewRouter installation. Ask the workspace owner to check it before switching to managed reviews.",
          gitlab_project_setup_existing_or_repair_required:
            "This project already has a setup or needs repair. No duplicate was created.",
          gitlab_project_setup_repair_required:
            "Setup needs repair before it can be retried. No automatic retry was attempted.",
          gitlab_service_account_rate_limited:
            "GitLab is limiting service account creation. Wait a minute and retry setup.",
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
          gitlab_branch_conflict:
            "A branch with a ReviewRouter-managed name already exists. Ask the project owner to review the existing setup before continuing.",
          gitlab_managed_branch_update_required:
            "ReviewRouter is updating this project's review branch to the current runtime. Try again in a few minutes.",
          gitlab_runner_tag_invalid:
            "Use a runner tag of up to 64 letters, digits, dots, underscores or hyphens.",
          gitlab_runner_tag_unchangeable:
            "This project's review branch already exists, so its runner tag cannot be changed here. Clear the field and retry.",
          gitlab_connection_reconnect_required:
            "Reconnect GitLab and try again.",
          gitlab_connection_requires_sign_in: "Sign in again and retry.",
        };
        setError({
          projectId,
          message:
            (Object.hasOwn(messages, code) ? messages[code] : undefined) ??
            "Could not set up this project. Check your GitLab permissions.",
        });
        return;
      }
      setOutcome({
        projectId,
        value: parseOutcome(
          payload,
          project.fullName,
          instance?.baseUrl ?? "https://gitlab.com",
        ),
      });
    } catch {
      setError({
        projectId,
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
          ReviewRouter will configure only this project.
        </p>
        <p className="text-sm text-slate-300">
          For managed reviews, requests to your configured AI provider may pass
          through ReviewRouter and include repository content. ReviewRouter
          stores review findings and uses them to publish comments to GitLab.
        </p>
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
      {target ? <GitLabTargetNotes target={target} /> : null}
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
      {instance ? <GitLabRunnerGuide baseUrl={instance.baseUrl} /> : null}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        {instance ? (
          <TextField
            className="w-full max-w-sm"
            label="Runner tag (optional)"
            value={runnerTag}
            onChange={(event) => setRunnerTag(event.target.value.trim())}
            pattern={gitLabRunnerTagPattern}
            maxLength={64}
            placeholder="reviewrouter"
            autoComplete="off"
            spellCheck={false}
            hint="Set it before the first setup: the review job then runs only on runners with this tag."
          />
        ) : null}
        {currentOutcome?.mode === "protected_setup_ready" &&
        currentReviewStatus !== "needs_attention" ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending || checkingAccess}
            onClick={() => setStatusAttempt((value) => value + 1)}
          >
            {currentReviewStatus === "unavailable" ||
            reviewStatus?.presentation.reason ===
              "configuration_status_unavailable"
              ? "Check status again"
              : "Check review status"}
          </Button>
        ) : (
          <Button type="submit" disabled={pending || checkingAccess || blocked}>
            {pending
              ? "Checking setup…"
              : currentOutcome?.mode === "setup_merge_request"
                ? "Check merge and finish setup"
                : currentOutcome?.mode === "protected_setup_ready" &&
                    currentReviewStatus === "needs_attention"
                  ? "Recheck review setup"
                  : "Set up reviews"}
          </Button>
        )}
        {project.kind === "error" &&
        ["permission-required", "archived"].includes(project.code) ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending || checkingAccess}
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
        <div className="flex flex-col items-start gap-3">
          {reviewStatus?.projectId === projectId &&
          reviewStatus.presentation.reason === "configuration_required" ? (
            projectSettingsHref ? (
              <>
                <p>
                  Open this project in Repositories to check access and choose a
                  review model. You can connect an account while choosing a
                  provider.
                </p>
                {!exactRepositoryId ? (
                  <p>If projects share a name, check their GitLab instance.</p>
                ) : null}
                <LinkButton href={projectSettingsHref}>
                  Review project settings
                </LinkButton>
              </>
            ) : (
              <p>Open Repositories to check the project settings.</p>
            )
          ) : null}
          {reviewStatus?.projectId === projectId &&
          target &&
          projectSettingsHref &&
          [
            "provider_incompatible",
            "account_unavailable",
            "configuration_resave_required",
          ].includes(reviewStatus.presentation.reason) ? (
            <>
              {!exactRepositoryId ? (
                <p>If projects share a name, check their GitLab instance.</p>
              ) : null}
              <LinkButton href={projectSettingsHref}>
                Review project settings
              </LinkButton>
            </>
          ) : null}
          {reviewStatus?.projectId === projectId ? (
            <p role="status">
              {reviewStatus.presentation.label}.{" "}
              {reviewStatus.presentation.detail}
            </p>
          ) : (
            <p role="status">Checking review readiness…</p>
          )}
          {reviewStatus?.projectId === projectId &&
          reviewStatus.presentation.runnerHelp ? (
            <p>{reviewStatus.presentation.runnerHelp}</p>
          ) : null}
          {instance ? (
            <>
              <p>{gitLabRunnerWarning}</p>
              <p className="text-amber-100">{gitLabPrivilegedRunnerWarning}</p>
            </>
          ) : (
            <p>Automatic reviews currently require a GitLab-hosted runner.</p>
          )}
          {lastReviewUrl ? (
            <LinkButton href={lastReviewUrl}>
              Open last successful review
            </LinkButton>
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
    </section>
  );
}
