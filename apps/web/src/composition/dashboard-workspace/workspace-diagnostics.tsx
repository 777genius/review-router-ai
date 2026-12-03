export function outboxFailureHeadline(lastErrorCode: string | null): string {
  switch (lastErrorCode) {
    case "handler_error":
      return "Background processing failed — open for the captured error.";
    case "unsupported_event_version":
      return "No handler is registered for this event version.";
    case "processing_stale":
      return "A previous processing attempt timed out and was requeued.";
    default:
      return "Technical details";
  }
}

export function SupportMetric({
  label,
  value,
  hint,
}: {
  readonly label: string;
  readonly value: string;
  readonly hint: string;
}): React.ReactElement {
  return (
    <div className="rounded-lg border border-fuchsia-200/10 bg-slate-950/70 p-3">
      <p className="text-xs uppercase tracking-[0.16em] text-fuchsia-100">
        {label}
      </p>
      <p className="mt-2 text-lg font-semibold text-cyan-50">{value}</p>
      <p className="mt-1 text-xs text-slate-400">{hint}</p>
    </div>
  );
}
