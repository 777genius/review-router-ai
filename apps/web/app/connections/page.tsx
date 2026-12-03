import type { Metadata } from "next";
import { Card, LinkButton } from "@reviewrouter/ui";
import { PrismaGitHubConnectionStore } from "@reviewrouter/features-auth/github-connection";
import { resolveGitHubUserAuthorizationAppSlug } from "@reviewrouter/features-auth";
import {
  getDashboardMutationStatus,
  getDashboardSignedInActor,
} from "../../src/features/workspace-access/adapters/server/dashboard-mutations";
import { getGitHubAppInstallUrl } from "../../src/features/source-connections/adapters/server/github-app-install-url";
import { isGitHubAuthConfigured } from "../../src/features/auth/application/auth-env";
import { getPrisma } from "../../src/platform/database/prisma";
import { FormSubmitButton } from "../../src/features/dashboard-mutations/interface/components/form-submit-button";
import { createNoIndexPageMetadata } from "../../src/features/site-identity/application/seo";

export const dynamic = "force-dynamic";
export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Source connections",
  description:
    "Manage your GitHub repository connection separately from sign-in.",
});

const notices: Readonly<Record<string, string>> = {
  connected:
    "GitHub connected. You can now choose repositories on the dashboard.",
  declined:
    "GitHub consent was cancelled. You are still signed in and your existing connection is unchanged.",
  disconnected:
    "Your GitHub connection is disconnected. You are still signed in. Shared App installations are unchanged.",
  "sign-in":
    "Sign in again before starting a new connection. Your current session can still be used for existing product access.",
  conflict:
    "This GitHub account conflicts with an existing connection or sign-in identity. No accounts were merged.",
  expired:
    "This connection request expired or was replaced. Start again from this page.",
  unavailable:
    "GitHub could not be connected. Your sign-in is unchanged. Try again when the service is available.",
};

export default async function ConnectionsPage({
  searchParams,
}: {
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
}): Promise<React.ReactElement> {
  const params = await searchParams;
  const result = typeof params?.result === "string" ? params.result : "";
  const [actor, mutations] = await Promise.all([
    getDashboardSignedInActor({ readOnly: true }),
    getDashboardMutationStatus(),
  ]);
  const connection =
    actor === null
      ? null
      : await new PrismaGitHubConnectionStore(getPrisma()).read(
          actor.userId,
          resolveGitHubUserAuthorizationAppSlug(),
        );
  const appInstallUrl = getGitHubAppInstallUrl();
  const enabled =
    actor !== null && mutations.enabled && isGitHubAuthConfigured();
  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      <header className="space-y-3">
        <h1 className="text-3xl font-semibold text-cyan-50">
          Source connections
        </h1>
        <p className="max-w-prose text-sm leading-6 text-slate-300">
          Choose which source account ReviewRouter can use for repository
          access. Connecting a source is a separate choice from signing in.
        </p>
      </header>
      {Object.hasOwn(notices, result) ? (
        <p
          role="status"
          className="rounded-xl border border-cyan-200/20 p-4 text-sm text-cyan-50"
        >
          {notices[result]}
        </p>
      ) : null}
      {actor !== null && result === "sign-in" ? (
        <LinkButton href="/auth/signin?callbackUrl=%2Fconnections">
          Sign in again
        </LinkButton>
      ) : null}
      {actor === null ? (
        <Card className="space-y-4">
          <p>Sign in to manage your source connections.</p>
          <LinkButton href="/auth/signin?callbackUrl=%2Fconnections">
            Sign in
          </LinkButton>
        </Card>
      ) : (
        <Card className="space-y-5">
          <div className="space-y-2">
            <h2 className="text-xl font-semibold text-cyan-50">GitHub</h2>
            <p className="text-sm leading-6 text-slate-300 [overflow-wrap:anywhere]">
              {connection?.state === "connected"
                ? `Connected${connection.login ? ` as ${connection.login}` : ""}.`
                : connection?.state === "reconnect-required"
                  ? "Reconnect GitHub to renew your consent."
                  : connection?.state === "conflict"
                    ? "GitHub ownership needs review. Contact support before changing this connection."
                    : "GitHub is not connected."}{" "}
              GitHub App access, selected repositories and your current
              repository permissions are checked separately on the dashboard.
            </p>
          </div>
          <form
            action="/api/connections/github/begin"
            method="post"
            className="space-y-3"
          >
            <input
              type="hidden"
              name="revision"
              value={connection?.revision ?? "absent"}
            />
            <p className="text-sm leading-6 text-slate-300">
              Continue to GitHub to review and approve the App's access for this
              account. Cancelling leaves your existing connection unchanged.
            </p>
            <FormSubmitButton
              disabled={!enabled || connection?.state === "conflict"}
              pendingLabel="Opening GitHub…"
              idleLabel={
                connection?.revision === null
                  ? "Connect GitHub"
                  : "Reconnect GitHub"
              }
            />
          </form>
          {!enabled ? (
            <p className="text-sm text-amber-100">
              Source connection changes are unavailable in this environment.
            </p>
          ) : null}
          {connection?.state === "connected" ? (
            <form
              action="/api/connections/github/disconnect"
              method="post"
              className="space-y-3 border-t border-cyan-200/10 pt-4"
            >
              <input
                type="hidden"
                name="revision"
                value={connection.revision ?? "absent"}
              />
              <p className="text-sm leading-6 text-slate-300">
                Disconnect only your GitHub grant. This leaves your sign-in,
                workspaces and shared App installations in place.
              </p>
              <FormSubmitButton
                variant="outline"
                disabled={!enabled}
                pendingLabel="Disconnecting…"
                idleLabel="Disconnect GitHub"
              />
            </form>
          ) : null}
        </Card>
      )}
      <nav
        aria-label="Source connection next steps"
        className="flex flex-wrap gap-3"
      >
        <LinkButton href="/dashboard" variant="outline">
          Choose repositories
        </LinkButton>
        {appInstallUrl ? (
          <LinkButton href={appInstallUrl} variant="outline">
            Manage GitHub App access
          </LinkButton>
        ) : null}
      </nav>
      <p className="max-w-prose text-sm leading-6 text-slate-300">
        Connecting GitHub does not change your sign-in identity or assign App
        installation ownership. If a new installation reports an ownership
        conflict, contact support to review it. Repeating consent does not merge
        those owners.
      </p>
    </main>
  );
}
