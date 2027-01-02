export {
  asDashboardGitHubActor,
  assertDashboardMutationAllowed,
  assertDashboardRepositoryConfigMutationAllowed,
  assertDashboardRepositoryMutationAllowed,
  assertDashboardRepositoryRecoveryAllowed,
  assertDashboardSignedInMutationActor,
  assertDashboardSkillsRepositoryManagementAllowed,
  assertDashboardWorkspaceAdminAllowed,
  assertDashboardWorkspaceAdminMutationAllowed,
  canDashboardActorAdminWorkspace,
  canDashboardActorConfigureRepository,
  canDashboardActorMutateRepository,
  createGitHubAppInstallationOctokit,
  createGitHubUserOctokit,
  dashboardMutationAccessAuditMetadata,
  dashboardSignInRedirectWhenSignedOut,
  getDashboardMutationStatus,
  getDashboardSignedInActor,
  getDashboardWorkspaceScope,
  mintFreshGitHubAppRepositorySecretWriteToken,
  repositoryAccessRefreshErrorCode,
} from "./adapters/server/dashboard-mutations";
export type {
  DashboardMutationActor,
  DashboardWorkspaceScope,
} from "./adapters/server/dashboard-mutations";
export { authorizeGitHubCliRepository } from "./adapters/server/github-cli-repository-authorization";
export { clearEmptyRepositoryAccessCacheForUser } from "./adapters/server/github-repository-permission-cache";
export {
  listGitHubUserRepositoryAccess,
  refreshGitHubUserRepositoryAccess,
} from "./adapters/server/github-user-repository-access";
export type {
  GitHubUserRepositoryAccessScope,
  GitHubUserRepositoryAccessStatus,
} from "./adapters/server/github-user-repository-access";
export { repositoryAccessCacheTtlMs } from "./adapters/server/github-repository-permission-cache";

export type {
  GitLabMutationRepository,
  GitLabMutationDependencies,
} from "./adapters/server/gitlab-repository-mutation-access";
