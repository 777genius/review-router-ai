"use client";

import * as Tooltip from "@radix-ui/react-tooltip";
import { ListChecks } from "lucide-react";
import { accountsCopy } from "../../../../public";
import { dashboardSectionHref } from "../../../../../dashboard-navigation/public";

/**
 * A usable connection is picked for reviews in Review providers. Review
 * settings only shows the current default, so links never stop there.
 */
export function ChooseForReviewsLink({
  workspaceId,
  compact = false,
}: {
  workspaceId: string | undefined;
  compact?: boolean;
}): React.ReactElement {
  if (compact) {
    return (
      <Tooltip.Provider delayDuration={180}>
        <Tooltip.Root>
          <Tooltip.Trigger asChild>
            <a
              aria-label={accountsCopy.chooseForReviews}
              className="inline-flex size-10 items-center justify-center rounded-lg text-cyan-100 hover:bg-cyan-300/[0.06] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300/70"
              href={dashboardSectionHref("providers", workspaceId)}
            >
              <ListChecks aria-hidden="true" className="size-4" />
            </a>
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content
              sideOffset={8}
              className="z-[80] rounded-lg border border-cyan-200/20 bg-[var(--rr-surface-menu)] px-3 py-2 text-xs text-slate-200 shadow-lg"
            >
              {accountsCopy.chooseForReviews}
            </Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      </Tooltip.Provider>
    );
  }
  return (
    <a
      className="text-sm text-cyan-200 underline"
      href={dashboardSectionHref("providers", workspaceId)}
    >
      {accountsCopy.chooseForReviews}
    </a>
  );
}
