"use client";

import { useState, type FormEvent } from "react";
import { Button, LinkButton } from "@reviewrouter/ui";

type Outcome = {
  readonly installationId: string | null;
  readonly result: {
    readonly mode: string;
    readonly reason?: string;
    readonly mergeRequestUrl?: string;
  };
};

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
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending || !workspaceId) return;
    setPending(true);
    setError(null);
    setOutcome(null);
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
          gitlab_project_permission_required:
            "GitLab requires Maintainer or Owner access to this project.",
          gitlab_project_selection_unavailable:
            "This project is unavailable, archived, or empty.",
          gitlab_project_variable_conflict:
            "A ReviewRouter variable already exists in this project. Existing values were not changed.",
          gitlab_project_setup_existing_or_repair_required:
            "This project already has a setup or needs repair. No duplicate was created.",
          gitlab_project_setup_repair_required:
            "Setup needs repair before it can be retried. No automatic retry was attempted.",
          gitlab_connection_reconnect_required:
            "Reconnect GitLab and try again.",
          gitlab_connection_requires_sign_in: "Sign in again and retry.",
        };
        setError(
          messages[code] ??
            "Could not set up this project. Check your workspace and GitLab permissions.",
        );
        return;
      }
      if (
        !payload ||
        typeof payload !== "object" ||
        !("result" in payload) ||
        !payload.result ||
        typeof payload.result !== "object" ||
        !("mode" in payload.result) ||
        typeof payload.result.mode !== "string"
      )
        throw new Error("invalid_result");
      setOutcome(payload as Outcome);
    } catch {
      setError(
        "Could not set up this project. Check its status before retrying.",
      );
    } finally {
      setPending(false);
    }
  }
  let mergeRequestUrl: string | null = null;
  if (outcome?.result.mergeRequestUrl) {
    try {
      const url = new URL(outcome.result.mergeRequestUrl);
      if (url.origin === "https://gitlab.com") mergeRequestUrl = url.href;
    } catch {
      /* ignore unsafe links */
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
      </div>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm text-slate-300">
          Workspace
          <select
            required
            value={workspaceId}
            onChange={(event) => setWorkspaceId(event.target.value)}
            disabled={pending}
            className="min-h-10 rounded-xl border border-cyan-200/15 bg-slate-950 px-3 text-cyan-50"
          >
            <option value="">Choose workspace</option>
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" disabled={pending || !workspaceId}>
          {pending ? "Setting up…" : "Set up reviews"}
        </Button>
      </form>
      {error ? (
        <p role="alert" className="text-sm text-amber-100">
          {error}
        </p>
      ) : null}
      {outcome?.result.mode === "skipped" ? (
        <p role="status">
          Setup was not applied:{" "}
          {outcome.result.reason ?? "the project could not be configured"}.
        </p>
      ) : null}
      {outcome && outcome.result.mode !== "skipped" ? (
        <p role="status">
          {mergeRequestUrl
            ? "Open and merge the setup merge request to enable the pipeline."
            : "Project configuration was applied. Open a merge request to run a review."}
        </p>
      ) : null}
      {mergeRequestUrl ? (
        <LinkButton href={mergeRequestUrl}>Open setup merge request</LinkButton>
      ) : null}
      <LinkButton href="/setup/gitlab">Use advanced manual setup</LinkButton>
    </section>
  );
}
