import { GitBranch, LifeBuoy, Mail, ShieldCheck } from "lucide-react";
import {
  reviewRouterContactEmail,
  reviewRouterContactMailto,
  reviewRouterGitHubRepoUrl,
} from "../../../site-identity/application/public-urls";
import { LogoMark } from "../../../site-identity/interface/components/logo-mark";
import { DashboardAwareFooter } from "./dashboard-aware-footer";

const footerResourceLinks = [
  { href: "/support", label: "Support" },
  { href: "/compare", label: "Compare" },
  { href: "/fair-use", label: "Fair use" },
] as const;

const footerLegalLinks = [
  { href: "/refund-policy", label: "Refund policy" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/disconnect", label: "Disconnect" },
] as const;

export function SiteFooter(): React.ReactElement {
  return (
    <DashboardAwareFooter>
      <footer className="site-footer relative isolate overflow-hidden border-t border-cyan-200/10 bg-[var(--rr-footer-bg)]">
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-200/45 to-transparent"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-[linear-gradient(var(--rr-page-grid)_1px,transparent_1px),linear-gradient(90deg,var(--rr-page-grid)_1px,transparent_1px),linear-gradient(180deg,var(--rr-surface-panel-muted),var(--rr-surface-card-strong))] bg-[size:56px_56px,56px_56px,auto]"
        />
        <div className="site-footer__main mx-auto grid w-full max-w-6xl gap-8 px-4 py-10 text-sm text-slate-400 sm:px-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(360px,0.9fr)] lg:items-start">
          <div className="max-w-2xl">
            <a href="/" className="inline-flex min-w-0 items-center gap-3">
              <LogoMark size="sm" />
              <span className="min-w-0">
                <span className="block font-mono text-sm font-semibold tracking-[0.18em] text-cyan-100">
                  ReviewRouter
                </span>
                <span className="block text-xs text-slate-500">
                  Metadata control plane for CI-native AI review
                </span>
              </span>
            </a>
            <p className="mt-5 max-w-xl text-base leading-7 text-slate-300">
              Open-source setup, routing, health, and audit for AI code review.
              Source code, provider credentials, and PR diffs stay in customer
              GitHub Actions by default.
            </p>
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <a
                className="group inline-flex min-h-12 min-w-0 items-center gap-3 rounded-lg border border-cyan-200/10 bg-white/[0.03] px-4 text-cyan-50 transition hover:border-cyan-200/30 hover:bg-cyan-200/[0.07]"
                href={reviewRouterGitHubRepoUrl}
                rel="noreferrer noopener"
                target="_blank"
              >
                <GitBranch
                  aria-hidden="true"
                  className="size-4 shrink-0 text-cyan-200"
                />
                <span className="truncate">GitHub repository</span>
              </a>
              <a
                className="group inline-flex min-h-12 min-w-0 items-center gap-3 rounded-lg border border-cyan-200/10 bg-white/[0.03] px-4 text-cyan-50 transition hover:border-cyan-200/30 hover:bg-cyan-200/[0.07]"
                href={reviewRouterContactMailto}
              >
                <Mail
                  aria-hidden="true"
                  className="size-4 shrink-0 text-cyan-200"
                />
                <span className="truncate">{reviewRouterContactEmail}</span>
              </a>
            </div>
          </div>
          <div className="grid gap-6 sm:grid-cols-2 lg:justify-self-end">
            <nav aria-label="Footer resources">
              <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                Product
              </h2>
              <ul className="mt-3 grid gap-1">
                {footerResourceLinks.map((link) => (
                  <li key={link.href}>
                    <a
                      className="inline-flex min-h-11 items-center rounded-lg px-2 text-cyan-100 transition hover:bg-cyan-300/[0.07] hover:text-white"
                      href={link.href}
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            <nav aria-label="Footer legal">
              <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                Trust
              </h2>
              <ul className="mt-3 grid gap-1">
                {footerLegalLinks.map((link) => (
                  <li key={link.href}>
                    <a
                      className="inline-flex min-h-11 items-center rounded-lg px-2 text-cyan-100 transition hover:bg-cyan-300/[0.07] hover:text-white"
                      href={link.href}
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="border-t border-cyan-200/10 pt-5 sm:col-span-2">
              <div className="inline-flex min-w-0 items-start gap-3 rounded-lg bg-cyan-300/[0.05] px-4 py-3 text-slate-300">
                <ShieldCheck
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-lime-300"
                />
                <p className="min-w-0 leading-6">
                  <span className="font-medium text-cyan-50">
                    No code custody by default.
                  </span>{" "}
                  Review execution remains in your GitHub Actions boundary.
                </p>
              </div>
            </div>
          </div>
        </div>
        <div className="site-footer__bottom mx-auto flex w-full max-w-6xl flex-col gap-3 border-t border-cyan-200/10 px-4 py-5 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>© 2026 ReviewRouter. Built for repository-owned CI.</p>
          <a
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-cyan-100 transition hover:bg-cyan-300/[0.07] hover:text-white"
            href="/support"
          >
            <LifeBuoy aria-hidden="true" className="size-4" />
            Need help with setup?
          </a>
        </div>
      </footer>
    </DashboardAwareFooter>
  );
}
