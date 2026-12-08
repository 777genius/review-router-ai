import { Badge, Card } from "@reviewrouter/ui";
import type { buildGitHubAppSetupNotice } from "../../../source-connections/server";
import {
  ConnectSourceDialog,
  GitHubAppInstallPermissionDialog,
} from "../../../source-connections/ui";
import { LoadingLinkButton } from "../../../site-chrome/ui";
import { buildSetupRefreshHref } from "../../application/setup-search-params";

export function GitHubAppInstallHandoffCard({
  notice,
}: {
  readonly notice: NonNullable<ReturnType<typeof buildGitHubAppSetupNotice>>;
}): React.ReactElement {
  return (
    <Card className="rounded-2xl border-lime-300/20 bg-lime-300/[0.045] p-5 sm:p-6">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="success">GitHub App installed</Badge>
            <Badge tone="warning">Syncing</Badge>
            <span className="rounded-full border border-white/10 bg-slate-950/50 px-3 py-1 font-mono text-[0.66rem] font-semibold uppercase tracking-[0.14em] text-slate-300">
              Installation #{notice.installationId}
            </span>
          </div>
          <h2 className="mt-4 min-w-0 text-2xl font-semibold text-cyan-50">
            Waiting for GitHub metadata
          </h2>
          <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-300">
            GitHub confirmed the App installation. ReviewRouter is waiting for
            the signed webhook, which normally arrives within a few seconds. For
            the next few minutes this page checks again by itself and opens the
            dashboard when the installation is linked.
          </p>
        </div>
        <div className="grid gap-3 sm:flex sm:flex-wrap lg:justify-end">
          <LoadingLinkButton
            href={buildSetupRefreshHref({
              installationId: notice.installationId,
              setupAction: "install",
            })}
            className="rounded-2xl"
            pendingLabel="Refreshing..."
          >
            Refresh status
          </LoadingLinkButton>
          <LoadingLinkButton
            href="/dashboard"
            variant="outline"
            className="rounded-2xl"
            pendingLabel="Opening dashboard..."
          >
            Open dashboard
          </LoadingLinkButton>
        </div>
      </div>
    </Card>
  );
}

export function SetupStartCard({
  appInstallUrl,
  connectedInstallations,
}: {
  readonly appInstallUrl: string | null;
  readonly connectedInstallations: number;
}): React.ReactElement {
  const hasConnectedApp = connectedInstallations > 0;

  return (
    <Card className="rounded-2xl p-5 sm:p-7">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
        <div>
          <Badge tone={hasConnectedApp ? "success" : "accent"}>
            {hasConnectedApp ? "GitHub App connected" : "Choose installation"}
          </Badge>
          <h2 className="mt-4 text-2xl font-semibold text-cyan-50">
            {hasConnectedApp
              ? "Open your dashboard"
              : "Start by selecting repositories"}
          </h2>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">
            {hasConnectedApp
              ? "ReviewRouter already has an active GitHub App installation for this account. Open the dashboard to pick repositories, create setup PRs, and connect provider credentials."
              : "Install the GitHub App on your personal account or your organization. Pick only the repositories that should run ReviewRouter — GitHub sends you back here afterwards. Repository access can be changed later in GitHub."}
          </p>
          {!hasConnectedApp ? (
            <div className="mt-4 rounded-2xl border border-cyan-200/10 bg-cyan-300/[0.04] p-4 text-sm leading-6 text-slate-300">
              <p className="font-semibold text-cyan-50">
                Pick the owner on GitHub
              </p>
              <p className="mt-1">
                Choose your username for personal repositories, or an
                organization for its repositories. Each install becomes a
                separate workspace after you sign in.
              </p>
            </div>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-3 lg:justify-end">
          {hasConnectedApp ? (
            <LoadingLinkButton
              href="/dashboard"
              size="lg"
              pendingLabel="Opening dashboard..."
            >
              Open dashboard
            </LoadingLinkButton>
          ) : (
            <ConnectSourceDialog
              appInstallUrl={appInstallUrl}
              triggerLabel="Connect source"
              triggerSize="lg"
            />
          )}
          {appInstallUrl ? (
            <GitHubAppInstallPermissionDialog
              href={appInstallUrl}
              variant="outline"
              size="lg"
              continueLabel="Continue to GitHub App access"
            >
              {hasConnectedApp ? "Manage App access" : "Already installed?"}
            </GitHubAppInstallPermissionDialog>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

type SetupStepStatus = "done" | "current" | "todo";

export function SetupStepCard({
  id,
  badge,
  status = "current",
  title,
  body,
  primary,
  secondary,
  children,
}: {
  readonly id?: string;
  readonly badge: string;
  readonly status?: SetupStepStatus;
  readonly title: string;
  readonly body: string;
  readonly primary: React.ReactNode;
  readonly secondary?: React.ReactNode;
  readonly children?: React.ReactNode;
}): React.ReactElement {
  const statusBadge =
    status === "done"
      ? { tone: "success" as const, label: "✓ Done" }
      : status === "current"
        ? { tone: "accent" as const, label: "Current" }
        : { tone: "neutral" as const, label: "Waiting" };
  return (
    <Card id={id} className="scroll-mt-24 rounded-2xl p-5 sm:p-6">
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={status === "done" ? "success" : "accent"}>
              {badge}
            </Badge>
            <Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>
          </div>
          <h2 className="mt-4 text-2xl font-semibold text-cyan-50">{title}</h2>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">
            {body}
          </p>
        </div>
        {primary || secondary ? (
          <div className="flex flex-wrap gap-3 md:justify-end">
            {primary}
            {secondary}
          </div>
        ) : null}
      </div>
      {children ? <div className="mt-5">{children}</div> : null}
    </Card>
  );
}
