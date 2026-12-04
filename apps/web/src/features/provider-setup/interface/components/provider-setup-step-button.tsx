"use client";

import type { ReactNode } from "react";

/** One of the dialog's two steps; the current one carries `aria-current`. */
export function StepButton({
  current,
  disabled = false,
  onSelect,
  children,
}: {
  readonly current: boolean;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
  readonly children: ReactNode;
}): React.ReactElement {
  return (
    <button
      type="button"
      aria-current={current ? "step" : undefined}
      disabled={disabled}
      onClick={onSelect}
      className={[
        "rounded-lg px-3 py-1.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60",
        current
          ? "bg-cyan-300/[0.12] text-cyan-50"
          : "text-slate-400 hover:text-cyan-50",
      ].join(" ")}
    >
      {children}
    </button>
  );
}
