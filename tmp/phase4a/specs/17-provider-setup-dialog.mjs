const f = "apps/web/src/features/provider-setup";
export default {
  source: `${f}/interface/components/provider-setup-dialog.tsx`,
  moves: [
    { target: `${f}/application/provider-setup-target.ts`, names: ["ProviderSetupRepositoryContext", "ProviderSetupDialogTarget", "repositoryIds"] },
    { target: `${f}/application/provider-choice-model.ts`, names: ["Choice", "DraftProvider", "newProviderChoice", "defaultChoice", "SaveOutcome", "credentialRequest", "firstAllowedSource", "selectionSettings", "sameSettings"] },
    { target: `${f}/application/provider-setup-dialog-copy.ts`, names: ["sourceDescription", "deniedText", "actionErrorText", "assignmentText", "viewErrorText"] },
    { target: `${f}/interface/components/provider-setup-results.tsx`, names: ["WorkspaceSaveResult", "refreshCurrentSetupPage", "AssignmentResults"], directive: "use client" },
    { target: `${f}/interface/components/provider-credential-step.tsx`, names: ["CredentialStep"], directive: "use client" },
    { target: `${f}/interface/components/provider-profile-card.tsx`, names: ["ProfileCard"], directive: "use client" },
  ],
};
