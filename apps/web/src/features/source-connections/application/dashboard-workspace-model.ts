import type { DashboardOrganizationSecretPolicy } from "./dashboard-organization-secret-policy";

export type DashboardWorkspace = {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly gitLabNamespaceAvatarUrl?: string | null | undefined;
  readonly installations: readonly {
    readonly id?: string;
    readonly accountLogin: string;
    readonly accountType: string;
    readonly accountAvatarUrl: string | null;
    readonly githubInstallationId: string;
    readonly status: string;
    readonly repositorySelection: string;
    readonly organizationSecretPolicy: DashboardOrganizationSecretPolicy | null;
  }[];
  readonly gitLabInstallations: readonly {
    readonly id: string;
    readonly sourceBaseUrl: string;
    readonly namespacePath: string;
    readonly sourceKind: string;
    readonly status: string;
    readonly selectedProjects: number;
    readonly lastInstalledAt: Date | null;
  }[];
  readonly auditEvents: readonly {
    readonly action: string;
    readonly actor: string;
    readonly targetType: string;
    readonly createdAt: Date;
  }[];
};

export type DashboardWorkspaceSummary = {
  readonly workspace: DashboardWorkspace;
  readonly repositoryCount: number;
  readonly hasWorkspaceWideAccess: boolean;
};

export function isGitLabOnlyWorkspace(workspace: DashboardWorkspace): boolean {
  return (
    workspace.installations.length === 0 &&
    (workspace.gitLabInstallations.length > 0 ||
      // GitLab can create its namespace workspace before the first installation.
      /^gl-(?:[0-9a-f]{32}-)?[0-9]+$/u.test(workspace.slug))
  );
}

export function filterVisibleDashboardWorkspaces(
  workspaces: readonly DashboardWorkspaceSummary[],
): readonly DashboardWorkspaceSummary[] {
  const actionableWorkspaces = workspaces.filter(
    (workspace) =>
      workspace.repositoryCount > 0 ||
      workspace.workspace.installations.length > 0 ||
      workspace.workspace.gitLabInstallations.length > 0,
  );

  return actionableWorkspaces.length > 0 ? actionableWorkspaces : workspaces;
}

export function selectDashboardWorkspace(
  workspaces: readonly DashboardWorkspaceSummary[],
  workspaceParam: string,
  installationIdParam = "",
): DashboardWorkspaceSummary | null {
  if (!workspaceParam && installationIdParam) {
    const byInstallation = workspaces.find((workspace) =>
      workspace.workspace.installations.some(
        (installation) =>
          installation.githubInstallationId === installationIdParam,
      ),
    );
    return byInstallation ?? null;
  }

  if (!workspaceParam) return workspaces[0] ?? null;

  const normalized = normalizeWorkspaceKey(workspaceParam);
  const exactId = workspaces.find(
    (item) => normalizeWorkspaceKey(item.workspace.id) === normalized,
  );
  if (exactId) return exactId;
  const exactSlug = workspaces.find(
    (item) => normalizeWorkspaceKey(item.workspace.slug) === normalized,
  );
  if (exactSlug) return exactSlug;
  // A GitLab group and a GitHub account may share a name: the GitHub login in
  // existing links wins over a workspace name.
  const byLogin = workspaces.filter((item) =>
    item.workspace.installations.some(
      (installation) =>
        normalizeWorkspaceKey(installation.accountLogin) === normalized,
    ),
  );
  const matches = byLogin.length
    ? byLogin
    : workspaces.filter(
        (item) => normalizeWorkspaceKey(item.workspace.name) === normalized,
      );
  return matches.length === 1 ? matches[0]! : null;
}

export function dashboardWorkspaceUrlKey(
  workspace: DashboardWorkspace,
  allWorkspaces?: readonly DashboardWorkspaceSummary[],
): string {
  const preferredKey = dashboardWorkspacePreferredUrlKey(workspace);
  if (!allWorkspaces) return preferredKey;

  const preferredKeyCollision = allWorkspaces.some(
    (item) =>
      item.workspace.id !== workspace.id &&
      normalizeWorkspaceKey(
        dashboardWorkspacePreferredUrlKey(item.workspace),
      ) === normalizeWorkspaceKey(preferredKey),
  );
  const preferredKeyNamesWorkspace =
    normalizeWorkspaceKey(workspace.name) ===
    normalizeWorkspaceKey(preferredKey);

  if (!preferredKeyCollision || preferredKeyNamesWorkspace) {
    return preferredKey;
  }

  return workspace.slug || workspace.id;
}

function dashboardWorkspacePreferredUrlKey(
  workspace: DashboardWorkspace,
): string {
  return (
    workspace.installations[0]?.accountLogin || workspace.slug || workspace.id
  );
}

function normalizeWorkspaceKey(value: string): string {
  return value.trim().toLowerCase();
}

type DashboardGitHubInstallationIdentity = {
  readonly accountLogin: string;
  readonly accountType: string;
  readonly githubInstallationId: string;
};

/**
 * One installation per GitHub account: a reinstall leaves the older row
 * behind, so the highest installation ID is the current one.
 */
export function latestInstallationPerAccount<
  T extends DashboardGitHubInstallationIdentity,
>(installations: readonly T[]): readonly T[] {
  const byAccount = new Map<string, T>();
  for (const installation of installations) {
    const key =
      `${installation.accountType}:${installation.accountLogin}`.toLowerCase();
    const current = byAccount.get(key);
    if (
      !current ||
      compareInstallationIds(
        installation.githubInstallationId,
        current.githubInstallationId,
      ) > 0
    ) {
      byAccount.set(key, installation);
    }
  }
  return [...byAccount.values()];
}

function compareInstallationIds(left: string, right: string): number {
  if (/^[0-9]+$/u.test(left) && /^[0-9]+$/u.test(right)) {
    const leftId = BigInt(left);
    const rightId = BigInt(right);
    return leftId === rightId ? 0 : leftId > rightId ? 1 : -1;
  }
  return left.localeCompare(right);
}
