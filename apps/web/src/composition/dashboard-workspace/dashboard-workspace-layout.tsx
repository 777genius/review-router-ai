import type { ReactNode } from "react";
import { loadDashboardBaseShellData } from "../../features/dashboard-workspace/server";
import { getGitHubAppInstallUrl } from "../../features/source-connections/server";
import { DashboardShell } from "../../features/dashboard-shell/server";

export async function DashboardWorkspaceLayout({
  children,
}: {
  readonly children: ReactNode;
}): Promise<React.ReactElement> {
  const { workspaces, mutationStatus } = await loadDashboardBaseShellData();
  return (
    <DashboardShell
      workspaces={workspaces}
      appInstallUrl={getGitHubAppInstallUrl()}
      fallbackUser={{
        githubLogin: mutationStatus.sourceLogin,
        githubAvatarUrl: mutationStatus.sourceAvatarUrl,
      }}
    >
      {children}
    </DashboardShell>
  );
}
