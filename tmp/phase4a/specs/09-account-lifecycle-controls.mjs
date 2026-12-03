const f = "apps/web/src/features/account-gateway/features/lifecycle";
export default {
  source: `${f}/interface/components/account-lifecycle-controls.tsx`,
  moves: [
    { target: `${f}/application/account-lifecycle-outcome.ts`, names: ["Action", "terminal", "actionText", "resultText"] },
    { target: `${f}/interface/state/account-lifecycle-journal.ts`, names: ["Journal", "uuid", "restore"] },
    { target: `${f}/interface/state/account-lifecycle-query-refresh.ts`, names: ["accountQueries", "refreshScopes"] },
  ],
};
