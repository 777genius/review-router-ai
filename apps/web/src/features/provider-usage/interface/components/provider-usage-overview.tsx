import { Button, SelectField } from "@reviewrouter/ui";
import type {
  ProviderUsageReport,
  UsageFilters,
} from "../../application/provider-usage-model";
import {
  valuationLabel,
  compact,
  costKey,
  costLabel,
  count,
  NOT_REPORTED,
  tokenCoverage,
  type CostBucket,
  type UsageMetric,
} from "../../application/provider-usage-format";
import { Kpi } from "./provider-usage-kpi";
import { UsageCharts } from "./provider-usage-charts";

export function ProviderUsageOverview({
  data,
  purpose,
  currency,
  buckets,
  bucket,
  metric,
  setMetric,
  setCostSelection,
}: {
  data: ProviderUsageReport;
  purpose: UsageFilters["purpose"];
  currency: string | undefined;
  buckets: readonly (CostBucket & { amount: string })[];
  bucket: CostBucket | undefined;
  metric: UsageMetric;
  setMetric: (value: UsageMetric) => void;
  setCostSelection: (value: string) => void;
}) {
  return (
    <>
      <dl
        aria-label="Period usage summary"
        className="grid grid-cols-2 gap-y-6 md:grid-cols-4"
      >
        <Kpi
          label="Known tokens"
          value={compact(data.totals.tokens.total)}
          exact={count(data.totals.tokens.total)}
          description={
            data.totals.tokens.total === null
              ? "No total token measurements"
              : (tokenCoverage(data.totals).totalHint ??
                "Known token subtotal")
          }
        />
        <Kpi
          label="Provider requests"
          value={compact(data.totals.providerAttempts)}
          exact={count(data.totals.providerAttempts)}
          description="Measured requests to providers"
        />
        <Kpi
          label={purpose === "diagnostic" ? "Runs" : "Review runs"}
          value={compact(data.totals.logicalRuns)}
          exact={count(data.totals.logicalRuns)}
          description="Distinct runs in this period"
        />
        <div className="min-w-0 border-l border-slate-600/60 pl-4 sm:pl-5">
          <dt className="text-sm font-medium text-slate-200">Known cost</dt>
          <dd className="mt-2 space-y-1 text-lg font-semibold tabular-nums text-slate-50">
            {buckets.length
              ? buckets.map((cost) => (
                  <div
                    key={costKey(cost)}
                    className="break-words"
                    title={costLabel(cost)}
                  >
                    <span>
                      {cost.amount} {cost.currency}
                    </span>
                    <span className="ml-1 text-xs font-normal text-slate-400">
                      {valuationLabel(cost.basis)}
                    </span>
                  </div>
                ))
              : NOT_REPORTED}
          </dd>
          <p className="mt-1 text-xs text-slate-500">
            {currency
              ? `${currency} only · no currency conversion${data.totals.unknownCostCount ? " · excludes calls without cost" : ""}`
              : "Missing cost does not mean zero cost"}
          </p>
        </div>
      </dl>
      {buckets.length ? (
        <p className="text-xs text-slate-400">
          Reported is a provider-supplied valuation; Estimated is a
          calculated valuation. Neither is an invoice. Bases stay separate;
          no currency conversion.
        </p>
      ) : null}
      {!data.overview.daily.length ? (
        <p className="text-sm text-slate-400">
          No measured observations for this interval. Telemetry and coverage
          are unknown.
        </p>
      ) : null}
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div
            className="inline-flex overflow-hidden rounded-lg border border-cyan-200/20"
            role="group"
            aria-label="Usage metric"
          >
            {(["tokens", "requests", "cost"] as const).map((value) => (
              <Button
                key={value}
                variant="ghost"
                size="sm"
                aria-pressed={metric === value}
                className={`rounded-none border-0 border-r border-cyan-200/15 last:border-r-0 ${metric === value ? "bg-cyan-300/10 text-cyan-200" : "text-slate-400"}`}
                onClick={() => setMetric(value)}
              >
                {value === "tokens"
                  ? "Tokens"
                  : value === "requests"
                    ? "Requests"
                    : "Cost"}
              </Button>
            ))}
          </div>
          {metric === "cost" && buckets.length > 1 ? (
            <div className="w-64">
              <SelectField
                name="usage-cost"
                label="Cost basis"
                value={bucket ? costKey(bucket) : ""}
                options={buckets.map((cost) => ({
                  value: costKey(cost),
                  label: valuationLabel(cost.basis),
                }))}
                onValueChange={setCostSelection}
              />
            </div>
          ) : null}
        </div>
        <UsageCharts report={data} metric={metric} bucket={bucket} />
      </div>
    </>
  );
}
