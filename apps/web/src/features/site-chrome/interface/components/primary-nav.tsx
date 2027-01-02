"use client";

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  BookOpen,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Plug,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState, type CSSProperties } from "react";
import GooeyNav from "../../../../../vendor/react-bits/gooey-nav";
import { LinkButton } from "@reviewrouter/ui";
import { GitHubAccountAvatar } from "./github-account-avatar";
import { GitHubSignOutButton } from "../../../auth/ui";
import { sourceProviderName } from "../../../provider-catalog/ui";
import { isDashboardOperatorPreviewPath } from "../../application/dashboard-preview-path";
import { headerIconControlClass, softFocusClass } from "./header-control";

type PrimaryNavItem = {
  readonly href: string;
  readonly label: string;
  readonly activePath?: string;
};

const signedInPrimaryNav: readonly PrimaryNavItem[] = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/getting-started", label: "Guide" },
  { href: "/providers", label: "Providers" },
  { href: "/security", label: "Security" },
  { href: "/compare", activePath: "/compare", label: "Compare" },
] as const;

/** Mobile menu only: the header navigation stays text. */
const mobileNavIcons: Record<string, typeof Menu> = {
  "/dashboard": LayoutDashboard,
  "/getting-started": BookOpen,
  "/providers": Plug,
  "/security": ShieldCheck,
  "/compare": Scale,
};

const signedOutPrimaryNav = signedInPrimaryNav.filter(
  (item) => item.href !== "/dashboard",
);

export function PrimaryNav({
  signedIn,
}: {
  readonly signedIn: boolean;
}): React.ReactElement {
  const pathname = usePathname();
  const items =
    signedIn || isDashboardOperatorPreviewPath(pathname)
      ? signedInPrimaryNav
      : signedOutPrimaryNav;
  const theme = useGooeyTheme();
  // The clicked item takes the pill at once, until the route catches up.
  const [pending, setPending] = useState<{
    readonly index: number;
    readonly from: string | null;
  } | null>(null);
  const activeIndex =
    pending && pending.from === pathname
      ? pending.index
      : items.findIndex((item) =>
          isActivePath(pathname, item.activePath ?? item.href),
        );

  return (
    <GooeyNav
      ariaLabel="Primary navigation"
      className="rr-header-nav"
      items={[...items]}
      activeIndex={activeIndex}
      onChange={(index) => setPending({ index, from: pathname })}
      theme={theme.palette}
      // Idle and hovered items read like the Sign in control, not muted grey.
      style={
        {
          "--gn-ink": "var(--color-cyan-100)",
          "--gn-muted": "var(--color-cyan-100)",
        } as CSSProperties
      }
      color={theme.accent}
      size="md"
      particleCount={15}
      spread={20}
      animationTime={600}
      timeVariance={300}
      gooeyness={0.5}
      wobble={0.5}
      hoverEffect
      // No backing plate: the items sit on the header itself.
      frame={false}
    />
  );
}

/** The canvas needs real colour values: follow the theme switch. */
function useGooeyTheme(): {
  readonly palette: "dark" | "light";
  readonly accent: string;
} {
  const [theme, setTheme] = useState<{
    readonly palette: "dark" | "light";
    readonly accent: string;
  }>({ palette: "dark", accent: "" });
  useEffect(() => {
    const root = document.documentElement;
    const read = () =>
      setTheme({
        palette: root.dataset.theme === "light" ? "light" : "dark",
        accent: getComputedStyle(root)
          .getPropertyValue("--rr-color-cyan")
          .trim(),
      });
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

export function MobilePrimaryNav({
  signedIn,
  login,
  avatarUrl,
  provider,
}: {
  readonly signedIn: boolean;
  readonly login: string | null;
  readonly avatarUrl: string | null;
  readonly provider: "github" | "gitlab" | null;
}): React.ReactElement {
  const pathname = usePathname();
  const items =
    signedIn || isDashboardOperatorPreviewPath(pathname)
      ? signedInPrimaryNav
      : signedOutPrimaryNav;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label="Open navigation menu"
          className={`${headerIconControlClass} lg:hidden`}
        >
          <Menu aria-hidden="true" className="size-4" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          aria-label="Mobile navigation"
          align="end"
          sideOffset={12}
          className="rr-menu-motion z-50 w-[min(23rem,calc(100vw-2rem))] rounded-2xl border border-cyan-200/15 bg-[var(--rr-surface-menu)] p-3 shadow-[var(--rr-shadow-elevated),0_0_60px_-42px_rgba(0,240,255,0.9)] backdrop-blur-2xl lg:hidden"
        >
          <MobileProfileBlock
            login={login}
            avatarUrl={avatarUrl}
            provider={provider}
            hideSignIn={isDashboardOperatorPreviewPath(pathname)}
          />
          <nav
            aria-label="Mobile primary navigation"
            className="mt-3 grid gap-1 border-t border-cyan-200/10 pt-3"
          >
            {items.map((item) => {
              const active = isActivePath(
                pathname,
                item.activePath ?? item.href,
              );

              const Icon = mobileNavIcons[item.href];

              return (
                <DropdownMenu.Item asChild key={item.href}>
                  <a
                    aria-current={active ? "page" : undefined}
                    href={item.href}
                    className={mobileNavLinkClass(active)}
                  >
                    {Icon ? (
                      <Icon aria-hidden="true" className="size-4" />
                    ) : null}
                    {item.label}
                  </a>
                </DropdownMenu.Item>
              );
            })}
          </nav>
          {login ? (
            <DropdownMenu.Item asChild>
              <GitHubSignOutButton
                variant="ghost"
                size="sm"
                className={`mt-3 w-full justify-start gap-3 rounded-xl border-0 px-3 font-mono text-xs uppercase tracking-[0.14em] text-cyan-100 hover:bg-cyan-300/[0.08] ${softFocusClass}`}
              >
                <LogOut aria-hidden="true" className="size-4" />
                Sign out
              </GitHubSignOutButton>
            </DropdownMenu.Item>
          ) : null}
          <DropdownMenu.Arrow className="fill-[var(--rr-surface-menu)]" />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function isActivePath(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  const path = href.split("#")[0] || "/";
  if (path === "/") return pathname === path;
  return pathname === path || pathname.startsWith(`${path}/`);
}

function mobileNavLinkClass(active: boolean): string {
  const base =
    "flex min-h-12 items-center gap-3 rounded-xl border px-[11px] py-2.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] transition focus-visible:bg-cyan-300/[0.12] focus-visible:outline-none";

  if (active) {
    return `${base} border-cyan-300/40 bg-cyan-300/[0.11] text-cyan-50 shadow-[inset_0_-1px_0_rgba(103,232,249,0.28)]`;
  }

  return `${base} border-transparent text-slate-300 hover:border-cyan-200/20 hover:bg-cyan-300/[0.055] hover:text-cyan-100`;
}

function MobileProfileBlock({
  login,
  avatarUrl,
  provider,
  hideSignIn = false,
}: {
  readonly login: string | null;
  readonly avatarUrl: string | null;
  readonly provider: "github" | "gitlab" | null;
  readonly hideSignIn?: boolean;
}): React.ReactElement | null {
  if (!login) {
    if (hideSignIn) return null;
    return (
      <DropdownMenu.Item asChild>
        <LinkButton
          href="/auth/signin?callbackUrl=%2Fdashboard"
          variant="ghost"
          size="sm"
          className="w-full justify-center rounded-xl border border-cyan-200/20 bg-white/[0.035] font-mono text-[0.68rem] uppercase tracking-[0.14em] text-cyan-100"
        >
          <LogIn aria-hidden="true" className="size-4" />
          Sign in
        </LinkButton>
      </DropdownMenu.Item>
    );
  }

  return (
    <div className="flex items-center gap-3 px-3 py-1">
      {avatarUrl ? (
        <GitHubAccountAvatar
          avatarUrl={avatarUrl}
          login={login}
          size="profile"
          altText={`${login} ${provider ? providerLabel(provider) : "source"} avatar`}
        />
      ) : (
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-2xl border border-cyan-200/15 bg-cyan-300/[0.08] font-mono text-xs font-bold uppercase text-cyan-100 shadow-[0_0_24px_rgba(0,240,255,0.12)]">
          {login.slice(0, 1)}
        </span>
      )}
      <div className="min-w-0">
        <p className="font-mono text-[0.62rem] font-semibold uppercase tracking-[0.16em] text-slate-500">
          Signed in{provider ? ` with ${providerLabel(provider)}` : ""}
        </p>
        <p className="truncate text-sm font-semibold text-cyan-50">{login}</p>
      </div>
    </div>
  );
}

function providerLabel(provider: "github" | "gitlab"): string {
  return sourceProviderName(provider);
}
