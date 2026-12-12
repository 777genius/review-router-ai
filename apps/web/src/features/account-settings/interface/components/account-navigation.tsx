"use client";

import { usePathname } from "next/navigation";
import {
  DashboardSectionCompactNav,
  DashboardSectionTabs,
} from "../../../dashboard-navigation/ui";
import {
  resolveAccountSection,
  type AccountSection,
} from "../../application/account-sections";

/** The dashboard's section menu, reused: tabs on wide screens, chips below. */
export function AccountNavigation({
  sections,
}: {
  readonly sections: readonly AccountSection[];
}): React.ReactElement {
  const selected = resolveAccountSection(usePathname());
  return (
    <>
      <DashboardSectionCompactNav
        items={sections}
        selectedSection={selected}
        label="Account sections"
      />
      <div className="hidden lg:block">
        <DashboardSectionTabs
          items={sections}
          selectedSection={selected}
          label="Account sections"
        />
      </div>
    </>
  );
}
