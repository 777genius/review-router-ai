type DashboardWorkspaceInstallation = {
  readonly accountLogin: string;
  readonly accountType: string;
  readonly githubInstallationId: string;
  readonly repositorySelection: string;
};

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
