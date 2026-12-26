"use client";

import Link from "next/link";

import { Tabs } from "@base-ui/react/tabs";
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

export function DashboardSectionCompactNav({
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
    <nav
      id="dashboard-compact-nav"
      aria-label={label}
      className="z-20 flex gap-1 overflow-x-auto overflow-y-hidden bg-[var(--rr-header-bg)] py-1 backdrop-blur-xl lg:hidden"
    >
      {items.map((item) => {
        const active = selectedSection === item.section;
        const href = dashboardClientNavigationHref(item.href);
        return (
          <Link
            key={item.section}
            href={href}
            scroll={false}
            data-navigation-feedback="ignore"
            onNavigate={() => startNavigation(href)}
            aria-current={active ? "page" : undefined}
            className={[
              "rr-section-nav-item inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-3 py-1.5 font-mono text-[0.68rem] font-semibold uppercase tracking-[0.16em] transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300",
              active
                ? "border-cyan-300/45 bg-cyan-300/[0.11] text-cyan-50"
                : "border-transparent text-slate-300 hover:border-cyan-200/20 hover:bg-cyan-300/[0.055] hover:text-cyan-100",
            ].join(" ")}
          >
            <DashboardSectionIcon
              section={item.section}
              className="h-3.5 w-3.5 shrink-0 text-current opacity-80"
            />
            {item.label}
          </Link>
        );
      })}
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
    <Tabs.Root value={selectedSection} orientation="vertical">
      <Tabs.List
        aria-label={label}
        activateOnFocus
        className="grid gap-1 border-l border-cyan-200/15 pl-3"
      >
        {items.map((item) => {
          const href = dashboardClientNavigationHref(item.href);
          return (
            <Tabs.Tab
              key={item.section}
              value={item.section}
              nativeButton={false}
              render={
                <Link
                  href={href}
                  scroll={false}
                  data-navigation-feedback="ignore"
                  onNavigate={() => startNavigation(href)}
                  aria-current={
                    selectedSection === item.section ? "page" : undefined
                  }
                />
              }
              className={({ active }) =>
                [
                  "rr-section-nav-item group relative -ml-[calc(0.75rem+1px)] grid min-h-12 content-center border-l-2 px-4 py-1.5 text-left transition duration-200 ease-out hover:saturate-125 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200",
                  active
                    ? "border-cyan-200 text-cyan-50"
                    : "border-transparent text-slate-300 hover:border-cyan-300/35 hover:text-cyan-50",
                ].join(" ")
              }
            >
              <span className="flex items-start gap-3">
                <DashboardSectionIcon
                  section={item.section}
                  className="mt-0.5 h-4 w-4 shrink-0 text-current opacity-80"
                />
                <span className="grid min-w-0">
                  <span className="font-mono text-[0.68rem] font-semibold uppercase tracking-[0.16em]">
                    {item.label}
                  </span>
                  {
                    <span className="mt-0.5 overflow-hidden text-[0.7rem] leading-4 text-slate-500 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100 [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] group-hover:text-slate-300 group-data-[active]:text-cyan-100/80">
                      {item.description}
                    </span>
                  }
                </span>
              </span>
            </Tabs.Tab>
          );
        })}
      </Tabs.List>
    </Tabs.Root>
  );
}
