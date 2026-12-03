const f = "apps/web/src/features/provider-setup";
export default {
  source: `${f}/adapters/actions/provider-setup-actions.ts`,
  moves: [
    { target: `${f}/application/provider-setup-action-results.ts`, names: ["ProviderSetupAssignmentResult", "ProviderSetupActionResult", "ProviderProfileActionResult", "actionError"] },
    { target: `${f}/adapters/server/provider-setup-repository-authorization.ts`, names: ["AuthorizedRepository", "authorizeRepositories", "isEntitlementError"] },
    { target: `${f}/adapters/server/production-provider-selections.ts`, names: ["selectionDependencies"] },
    { target: `${f}/adapters/server/provider-setup-revalidation.ts`, names: ["revalidateDashboard"] },
    { target: `${f}/adapters/actions/provider-profile-actions.ts`, names: ["createProfileRequestSchema", "createProviderProfileAction", "updateProfileRequestSchema", "updateProviderProfileAction", "profileRequestSchema", "archiveProviderProfileAction", "clearWorkspaceDefaultProviderAction", "profileActionError"], directive: "use server" },
  ],
};
