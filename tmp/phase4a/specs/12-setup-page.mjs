const f = "apps/web/src/features/repository";
export default {
  source: `${f}/interface/components/setup-page.tsx`,
  moves: [
    { target: `${f}/application/setup-search-params.ts`, names: ["readParam", "buildSetupSignInCallbackUrl", "buildSetupRefreshHref"] },
    { target: `${f}/application/setup-result-notice.ts`, names: ["setupResultToastSearchParams", "buildSetupResultNotice", "stripUndefinedPrUrl", "setupErrorText"] },
    { target: `${f}/interface/components/setup-page-cards.tsx`, names: ["GitHubAppInstallHandoffCard", "SetupStartCard", "SetupStepStatus", "SetupStepCard"] },
  ],
};
