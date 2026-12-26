"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { useRouter } from "next/navigation";

import { Tabs } from "@base-ui/react/tabs";
import * as Tooltip from "@radix-ui/react-tooltip";
import { SelectField } from "@reviewrouter/ui";
import {
  Activity,
  Brain,
  BookOpen,
  ChartColumnIncreasing,
  FolderTree,
  Gauge,
  Layers,
  Plug,
  Settings,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  UserRound,
  createLucideIcon,
  type LucideIcon,
} from "lucide-react";
import { useNavigationFeedback } from "../../../site-chrome/ui";
import { dashboardClientNavigationHref } from "../../application/dashboard-section";
import "./section-icon-motion.css";

// Lucide's "history" draws both hands as one path; they have to turn separately.
const HistoryClock = createLucideIcon("history-clock", [
  [
    "path",
    {
      d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8",
      key: "ring",
    },
  ],
  ["path", { d: "M3 3v5h5", key: "arrow" }],
  ["path", { d: "M12 12V7", key: "minute-hand" }],
  ["path", { d: "M12 12l4 2", key: "hour-hand" }],
]);

const dashboardSectionIcons: Record<string, LucideIcon> = {
  repositories: FolderTree,
  reviews: HistoryClock,
  statistics: ChartColumnIncreasing,
  usage: Gauge,
  other: SlidersHorizontal,
  skills: BookOpen,
  "context-tools": Plug,
  memory: Brain,
  setup: Settings2,
  providers: Layers,
  policy: Settings,
  diagnostics: Activity,
  account: UserRound,
  security: ShieldCheck,
};

export type DashboardSectionTabItem = {
  readonly section: string;
  readonly label: string;
  readonly description: string;
  readonly href: string;
};

export function ProvidersHubNav({
  selectedSection,
  providersHref,
  connectionsHref,
}: {
  readonly selectedSection: "providers" | "setup";
  readonly providersHref: string;
  readonly connectionsHref: string;
}): React.ReactElement {
  const { startNavigation } = useNavigationFeedback();
  return (
    <nav
      aria-label="Providers"
      className="flex gap-1 border-b border-cyan-200/15"
    >
      {[
        {
          section: "providers",
          label: "Review providers",
          href: providersHref,
        },
        { section: "setup", label: "Connections", href: connectionsHref },
      ].map((item) => {
        const href = dashboardClientNavigationHref(item.href);
        const active = selectedSection === item.section;
        return (
          <Link
            key={item.section}
            href={href}
            scroll={false}
            data-navigation-feedback="ignore"
            onNavigate={() => startNavigation(href)}
            aria-current={active ? "page" : undefined}
            className={[
              "-mb-px min-h-11 border-b-2 px-3 py-2 text-sm font-semibold transition-colors",
              active
                ? "border-cyan-300 text-cyan-50"
                : "border-transparent text-slate-400 hover:border-cyan-200/30 hover:text-cyan-100",
            ].join(" ")}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function DashboardSectionIcon({
  section,
  className = "h-4 w-4 shrink-0 text-current opacity-80",
}: {
  readonly section: string;
  readonly className?: string;
}): React.ReactElement {
  const Icon = dashboardSectionIcons[section] ?? Settings2;
  return (
    <Icon
      aria-hidden="true"
      data-section-icon={section}
      className={className}
    />
  );
}

/** The section menu on narrow screens: the same items as a dropdown. */
export function DashboardSectionCompactNav({
  items,
  selectedSection,
  label = "Dashboard sections",
}: {
  readonly items: readonly DashboardSectionTabItem[];
  readonly selectedSection: string;
  readonly label?: string;
}): React.ReactElement {
  const router = useRouter();
  const { startNavigation } = useNavigationFeedback();
  return (
    <nav
      id="dashboard-compact-nav"
      aria-label={label}
      className="z-20 bg-[var(--rr-header-bg)] py-1 backdrop-blur-xl lg:hidden"
    >
      <SelectField
        label={label}
        labelClassName="sr-only"
        className="gap-0"
        popupClassName="max-h-[min(32rem,var(--available-height))]"
        value={selectedSection}
        placeholder={label}
        options={items.map((item) => ({
          value: item.section,
          label: item.label,
          description: item.description,
          icon: <DashboardSectionIcon section={item.section} />,
        }))}
        onValueChange={(section) => {
          const item = items.find((entry) => entry.section === section);
          if (!item) return;
          const href = dashboardClientNavigationHref(item.href);
          startNavigation(href);
          router.push(href, { scroll: false });
        }}
      />
    </nav>
  );
}

export function DashboardSectionTabs({
  items,
  selectedSection,
  label = "Dashboard sections",
}: {
  readonly items: readonly DashboardSectionTabItem[];
  readonly selectedSection: string;
  readonly label?: string;
}): React.ReactElement {
  const { startNavigation } = useNavigationFeedback();
  return (
    // Only a deliberate rest of the pointer asks for the description, on every
    // item: no skipping the delay while moving down the menu.
    <Tooltip.Provider
      delayDuration={1000}
      skipDelayDuration={0}
      disableHoverableContent
    >
      <Tabs.Root value={selectedSection} orientation="vertical">
        <Tabs.List
          aria-label={label}
          activateOnFocus
          className="grid gap-1 border-l border-cyan-200/15 pl-3"
        >
          {items.map((item) => {
            const href = dashboardClientNavigationHref(item.href);
            return (
              // The trigger goes inside `render`: around the tab it would turn
              // the state-dependent className into a string.
              <Tooltip.Root key={item.section}>
                <Tabs.Tab
                  value={item.section}
                  nativeButton={false}
                  // A function, so the tab's own props and content reach the
                  // link while the trigger wraps the link itself.
                  render={(props) => (
                    <Tooltip.Trigger asChild>
                      <Link
                        // Base UI types these as generic element props.
                        {...(props as Omit<
                          ComponentProps<typeof Link>,
                          "href"
                        >)}
                        href={href}
                        scroll={false}
                        data-navigation-feedback="ignore"
                        onNavigate={() => startNavigation(href)}
                        aria-current={
                          selectedSection === item.section ? "page" : undefined
                        }
                      />
                    </Tooltip.Trigger>
                  )}
                  className={({ active }) =>
                    [
                      "rr-section-nav-item group relative -ml-[calc(0.75rem+1px)] grid min-h-10 content-center rounded-r-lg border-l-2 px-4 py-2 text-left transition duration-200 ease-out hover:saturate-125 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200",
                      active
                        ? "border-cyan-200 bg-cyan-300/[0.1] text-cyan-50"
                        : "border-transparent text-slate-300 hover:border-cyan-300/35 hover:bg-cyan-300/[0.045] hover:text-cyan-50",
                    ].join(" ")
                  }
                >
                  <span className="flex items-center gap-3">
                    <DashboardSectionIcon section={item.section} />
                    <span className="min-w-0 font-mono text-[0.68rem] font-semibold uppercase tracking-[0.16em]">
                      {item.label}
                    </span>
                    {/* Read by screen readers; sighted users get the tooltip. */}
                    <span className="sr-only">{item.description}</span>
                  </span>
                </Tabs.Tab>
                <Tooltip.Portal>
                  <Tooltip.Content
                    side="right"
                    sideOffset={8}
                    collisionPadding={12}
                    className="z-[80] max-w-72 rounded-lg border border-cyan-200/20 bg-[var(--rr-surface-menu)] px-3 py-2 text-xs font-medium leading-5 text-slate-200 shadow-[var(--rr-shadow-elevated)]"
                  >
                    {item.description}
                    <Tooltip.Arrow className="fill-[var(--rr-surface-menu)]" />
                  </Tooltip.Content>
                </Tooltip.Portal>
              </Tooltip.Root>
            );
          })}
        </Tabs.List>
      </Tabs.Root>
    </Tooltip.Provider>
  );
}
