"use client";

import { createContext, useContext, type ReactNode } from "react";

const columns = [
  ["Account", "w-[22%]"],
  ["Status", "w-[15%]"],
  ["Account details", "w-[19%]"],
  ["Usage and limits", "w-[16%]"],
  ["Workspace access", "w-[15%]"],
  ["Actions", "w-[13%]"],
] as const;

const SharedViewport = createContext(false);

export function ConnectionsTableViewport({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="min-w-0 max-w-full overflow-x-auto rounded-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-200"
    >
      <SharedViewport.Provider value>{children}</SharedViewport.Provider>
    </div>
  );
}

export function ConnectionsTable({
  label,
  hideDuplicateHeading,
  children,
}: {
  readonly label: string;
  readonly hideDuplicateHeading?: boolean;
  readonly children: ReactNode;
}) {
  const insideViewport = useContext(SharedViewport);
  const showHeading = !insideViewport || !hideDuplicateHeading;
  const table = (
    <table className="w-full min-w-[60rem] table-fixed text-left text-sm">
      <caption className="sr-only">{label}</caption>
      {/* Column widths stay aligned even when the preceding table supplies
          the visible headings for the common scroll area. */}
      <colgroup>
        {columns.map(([heading, width]) => (
          <col key={heading} className={width} />
        ))}
      </colgroup>
      <thead
        className={
          showHeading
            ? "border-y border-cyan-200/15 bg-[var(--rr-surface-panel)] text-xs font-semibold text-slate-400"
            : "sr-only"
        }
      >
        <tr>
          {columns.map(([heading]) => (
            <th key={heading} scope="col" className="px-3 py-3">
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-cyan-200/10">{children}</tbody>
    </table>
  );
  return insideViewport ? (
    table
  ) : (
    <ConnectionsTableViewport label={label}>{table}</ConnectionsTableViewport>
  );
}

export function ConnectionTableRow({
  label,
  account,
  status,
  details,
  limits,
  access,
  actions,
}: {
  readonly label: string;
  readonly account: ReactNode;
  readonly status: ReactNode;
  readonly details?: ReactNode;
  readonly limits?: ReactNode;
  readonly access?: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <tr aria-label={label} className="align-top hover:bg-white/[0.025]">
      <th
        scope="row"
        className="px-3 py-3 font-normal [overflow-wrap:anywhere]"
      >
        {account}
      </th>
      <td className="space-y-2 px-3 py-3 text-slate-300">{status}</td>
      <td className="px-3 py-3">{details}</td>
      <td className="px-3 py-3">{limits}</td>
      <td className="px-3 py-3 text-slate-300 [overflow-wrap:anywhere]">
        {access}
      </td>
      <td className="px-3 py-3">
        <div className="flex flex-wrap items-start gap-1.5 [&_button]:max-w-full [&_button]:whitespace-normal">
          {actions}
        </div>
      </td>
    </tr>
  );
}
