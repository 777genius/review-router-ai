import type { ComponentProps } from "react";
import { LogoMark } from "../../../site-identity/interface/components/logo-mark";
import { HeaderProfileMenu } from "./header-profile-menu";
import { CompactPrimaryNav, MobilePrimaryNav, PrimaryNav } from "./primary-nav";
import { ThemeToggle } from "./theme-toggle";

type SiteHeaderProps = {
  readonly profile: { readonly signedIn: boolean } & ComponentProps<
    typeof HeaderProfileMenu
  >;
};

export function SiteHeader({ profile }: SiteHeaderProps): React.ReactElement {
  const headerProfileMenuProps = {
    login: profile.login,
    avatarUrl: profile.avatarUrl,
    provider: profile.provider,
  } satisfies ComponentProps<typeof HeaderProfileMenu>;

  return (
    <header
      data-global-header
      className="sticky top-0 z-40 border-b border-cyan-300/[0.1] bg-[var(--rr-header-bg)] shadow-[0_18px_60px_-42px_rgba(0,240,255,0.7)] backdrop-blur-xl"
    >
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-cyan-200/55 to-transparent"
      />
      <div className="mx-auto grid min-h-16 w-full min-w-0 max-w-7xl grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 sm:px-6 lg:min-h-14 lg:grid-cols-[minmax(220px,auto)_minmax(0,1fr)_auto] lg:py-1">
        <a
          href="/"
          className="group flex min-w-0 items-center gap-2.5 rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
        >
          <LogoMark
            size="xs"
            className="shadow-[0_0_26px_-10px_rgba(0,240,255,0.85)]"
          />
          <span className="min-w-0">
            <span className="block truncate font-mono text-sm font-semibold tracking-[0.12em] text-cyan-50 sm:text-[0.95rem] sm:tracking-[0.14em]">
              ReviewRouter
            </span>
            <span className="hidden text-[0.68rem] leading-4 text-slate-500 sm:block">
              Private AI review control plane
            </span>
          </span>
        </a>
        <div className="relative hidden min-w-0 lg:block lg:justify-self-center">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 hidden h-px w-[min(38rem,52vw)] -translate-x-1/2 bg-gradient-to-r from-transparent via-cyan-300/15 to-transparent lg:block"
          />
          <PrimaryNav signedIn={profile.signedIn} />
        </div>
        <div className="flex min-w-0 items-center justify-end gap-2 lg:justify-end">
          <ThemeToggle />
          <div className="hidden lg:block">
            <HeaderProfileMenu {...headerProfileMenuProps} />
          </div>
          <MobilePrimaryNav
            signedIn={profile.signedIn}
            {...headerProfileMenuProps}
          />
        </div>
      </div>
      <CompactPrimaryNav signedIn={profile.signedIn} />
    </header>
  );
}
