// Keep the source-only tests on the real exported auth owners without loading
// unrelated crypto and SCM adapters. No implementation is mocked or copied.
export { assertWorkspaceAdminAllowed } from "../../auth/src/application/use-cases/assert-workspace-admin-allowed";
export {
  assertGitHubIdentityOwner,
  lockExternalIdentityOwner,
} from "../../auth/src/infrastructure/prisma/external-identity-owner";
