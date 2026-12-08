import {
  currencyCostsLabel,
  costLabel,
  valuationLabel,
  selectedCosts,
  shortIdentity,
  missingCostLabel,
  NOT_REPORTED,
  tokenCoverage,
  type UsagePricing,
} from "../../application/provider-usage-format";
import type { UsageTotals } from "@reviewrouter/features-provider-usage";

export function UsageCoverage({ totals }: { totals: UsageTotals }) {
  const coverage = tokenCoverage(totals);
  return (
    <span
      className={coverage.incomplete ? "text-slate-300" : "text-slate-400"}
      title={coverage.detail}
    >
      {coverage.label}
    </span>
  );
}

export function UsageCosts({
  costs,
  selectedCurrency,
  basis,
  unknownCostCount = 0,
  pricing,
}: {
  costs: readonly { amount: string; currency: string; basis: string }[];
  selectedCurrency?: string | undefined;
  basis?: string | undefined;
  unknownCostCount?: number | undefined;
  /** Proven reason why every call in this bucket has no per-call price. */
  pricing?: UsagePricing;
}) {
  const values = selectedCosts(costs, selectedCurrency, basis);
  // A reported amount in any currency or basis wins over the pricing label.
  if (!costs.length && pricing)
    return pricing === "free_model" ? (
      <span
        className="text-slate-200"
        title="OpenRouter free variant: no per-token charge"
      >
        Free model
      </span>
    ) : (
      <span
        className="text-slate-200"
        title="Billed by a flat subscription or coding plan; calls have no per-call price, but they count against the plan's limits"
      >
        Included in subscription
      </span>
    );
  if (!costs.length)
    return (
      <span
        className="text-slate-400"
        title="No cost was reported or estimated for these calls. Missing cost does not mean zero cost."
      >
        {NOT_REPORTED}
      </span>
    );
  return (
    <div>
      {values.length ? (
        <div className="space-y-1">
          {values.map((cost) => (
            <p
              key={JSON.stringify([cost.currency, cost.basis])}
              className="break-words"
              title={costLabel(cost)}
            >
              <span className="font-medium text-slate-100">
                {cost.amount} {cost.currency}
              </span>{" "}
              <span
                className={
                  cost.basis === "estimated"
                    ? "font-medium text-amber-300"
                    : "font-medium text-cyan-200"
                }
              >
                {valuationLabel(cost.basis)}
              </span>
            </p>
          ))}
        </div>
      ) : (
        <span>{currencyCostsLabel(costs, selectedCurrency, basis)}</span>
      )}
      {unknownCostCount > 0 && !pricing ? (
        <p className="mt-1 text-xs text-slate-400">
          {missingCostLabel(unknownCostCount)}
        </p>
      ) : null}
    </div>
  );
}

export function CompactValues({
  label,
  values,
}: {
  label: string;
  values: string[];
}) {
  const first = values[0] ?? NOT_REPORTED;
  if (values.length <= 1 && first.length <= 56)
    return (
      <p className="break-words text-xs text-slate-400">
        {label}: {first}
      </p>
    );
  return (
    <details className="text-xs text-slate-400">
      <summary className="min-h-9 cursor-pointer py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300">
        <span>
          {label}: {shortIdentity(first, 48)}
          {values.length > 1 ? ` +${values.length - 1}` : ""}
          {values.includes(NOT_REPORTED) && first !== NOT_REPORTED
            ? " · some not reported"
            : ""}
        </span>
      </summary>
      <div className="space-y-1 pb-2">
        {values.map((value) => (
          <p key={value} className="break-all">
            {value}
          </p>
        ))}
      </div>
    </details>
  );
}
