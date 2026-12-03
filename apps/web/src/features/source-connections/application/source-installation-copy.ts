type DashboardWorkspaceInstallation = {
  readonly accountLogin: string;
  readonly accountType: string;
  readonly githubInstallationId: string;
  readonly repositorySelection: string;
};

export function workspaceInstallSummary(workspace: {
  readonly installations: readonly DashboardWorkspaceInstallation[];
  readonly gitLabInstallations?: readonly {
    readonly namespacePath: string;
    readonly selectedProjects: number;
  }[];
}): string {
  const installation = workspace.installations[0];
  if (!installation) {
    const gitLabInstallation = workspace.gitLabInstallations?.[0];
    if (gitLabInstallation) {
      const projectLabel =
        gitLabInstallation.selectedProjects === 1 ? "project" : "projects";
      return `GitLab connection - ${gitLabInstallation.selectedProjects} selected ${projectLabel}`;
    }
    return "Signed-in source workspace - connect repositories to continue.";
  }

  const accountType = formatAccountTypeLabel(installation.accountType);
  const repositoryScope =
    installation.repositorySelection === "all"
      ? "all repositories available"
      : "selected repositories only";

  return `${accountType} GitHub App install - ${repositoryScope}`;
}

export function formatAccountTypeLabel(accountType: string): string {
  return accountType === "Organization" ? "Organization" : "Personal";
}

export function buildInstallationSettingsUrl(
  installation: Pick<
    DashboardWorkspaceInstallation,
    "accountLogin" | "accountType" | "githubInstallationId"
  >,
): string | null {
  if (!/^\d+$/.test(installation.githubInstallationId)) return null;
  if (installation.accountType === "Organization") {
    if (!/^[A-Za-z0-9-]+$/.test(installation.accountLogin)) return null;
    return `https://github.com/organizations/${installation.accountLogin}/settings/installations/${installation.githubInstallationId}`;
  }
  return `https://github.com/settings/installations/${installation.githubInstallationId}`;
}
