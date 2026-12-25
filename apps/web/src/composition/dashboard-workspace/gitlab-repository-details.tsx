import { LinkButton } from "@reviewrouter/ui";

type GitLabRepository = {
  readonly externalRepositoryId: string;
  readonly sourceBaseUrl: string;
  readonly selected: boolean;
  readonly archived: boolean;
  readonly setupStatus:
    | "not_configured"
    | "setup_pr_open"
    | "configured"
    | "needs_attention";
  /** Only the person who connected a project can continue its setup. */
  readonly gitLabConnectedByViewer?: boolean;
  /** Set for a self-managed project with a managed setup. */
  readonly gitLabInstanceId?: string;
};

export function gitLabRepositoryStatus(repository: GitLabRepository): string {
  if (!repository.selected || repository.archived) return "Unavailable";
  switch (repository.setupStatus) {
    case "configured":
      return "CI setup recorded";
    case "setup_pr_open":
      return "Setup merge request pending";
    case "needs_attention":
      return "Needs attention";
    default:
      return "Not set up";
  }
}

export function GitLabRepositoryDetails({
  repository,
  workspaceId,
  mutationsEnabled,
}: {
  readonly repository: GitLabRepository;
  readonly workspaceId: string;
  readonly mutationsEnabled: boolean;
}): React.ReactElement {
  const managedSetup =
    mutationsEnabled &&
    (repository.sourceBaseUrl === "https://gitlab.com" ||
      repository.gitLabInstanceId !== undefined) &&
    repository.selected &&
    !repository.archived &&
    /^[1-9][0-9]{0,15}$/u.test(repository.externalRepositoryId);
  const canRecheck =
    managedSetup && repository.gitLabConnectedByViewer === true;
  return (
    <div className="space-y-3 rounded-2xl border border-cyan-200/10 bg-slate-950/45 p-4 text-sm text-slate-300">
      <p>
        {gitLabRepositoryStatus(repository)}. The saved status does not verify
        AI model credentials or a successful review.
      </p>
      {canRecheck ? (
        <LinkButton
          href={`/setup/gitlab?projectId=${encodeURIComponent(repository.externalRepositoryId)}&workspaceId=${encodeURIComponent(workspaceId)}${repository.gitLabInstanceId ? `&instanceId=${repository.gitLabInstanceId}` : ""}`}
          size="sm"
          variant="outline"
        >
          Recheck GitLab setup
        </LinkButton>
      ) : managedSetup ? (
        <p>
          Only the person who connected this project can continue its setup.
        </p>
      ) : null}
    </div>
  );
}
