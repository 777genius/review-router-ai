"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useNavigationFeedback } from "../../../site-chrome/ui";
import { DashboardCollapsibleShell } from "./dashboard-collapsible-shell";
import { DashboardOnboardingProgress } from "../../../onboarding/ui";
import { ConnectedSources } from "./connected-sources";
import { DashboardSectionLoading } from "./dashboard-section-loading";
import { resolveDashboardSection } from "../../../dashboard-navigation/public";
import {
  DashboardSectionNav,
  WorkspaceSwitcher,
} from "../../../dashboard-navigation/ui";
import {
  dashboardWorkspaceUrlKey,
  selectDashboardWorkspace,
  type DashboardWorkspaceSummary,
} from "../../../source-connections/public";
import { buildPendingOrganizationInstallRequest } from "../../../source-connections/public";

const DashboardShellContext = createContext<
  ((workspaces: readonly DashboardWorkspaceSummary[]) => void) | null
>(null);

/** Refresh the persistent layout's summaries after discovery or a server action. */
export function DashboardShellSnapshot({
  workspaces,
}: {
  readonly workspaces: readonly DashboardWorkspaceSummary[];
}): null {
  const update = useContext(DashboardShellContext);
  useEffect(() => {
    update?.(workspaces);
  }, [update, workspaces]);
  return null;
}

export function DashboardShell({
  children,
  workspaces: initialWorkspaces,
  appInstallUrl,
  fallbackUser,
}: {
  readonly children: ReactNode;
  readonly workspaces: readonly DashboardWorkspaceSummary[];
  readonly appInstallUrl: string | null;
  readonly fallbackUser: {
    readonly githubLogin: string | null;
    readonly githubAvatarUrl: string | null;
  };
}): React.ReactElement {
  const [workspaces, setWorkspaces] = useState(initialWorkspaces);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { isPending, target } = useNavigationFeedback();
  const params = firstValueParams(searchParams);
  const currentSection = dashboardSection(pathname, params);
  const currentWorkspace =
    workspaces.length > 0
      ? selectDashboardWorkspace(
          workspaces,
          dashboardWorkspaceParam(pathname, params),
          params.installation_id ?? "",
        )
      : null;
  const pendingParams =
    isPending && target && isDashboardPath(target.pathname)
      ? firstValueParams(new URLSearchParams(target.search))
      : null;
  const pendingSection = pendingParams
    ? dashboardSection(target?.pathname ?? pathname, pendingParams)
    : null;
  const pendingWorkspace =
    pendingParams && workspaces.length > 0
      ? selectDashboardWorkspace(
          workspaces,
          dashboardWorkspaceParam(target?.pathname ?? pathname, pendingParams),
          pendingParams.installation_id ?? "",
        )
      : null;
  const isDashboardContentPending = Boolean(
    pendingParams &&
    pendingSection &&
    pendingWorkspace &&
    (pendingSection !== currentSection ||
      pendingWorkspace.workspace.id !== currentWorkspace?.workspace.id),
  );
  const displayedParams =
    isDashboardContentPending && pendingParams ? pendingParams : params;
  const selectedSection = isDashboardContentPending
    ? (pendingSection ?? currentSection)
    : currentSection;
  const selectedWorkspace = isDashboardContentPending
    ? pendingWorkspace
    : currentWorkspace;
  const connectedSources = selectedWorkspace ? (
    <ConnectedSources summary={selectedWorkspace} />
  ) : null;

  return (
    <DashboardShellContext.Provider value={setWorkspaces}>
      {selectedWorkspace ? (
        <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-5 px-4 py-6 sm:px-6 md:py-10">
          <DashboardLayoutMetrics workspaceCount={workspaces.length} />
          <DashboardOnboardingProgress
            workspaceId={selectedWorkspace.workspace.id}
            workspaceKey={dashboardWorkspaceUrlKey(
              selectedWorkspace.workspace,
              workspaces,
            )}
          />
          <WorkspaceSwitcher
            part="intro"
            workspaces={workspaces}
            selectedWorkspaceId={selectedWorkspace.workspace.id}
            selectedSection={selectedSection}
            appInstallUrl={appInstallUrl}
            pendingOrganizationInstallRequest={buildPendingOrganizationInstallRequest(
              displayedParams,
            )}
            connectedSources={connectedSources}
            fallbackUser={fallbackUser}
          />
          <section id="dashboard-workspace" className="min-w-0">
            <WorkspaceSwitcher
              part="tabs"
              workspaces={workspaces}
              selectedWorkspaceId={selectedWorkspace.workspace.id}
              selectedSection={selectedSection}
              appInstallUrl={appInstallUrl}
              pendingOrganizationInstallRequest={buildPendingOrganizationInstallRequest(
                displayedParams,
              )}
              connectedSources={connectedSources}
              fallbackUser={fallbackUser}
            />
            <DashboardCollapsibleShell
              nav={
                <DashboardSectionNav
                  selectedSection={selectedSection}
                  workspaceId={selectedWorkspace.workspace.id}
                  workspaceKey={dashboardWorkspaceUrlKey(
                    selectedWorkspace.workspace,
                    workspaces,
                  )}
                />
              }
            >
              {isDashboardContentPending ? (
                <DashboardSectionLoading />
              ) : (
                children
              )}
            </DashboardCollapsibleShell>
          </section>
        </main>
      ) : (
        children
      )}
    </DashboardShellContext.Provider>
  );
}

function DashboardLayoutMetrics({
  workspaceCount,
}: {
  workspaceCount: number;
}): null {
  useEffect(() => {
    const root = document.documentElement;
    const header = document.querySelector<HTMLElement>("[data-global-header]");
    const workspaceBar = document.getElementById("dashboard-workspace-bar");
    const compactNav = document.getElementById("dashboard-compact-nav");
    const read = (element: HTMLElement | null) => {
      if (!element) return 0;
      // Sticky offsets are CSS layout pixels. Viewport rects include CSS zoom,
      // which would apply the scale twice when published back into CSS.
      // offsetHeight rounds to a whole pixel, which leaves a hairline gap
      // between the stuck header and the bar below it; the computed height
      // keeps the fractional part.
      const exact = Number.parseFloat(getComputedStyle(element).height);
      return Number.isFinite(exact) && exact > 0 ? exact : element.offsetHeight;
    };
    const previousPadding = root.style.scrollPaddingTop;
    const publish = () => {
      root.style.setProperty("--rr-header-height", `${read(header)}px`);
      root.style.setProperty(
        "--rr-workspace-bar-height",
        `${read(workspaceBar)}px`,
      );
      root.style.setProperty(
        "--rr-compact-nav-height",
        `${read(compactNav)}px`,
      );
      root.style.scrollPaddingTop = `${read(header)}px`;
      if (header && read(header) > 0)
        root.dataset.dashboardLayoutReady = "true";
    };
    publish();
    if (typeof ResizeObserver === "undefined")
      return () => {
        delete root.dataset.dashboardLayoutReady;
        root.style.removeProperty("--rr-header-height");
        root.style.removeProperty("--rr-workspace-bar-height");
        root.style.removeProperty("--rr-compact-nav-height");
        root.style.scrollPaddingTop = previousPadding;
      };
    const observer = new ResizeObserver(publish);
    for (const element of [header, workspaceBar, compactNav])
      if (element) observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.scrollPaddingTop = previousPadding;
      delete root.dataset.dashboardLayoutReady;
      root.style.removeProperty("--rr-header-height");
      root.style.removeProperty("--rr-workspace-bar-height");
      root.style.removeProperty("--rr-compact-nav-height");
    };
  }, [workspaceCount]);
  return null;
}

function firstValueParams(
  searchParams: URLSearchParams | Readonly<URLSearchParams>,
): Record<string, string> {
  const params: Record<string, string> = {};
  // Match the server's first-value semantics for repeated query parameters.
  searchParams.forEach((value, key) => {
    if (!(key in params)) params[key] = value;
  });
  return params;
}

function dashboardWorkspaceParam(
  pathname: string,
  params: Record<string, string>,
): string {
  return pathname === "/dashboard/context-tools"
    ? (params.workspaceId ?? params.workspace ?? "")
    : (params.workspace ?? "");
}

function dashboardSection(pathname: string, params: Record<string, string>) {
  if (pathname === "/dashboard/context-tools") return "context-tools" as const;
  return pathname === "/dashboard/setup"
    ? ("setup" as const)
    : resolveDashboardSection(params);
}

function isDashboardPath(pathname: string): boolean {
  return [
    "/dashboard",
    "/dashboard/setup",
    "/dashboard/context-tools",
  ].includes(pathname);
}
