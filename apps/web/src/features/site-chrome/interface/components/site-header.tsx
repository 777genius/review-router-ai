import type { ComponentProps } from "react";
import { LogoMark } from "../../../site-identity/ui";
import { reviewRouterSourceCodeUrl } from "../../../site-identity/public";
import { headerIconControlClass } from "./header-control";
import { HeaderProfileMenu } from "./header-profile-menu";
import { MobilePrimaryNav, PrimaryNav } from "./primary-nav";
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
        <div className="-my-1 hidden min-w-0 lg:block lg:justify-self-center">
          <PrimaryNav signedIn={profile.signedIn} />
        </div>
        <div className="flex min-w-0 items-center justify-end gap-2 lg:justify-end">
          <a
            href={reviewRouterSourceCodeUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Source code on GitHub"
            // The narrowest phones keep the full product name instead.
            className={`${headerIconControlClass} max-[359px]:hidden`}
          >
            <GitHubMark />
          </a>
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
    </header>
  );
}

/** GitHub's mark (Octicons, MIT); lucide has no brand icons. */
function GitHubMark(): React.ReactElement {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="currentColor"
      className="size-4"
    >
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}
