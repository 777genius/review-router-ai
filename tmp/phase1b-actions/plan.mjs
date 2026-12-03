// Ownership plan for the actions.ts split (phase 1b). Paths relative to apps/web.
const F = "src/features";

export const plan = [
  // stage 1: shared helpers -> modules without "use server"
  {
    stage: 1,
    path: `${F}/dashboard-navigation/adapters/server/dashboard-mutation-navigation.ts`,
    directive: false,
    names: ["revalidateDashboard", "redirectWithParams", "redirectAfterMutation"],
  },
  {
    stage: 1,
    path: `${F}/dashboard-mutations/application/workflow-provisioning-outcome-params.ts`,
    directive: false,
    names: ["workflowProvisioningOutcomeParams"],
  },
  {
    stage: 1,
    path: `${F}/hosted-account-pool/adapters/server/hosted-pool-dashboard-dependencies.ts`,
    directive: false,
    names: ["createHostedPoolDashboardMutationDependencies"],
  },
  {
    stage: 1,
    path: `${F}/codex-oauth-rotating/adapters/server/dashboard-setup-provisioning.ts`,
    directive: false,
    names: [
      "GitHubBranchRequester",
      "resolveDashboardSetupBaseBranch",
      "dashboardBranchExists",
      "loadResolvedReviewRuntime",
      "resolveCodexWorkflowSecretNamespace",
      "selectCodexRotatingWriterSchemaVersion",
      "resolveCodexRotatingProvisioningActionRef",
      "readGitHubRepositoryIdentity",
      "readGitHubWorkflowBlob",
      "codexRotatingWorkflowSecretInputs",
      "resolveCodexRotatingProviderInstanceId",
    ],
  },
  {
    stage: 1,
    append: `${F}/dashboard-mutations/application/dashboard-action-form-readers.ts`,
    after: "readOptionalPositiveInteger",
    names: ["readNonNegativeInteger"],
  },
  {
    stage: 1,
    append: `${F}/provider-setup/adapters/server/dashboard-review-configuration-validation.ts`,
    after: "assertCodexRotatingOAuthRepositoryAllowed",
    names: ["assertCodexRotatingProviderSetupAllowed"],
  },
  // stage 2: hosted-account-pool
  {
    stage: 2,
    path: `${F}/hosted-account-pool/adapters/actions/hosted-pool-account-actions.ts`,
    directive: true,
    names: [
      "importHostedPoolAccountClientAction",
      "startHostedPoolDeviceLoginClientAction",
      "pollHostedPoolDeviceLoginClientAction",
      "setHostedPoolAccountStateClientAction",
      "removeHostedPoolAccountClientAction",
      "createHostedPoolDeviceLoginDependencies",
    ],
  },
  // stage 3: repository
  {
    stage: 3,
    path: `${F}/repository/adapters/actions/installation-sync-actions.ts`,
    directive: true,
    names: [
      "requestInstallationSyncAction",
      "requestInstallationSyncClientAction",
      "requestInstallationSyncMutation",
    ],
  },
  {
    stage: 3,
    path: `${F}/repository/adapters/actions/repository-access-actions.ts`,
    directive: true,
    names: [
      "refreshRepositoryAccessAction",
      "refreshRepositoryAccessClientAction",
      "refreshRepositoryAccessMutation",
    ],
  },
  {
    stage: 3,
    path: `${F}/repository/adapters/actions/outbox-retry-actions.ts`,
    directive: true,
    names: ["retryOutboxEventAction", "retryOutboxEventClientAction", "retryOutboxEventMutation"],
  },
  // stage 4: memory
  {
    stage: 4,
    path: `${F}/memory/adapters/actions/memory-item-actions.ts`,
    directive: true,
    names: [
      "createMemoryItemAction",
      "createMemoryItemClientAction",
      "confirmMemorySuggestionAction",
      "confirmMemorySuggestionClientAction",
      "rejectMemorySuggestionAction",
      "rejectMemorySuggestionClientAction",
      "editMemoryItemAction",
      "editMemoryItemClientAction",
      "disableMemoryItemAction",
      "disableMemoryItemClientAction",
      "deleteMemoryItemAction",
      "deleteMemoryItemClientAction",
      "refusePausedMemoryMutation",
    ],
  },
  // stage 5: provider-setup
  {
    stage: 5,
    path: `${F}/provider-setup/adapters/actions/provider-secret-check-actions.ts`,
    directive: true,
    names: ["checkProviderRepositorySecretClientAction"],
  },
  {
    stage: 5,
    path: `${F}/provider-setup/adapters/actions/org-ruleset-actions.ts`,
    directive: true,
    names: [
      "enableOrgRulesetWorkflowAction",
      "enableOrgRulesetWorkflowClientAction",
      "enableOrgRulesetWorkflowMutation",
    ],
  },
  {
    stage: 5,
    path: `${F}/provider-setup/adapters/actions/review-config-actions.ts`,
    directive: true,
    names: [
      "saveWorkspaceReviewConfigAction",
      "saveWorkspaceReviewConfigClientAction",
      "saveWorkspaceReviewConfigMutation",
      "saveRepositoryReviewConfigAction",
      "saveRepositoryReviewConfigClientAction",
      "saveRepositoryReviewConfigMutation",
      "clearRepositoryReviewConfigAction",
      "clearRepositoryReviewConfigClientAction",
      "clearRepositoryReviewConfigMutation",
      "saveRepositoryReviewSettingsMutation",
    ],
  },
  // stage 6: codex-oauth-rotating
  {
    stage: 6,
    path: `${F}/codex-oauth-rotating/adapters/actions/repository-session-source-actions.ts`,
    directive: true,
    names: [
      "setHostedRepositorySessionSourceClientAction",
      "provisionPendingHostedPoolWorkflow",
      "provisionPendingRepositoryOwnedWorkflow",
    ],
  },
  {
    stage: 6,
    path: `${F}/codex-oauth-rotating/adapters/actions/provider-secret-setup-actions.ts`,
    directive: true,
    names: ["confirmProviderSecretSetupClientAction", "confirmProviderSecretSetupMutation"],
  },
  {
    stage: 6,
    path: `${F}/codex-oauth-rotating/adapters/actions/setup-pull-request-actions.ts`,
    directive: true,
    names: [
      "createSetupPullRequestAction",
      "createSetupPullRequestClientAction",
      "createSetupPullRequestMutation",
    ],
  },
  {
    stage: 6,
    path: `${F}/codex-oauth-rotating/adapters/actions/setup-pull-request-merge-actions.ts`,
    directive: true,
    names: [
      "confirmSetupPullRequestMergedClientAction",
      "confirmSetupPullRequestMergedMutation",
      "markRepositoryWorkflowSetupNeedsAttention",
      "pullRequestNumberFromUrl",
    ],
  },
];
