export function Kpi({
  label,
  value,
  exact,
  description,
}: {
  label: string;
  value: string;
  exact: string;
  description: string;
}) {
  return (
    <div className="min-w-0 border-l border-slate-600/60 pl-4 sm:pl-5">
      <dt className="text-sm font-medium text-slate-200">{label}</dt>
      <dd
        className="mt-2 text-3xl font-semibold tabular-nums tracking-tight text-slate-50"
        title={exact}
        aria-label={exact}
      >
        {value}
      </dd>
      <p className="mt-1 text-xs text-slate-500">{description}</p>
    </div>
  );
}
