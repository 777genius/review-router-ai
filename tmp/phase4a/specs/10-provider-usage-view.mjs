const f = "apps/web/src/features/provider-usage";
export default {
  source: `${f}/interface/components/provider-usage-view.tsx`,
  moves: [
    { target: `${f}/application/provider-usage-polling.ts`, names: ["USAGE_PENDING_POLL_WINDOW_MS", "hasFreshPendingUsage"] },
    { target: `${f}/interface/components/provider-usage-kpi.tsx`, names: ["Kpi"] },
  ],
};
