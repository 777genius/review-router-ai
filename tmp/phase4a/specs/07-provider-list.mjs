const f = "apps/web/src/features/provider-setup";
export default {
  source: `${f}/interface/components/provider-list.tsx`,
  moves: [
    { target: `${f}/application/provider-list-copy.ts`, names: ["credentialKeptText", "providerSourceText", "editImpactText", "profileActionErrorText", "repositoryNames"] },
    { target: `${f}/interface/components/provider-profile-edit-dialog.tsx`, names: ["DialogContext", "ProviderProfileEditDialog", "ProviderProfileEditForm"], directive: "use client" },
    { target: `${f}/interface/components/provider-confirm-action-dialog.tsx`, names: ["ConfirmActionDialog"], directive: "use client" },
  ],
};
