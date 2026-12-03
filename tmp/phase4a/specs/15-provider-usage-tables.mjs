const f = "apps/web/src/features/provider-usage";
export default {
  source: `${f}/interface/components/provider-usage-tables.tsx`,
  moves: [
    { target: `${f}/interface/components/provider-usage-values.tsx`, names: ["UsageCoverage", "UsageCosts", "CompactValues"] },
  ],
};
