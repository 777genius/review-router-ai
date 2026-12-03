const dir = "apps/web/src/composition/dashboard-workspace";
export default {
  source: `${dir}/dashboard-workspace-page.tsx`,
  moves: [
    { target: `${dir}/dashboard-workspace-data.ts`, names: ["DashboardWorkspaceData", "repositoryEffectiveConfigs", "repositorySettingsOverrides"] },
    { target: `${dir}/dashboard-section-data.ts`, names: ["loadDashboardSectionData", "loadDashboardProviderList"] },
    { target: `${dir}/dashboard-search-params.ts`, names: ["readParam", "buildDashboardAppInstallCallbackRedirect"] },
    { target: `${dir}/dashboard-action-toast.tsx`, names: ["dashboardNoticeToastSearchParams", "dashboardErrorToastSearchParams", "DashboardActionToast"] },
    { target: `${dir}/repository-access-refresh.tsx`, names: ["DashboardEmptyAccessState", "RepositoryAccessRefreshForm", "RepositoryAccessRefreshNotice"] },
    { target: `${dir}/workspace-provider-summaries.ts`, names: ["providerLabelWithModel", "DashboardInstallation", "findInstallationForRepository", "repositoryProviderContext", "workspaceProviderSummary", "repositoryProviderSummary", "providerProfileSummary"] },
    { target: `${dir}/dashboard-section-header.tsx`, names: ["DashboardSectionHeader", "ReadinessInlineStat"] },
    { target: `${dir}/repository-setup-progress.tsx`, names: ["ProviderDialogProps", "RepositorySetupProgressPanel"] },
    { target: `${dir}/repository-list-empty-state.tsx`, names: ["RepositoryListEmptyState"] },
    { target: `${dir}/repository-table.tsx`, names: ["MAX_RENDERED_REPOSITORY_ROWS", "RepositoryTable"] },
    { target: `${dir}/workspace-diagnostics.tsx`, names: ["outboxFailureHeadline", "SupportMetric"] },
    { target: `${dir}/workspace-action-notice.tsx`, names: ["WorkspaceActionNotice"] },
    { target: `${dir}/provider-usage-section.tsx`, names: ["ProviderUsageSection"] },
  ],
};
