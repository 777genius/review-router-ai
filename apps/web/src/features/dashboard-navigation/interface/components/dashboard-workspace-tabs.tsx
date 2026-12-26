"use client";

import Link from "next/link";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Tabs } from "@base-ui/react/tabs";
import { Plus } from "lucide-react";
import { SelectField } from "@reviewrouter/ui";
import { ConnectSourceDialog } from "../../../source-connections/ui";
import {
  GitHubAccountAvatar,
  useNavigationFeedback,
} from "../../../site-chrome/ui";
import { SourceProviderLogo } from "../../../provider-catalog/ui";
import { dashboardClientNavigationHref } from "../../application/dashboard-section";

export type DashboardWorkspaceTabItem = {
  readonly id: string;
  readonly label: string;
  readonly avatarUrl?: string | null;
  readonly repositoryCount?: number;
  readonly statusLabel?: string;
  /** Set for workspaces whose only sources are on GitLab. */
  readonly gitLabOnly?: boolean;
  readonly href: string;
};

export type DashboardPendingWorkspaceTabItem = {
  readonly id: string;
  readonly label: string;
  readonly avatarUrl?: string | null;
  readonly repositoryCount?: number;
  readonly href: string;
  readonly statusLabel: string;
};

const workspaceAvatarMotionClass =
  "transition-transform duration-200 motion-safe:group-hover:scale-110";

// Matches the workspace tabs: same height and type, a stripe on hover.
export const workspaceAddTabClass =
  "min-h-12 w-auto shrink-0 gap-2 rounded-none rounded-t-lg border-0 border-b-2 border-transparent bg-transparent px-3 text-sm font-semibold text-slate-300 hover:border-cyan-300/45 hover:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-200 [&_svg]:transition-transform [&_svg]:duration-300 motion-safe:hover:[&_svg]:rotate-90 motion-safe:focus-visible:[&_svg]:rotate-90";

export type DashboardAddWorkspace = {
  readonly appInstallUrl: string | null;
  readonly workspaceId: string;
  readonly connectedSources?: React.ReactNode;
};

const addWorkspaceValue = "__add-workspace";

export function DashboardWorkspaceTabs({
  items,
  selectedWorkspaceId,
  pendingInstallRequest,
  addWorkspace,
}: {
  readonly items: readonly DashboardWorkspaceTabItem[];
  readonly selectedWorkspaceId: string;
  readonly pendingInstallRequest?: DashboardPendingWorkspaceTabItem | null;
  readonly addWorkspace?: DashboardAddWorkspace;
}): React.ReactElement {
  const { startNavigation } = useNavigationFeedback();
  const [showPendingRequest, setShowPendingRequest] = useState(false);
  const activeLabels = useMemo(
    () => new Set(items.map((item) => item.label.toLowerCase())),
    [items],
  );
  const visibleItems =
    showPendingRequest &&
    pendingInstallRequest &&
    !activeLabels.has(pendingInstallRequest.label.toLowerCase())
      ? [...items, pendingInstallRequest]
      : items;

  // The row scrolls with a hidden scrollbar: keep the selected tab visible.
  const selectedTab = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    selectedTab.current?.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
    });
  }, [selectedWorkspaceId]);

  useEffect(() => {
    if (!pendingInstallRequest) return;
    if (!isLikelyGitHubRedirect()) return;
    if (activeLabels.has(pendingInstallRequest.label.toLowerCase())) return;

    const key = `reviewrouter:github-app-request-tab:${pendingInstallRequest.label}`;
    try {
      if (window.sessionStorage.getItem(key) === "1") return;
      window.sessionStorage.setItem(key, "1");
    } catch {
      // Storage can be blocked. Keep this page render ephemeral.
    }

    setShowPendingRequest(true);
  }, [activeLabels, pendingInstallRequest]);

  return (
    <>
      <CompactWorkspaceSelect
        items={visibleItems}
        selectedWorkspaceId={selectedWorkspaceId}
        addWorkspace={addWorkspace}
      />
      <div className="hidden items-stretch gap-2 lg:flex">
        <Tabs.Root
          value={selectedWorkspaceId}
          className="flex min-w-0 items-stretch overflow-x-auto overflow-y-hidden pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <Tabs.List
            aria-label="Workspace"
            activateOnFocus
            className="flex shrink-0 items-stretch gap-1 border-b border-white/[0.10]"
          >
            {visibleItems.map((item) => {
              const href = dashboardClientNavigationHref(item.href);
              return (
                <Tabs.Tab
                  key={item.id}
                  value={item.id}
                  nativeButton={false}
                  render={
                    <Link
                      ref={
                        selectedWorkspaceId === item.id
                          ? selectedTab
                          : undefined
                      }
                      href={href}
                      scroll={false}
                      data-navigation-feedback="ignore"
                      onNavigate={() => startNavigation(href)}
                      aria-current={
                        selectedWorkspaceId === item.id ? "page" : undefined
                      }
                    />
                  }
                  className={({ active }) =>
                    [
                      "group relative -mb-px inline-flex rounded-t-lg min-h-12 shrink-0 items-center gap-2 border-b-2 px-3 pb-2.5 pt-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-200",
                      active
                        ? "border-cyan-300/80 bg-cyan-300/[0.09] text-cyan-50"
                        : "border-transparent text-slate-300 hover:border-cyan-300/45",
                    ].join(" ")
                  }
                >
                  <WorkspaceIcon item={item} />
                  <span className="grid text-left">
                    <span className="leading-4">{item.label}</span>
                    <span
                      className={[
                        "font-mono text-[0.68rem] font-medium leading-3.5 group-data-[active]:text-cyan-100/80",
                        item.statusLabel
                          ? "text-amber-200/85"
                          : "text-slate-500",
                      ].join(" ")}
                    >
                      {item.statusLabel ??
                        repositoryCountLabel(item.repositoryCount ?? 0)}
                    </span>
                  </span>
                </Tabs.Tab>
              );
            })}
          </Tabs.List>
        </Tabs.Root>
        {/* Outside the scroll area, so a long list never cuts it off. */}
        {addWorkspace ? (
          <div className="flex shrink-0 items-stretch pb-1">
            <ConnectSourceDialog
              {...addWorkspace}
              triggerLabel="Add workspace"
              triggerVariant="ghost"
              triggerSize="sm"
              triggerClassName={workspaceAddTabClass}
            />
          </div>
        ) : null}
      </div>
    </>
  );
}

/** The same workspaces on narrow screens, as a dropdown. */
function CompactWorkspaceSelect({
  items,
  selectedWorkspaceId,
  addWorkspace,
}: {
  readonly items: readonly (
    | DashboardWorkspaceTabItem
    | DashboardPendingWorkspaceTabItem
  )[];
  readonly selectedWorkspaceId: string;
  readonly addWorkspace: DashboardAddWorkspace | undefined;
}): React.ReactElement {
  const router = useRouter();
  const { startNavigation } = useNavigationFeedback();
  const [connecting, setConnecting] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  return (
    <div ref={container} className="lg:hidden">
      <SelectField
        label="Workspace"
        labelClassName="sr-only"
        className="gap-0"
        popupClassName="max-h-[min(32rem,var(--available-height))]"
        value={selectedWorkspaceId}
        options={[
          ...items.map((item) => ({
            value: item.id,
            label: item.label,
            description: workspaceStatus(item),
            // The GitLab mark is smaller than an avatar: same box for both.
            icon: (
              <span className="grid h-7 w-7 place-items-center">
                <WorkspaceIcon item={item} />
              </span>
            ),
          })),
          ...(addWorkspace
            ? [
                {
                  value: addWorkspaceValue,
                  label: "Add workspace",
                  icon: <Plus aria-hidden="true" className="h-7 w-7 p-1.5" />,
                },
              ]
            : []),
        ]}
        onValueChange={(value) => {
          if (value === addWorkspaceValue) {
            setConnecting(true);
            return;
          }
          const item = items.find((entry) => entry.id === value);
          if (!item) return;
          const href = dashboardClientNavigationHref(item.href);
          startNavigation(href);
          router.push(href, { scroll: false });
        }}
      />
      {addWorkspace ? (
        <ConnectSourceDialog
          {...addWorkspace}
          controlled={{
            open: connecting,
            onOpenChange: setConnecting,
            finalFocus: () =>
              container.current?.querySelector('[role="combobox"]') ?? null,
          }}
        />
      ) : null}
    </div>
  );
}

function WorkspaceIcon({
  item,
}: {
  readonly item: DashboardWorkspaceTabItem | DashboardPendingWorkspaceTabItem;
}): React.ReactElement {
  return "gitLabOnly" in item && item.gitLabOnly ? (
    <SourceProviderLogo
      provider="gitlab"
      className={`h-4 w-4 ${workspaceAvatarMotionClass}`}
    />
  ) : (
    <GitHubAccountAvatar
      avatarUrl={item.avatarUrl}
      login={item.label}
      size="sm"
      className={workspaceAvatarMotionClass}
    />
  );
}

function workspaceStatus(
  item: DashboardWorkspaceTabItem | DashboardPendingWorkspaceTabItem,
): string {
  return item.statusLabel ?? repositoryCountLabel(item.repositoryCount ?? 0);
}

function repositoryCountLabel(count: number): string {
  return `${count} ${count === 1 ? "repo" : "repos"}`;
}

function isLikelyGitHubRedirect(): boolean {
  try {
    const referrer = new URL(document.referrer);
    return (
      referrer.hostname === "github.com" ||
      referrer.hostname.endsWith(".github.com")
    );
  } catch {
    return false;
  }
}
