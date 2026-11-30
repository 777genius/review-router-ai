import { Badge, CodeBlock, LinkButton } from "@reviewrouter/ui";
import type {
  GitLabProject,
  InstallResult,
  CodexCommandResult,
} from "./gitlab-connect-types";

export function GitLabInstallResult({
  workspaceId,
  result,
  selectedProjects,
  codexCommand,
}: {
  readonly workspaceId: string;
  readonly result: InstallResult;
  readonly selectedProjects: readonly GitLabProject[];
  readonly codexCommand: CodexCommandResult | null;
}): React.ReactElement {
  const readyCount = result.succeeded - result.setupMergeRequests.length;
  return (
    <div className="mt-6 grid gap-5">
      <div className="rounded-2xl border border-lime-300/20 bg-lime-300/[0.05] p-5">
        <Badge tone={result.failed > 0 ? "warning" : "success"}>
          Install result
        </Badge>
        <h2 className="mt-3 text-2xl font-semibold text-cyan-50">
          {result.failed > 0
            ? "Some projects need attention"
            : "GitLab is connected"}
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-300">
          {readyCount} ready, {result.setupMergeRequests.length} setup MR
          {result.setupMergeRequests.length === 1 ? "" : "s"}, {result.failed}{" "}
          failed.
        </p>
      </div>

      {result.setupMergeRequests.length > 0 ? (
        <div className="rounded-2xl border border-amber-300/20 bg-amber-300/[0.06] p-5">
          <Badge tone="warning">Action needed</Badge>
          <p className="mt-3 text-sm leading-6 text-slate-300">
            Merge these setup MRs where ReviewRouter could not safely set
            <code>ci_config_path</code> directly.
          </p>
          <div className="mt-4 grid gap-2">
            {result.setupMergeRequests.map((mergeRequest) => (
              <LinkButton
                key={`${mergeRequest.projectId}-${mergeRequest.mergeRequestUrl}`}
                href={mergeRequest.mergeRequestUrl}
                target="_blank"
                rel="noreferrer"
                variant="outline"
                size="sm"
                className="w-fit rounded-xl"
              >
                Open setup MR for project #{mergeRequest.projectId}
              </LinkButton>
            ))}
          </div>
        </div>
      ) : null}

      <div className="rounded-2xl border border-cyan-200/10 bg-cyan-300/[0.04] p-5">
        <Badge tone="warning">Codex auth missing</Badge>
        <h3 className="mt-3 text-lg font-semibold text-cyan-50">
          Run this once from a trusted machine.
        </h3>
        <p className="mt-2 text-sm leading-6 text-slate-300">
          This writes <code>CODEX_AUTH_JSON</code> directly to GitLab CI/CD
          variables. ReviewRouter never receives the auth JSON.
        </p>
        {codexCommand ? (
          <div className="mt-4">
            <CodeBlock code={codexCommand.command} />
          </div>
        ) : (
          <p className="mt-4 text-sm text-slate-500">
            Preparing command. If it does not appear, refresh the dashboard and
            open GitLab setup again.
          </p>
        )}
      </div>

      {selectedProjects.length > 0 ? (
        <div className="rounded-2xl border border-cyan-200/10 bg-slate-950/55 p-5">
          <Badge tone="neutral">Selected repositories</Badge>
          <div className="mt-3 flex flex-wrap gap-2">
            {selectedProjects.slice(0, 12).map((project) => (
              <span
                key={project.projectId}
                className="rounded-full border border-cyan-300/15 bg-cyan-300/[0.08] px-2.5 py-1 text-[0.7rem] font-semibold text-cyan-50"
              >
                {project.fullName}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <LinkButton href="/dashboard" className="rounded-xl">
          Open dashboard
        </LinkButton>
        <LinkButton
          href={`/setup/gitlab?workspaceId=${encodeURIComponent(workspaceId)}`}
          variant="outline"
          className="rounded-xl"
        >
          Connect another GitLab source
        </LinkButton>
      </div>
    </div>
  );
}
