const f = "apps/web/src/features/repository";
export default {
  source: `${f}/interface/components/repository-setup-progress-panel.tsx`,
  moves: [
    { target: `${f}/application/repository-setup-issues.ts`, names: ["SetupIssue", "dashboardErrorText", "normalizeSetupIssue", "setupIssueHelperText"] },
    { target: `${f}/application/provider-setup-confirmations.ts`, names: ["providerSetupConfirmationMatchesAnyExpectedAuthMode", "providerSetupConfirmationsComplete"] },
    { target: `${f}/interface/components/repository-setup-progress-steps.tsx`, names: ["buildSetupSteps", "RepositorySetupProgressStep", "RepositorySetupProgressStepItem", "repositorySetupProgressTrackWidth", "SetupProgressLockIcon"], directive: "use client" },
  ],
};
