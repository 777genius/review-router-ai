import type { ReactNode } from "react";
import { DashboardCollapsibleShell } from "../../../dashboard-shell/ui";
import type { AccountSection } from "../../application/account-sections";
import { AccountNavigation } from "./account-navigation";

export function AccountShell({
  sections,
  children,
}: {
  readonly sections: readonly AccountSection[];
  readonly children: ReactNode;
}): React.ReactElement {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 md:py-10">
      <header className="space-y-2">
        <p className="font-mono text-xs font-semibold uppercase tracking-[0.22em] text-cyan-300">
          Settings ///
        </p>
        <h1 className="text-3xl font-semibold tracking-tight text-cyan-50">
          Account
        </h1>
      </header>
      <DashboardCollapsibleShell
        nav={<AccountNavigation sections={sections} />}
      >
        <div className="min-w-0 max-w-3xl space-y-8 lg:pl-4">{children}</div>
      </DashboardCollapsibleShell>
    </main>
  );
}
