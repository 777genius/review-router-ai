import type { ReactNode } from "react";

/** Heading block of one settings page: a title and what it is for. */
export function AccountPageHeader({
  title,
  description,
}: {
  readonly title: string;
  readonly description: string;
}): React.ReactElement {
  return (
    <header className="space-y-2">
      <h2 className="text-2xl font-semibold tracking-tight text-cyan-50">
        {title}
      </h2>
      <p className="max-w-prose text-sm leading-6 text-slate-300">
        {description}
      </p>
    </header>
  );
}

/** One setting: what it is, its current state and the action that changes it. */
export function AccountRow({
  id,
  title,
  badge,
  description,
  action,
  leading,
}: {
  readonly id?: string;
  readonly title: string;
  readonly badge?: ReactNode;
  readonly description: ReactNode;
  readonly action?: ReactNode;
  readonly leading?: ReactNode;
}): React.ReactElement {
  return (
    <li
      id={id}
      className="flex scroll-mt-24 flex-wrap items-center justify-between gap-x-6 gap-y-3 py-5 first:pt-0 last:pb-0"
    >
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-4">
        {leading}
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-cyan-50">{title}</h3>
            {badge}
          </div>
          <div className="text-sm leading-6 text-slate-300 [overflow-wrap:anywhere]">
            {description}
          </div>
        </div>
      </div>
      {action ? <div className="flex flex-wrap gap-2">{action}</div> : null}
    </li>
  );
}

export function AccountRows({
  children,
}: {
  readonly children: ReactNode;
}): React.ReactElement {
  return <ul className="divide-y divide-cyan-200/10">{children}</ul>;
}
