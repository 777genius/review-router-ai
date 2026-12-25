import { Badge, LinkButton } from "@reviewrouter/ui";
import {
  getDashboardMutationStatus,
  getDashboardSignedInActor,
} from "../../../workspace-access/server";
import { isGitHubAuthConfigured } from "../../../auth/public";
import { describeSourceFacts } from "../../../source-connections/public";
import {
  getGitHubAppInstallUrl,
  gitLabInstancesConfiguration,
  isManualGitLabSetupAvailable,
} from "../../../source-connections/server";
import { describeAccountSourceStatus } from "../../application/account-source-status";
import { loadAccountSources } from "../../server";
import { GitHubConsentControls } from "./github-consent-controls";
import { GitLabAccountControls } from "./gitlab-account-controls";
import { AccountPageHeader } from "./account-primitives";
import { providerLabels } from "./provider-labels";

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

const gitlabNotices: Readonly<Record<string, string>> = {
  connected: "GitLab account connected.",
  declined:
    "GitLab consent was cancelled. Your sign-in and existing connection are unchanged.",
  disconnected:
    "GitLab account access in ReviewRouter is disconnected. Existing installations are unchanged.",
  "sign-in": "Sign in again before changing your GitLab connection.",
  conflict: "The GitLab account conflicts with an existing owner.",
  expired:
    "This GitLab connection request expired or was replaced. Start again.",
  "reconnect-required": "Reconnect GitLab to renew repository access.",
  busy: "GitLab access is being renewed. Try again.",
  unavailable:
    "GitLab account access is unavailable. Your sign-in is unchanged.",
};

function githubConsentCopy(
  state: string,
  login: string | null | undefined,
): string {
  if (state === "connected")
    return `Your own GitHub consent is active${login ? ` as ${login}` : ""}.`;
  if (state === "reconnect-required")
    return "Reconnect GitHub to renew your consent.";
  if (state === "conflict")
    return "GitHub ownership needs review. Contact support before changing this connection.";
  return "GitHub is not connected.";
}

export async function AccountRepositoriesPage({
  searchParams,
}: {
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
}): Promise<React.ReactElement | null> {
  const params = await searchParams;
  const result = typeof params?.result === "string" ? params.result : "";
  const gitlabResult =
    typeof params?.gitlabResult === "string" ? params.gitlabResult : "";
  const [actor, mutations] = await Promise.all([
    getDashboardSignedInActor({ readOnly: true }),
    getDashboardMutationStatus(),
  ]);
  if (actor === null) return null;
  const { facts, githubConnection, gitlabConnection } =
    await loadAccountSources(actor.userId);
  const now = new Date();
  const appInstallUrl = getGitHubAppInstallUrl();
  const enabled = mutations.enabled && isGitHubAuthConfigured();
  return (
    <>
      <AccountPageHeader
        title="Repositories"
        description="The sources ReviewRouter reads repositories from. Connecting a source is a separate choice from signing in."
      />
      {Object.hasOwn(notices, result) ? (
        <p
          role="status"
          className="rounded-xl border border-cyan-200/20 p-4 text-sm text-cyan-50"
        >
          {notices[result]}
        </p>
      ) : null}
      {Object.hasOwn(gitlabNotices, gitlabResult) ? (
        <p
          role="status"
          className="rounded-xl border border-cyan-200/20 p-4 text-sm text-cyan-50"
        >
          {gitlabNotices[gitlabResult]}
        </p>
      ) : null}
      {result === "sign-in" || gitlabResult === "sign-in" ? (
        <LinkButton href="/auth/signin?callbackUrl=%2Faccount%2Frepositories">
          Sign in again
        </LinkButton>
      ) : null}
      {facts.map((entry) => {
        const github = entry.provider === "github";
        const state = describeAccountSourceStatus(
          entry,
          github ? githubConnection.state : null,
        );
        const connected = entry.installations > 0;
        return (
          <section
            key={entry.provider}
            id={entry.provider}
            aria-labelledby={`${entry.provider}-title`}
            className="scroll-mt-24 space-y-4 border-t border-cyan-200/10 pt-8 first-of-type:border-t-0 first-of-type:pt-0"
          >
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3
                  id={`${entry.provider}-title`}
                  className="text-xl font-semibold text-cyan-50"
                >
                  {providerLabels[entry.provider]}
                </h3>
                <Badge size="xs" tone={state.tone}>
                  {!github && gitlabConnection && !connected
                    ? "No installed repositories"
                    : state.label}
                </Badge>
              </div>
              <p className="text-sm leading-6 text-slate-300">
                {describeSourceFacts(entry, now)}
              </p>
              {github ? (
                <p className="text-sm leading-6 text-slate-300 [overflow-wrap:anywhere]">
                  {githubConsentCopy(
                    githubConnection.state,
                    githubConnection.login,
                  )}{" "}
                  App access, selected repositories and your permissions are
                  checked separately on the dashboard.
                </p>
              ) : null}
            </div>
            {github ? (
              <>
                <GitHubConsentControls
                  revision={githubConnection.revision}
                  state={githubConnection.state}
                  enabled={enabled}
                />
                {appInstallUrl ? (
                  <div>
                    <LinkButton
                      href={appInstallUrl}
                      variant="outline"
                      size="sm"
                    >
                      Manage GitHub App access
                    </LinkButton>
                  </div>
                ) : null}
              </>
            ) : (
              <div className="space-y-4">
                {gitlabConnection ? (
                  <GitLabAccountControls
                    connection={gitlabConnection}
                    enabled={mutations.enabled}
                  />
                ) : null}
                {isManualGitLabSetupAvailable() ? (
                  <LinkButton href="/setup/gitlab" variant="outline" size="sm">
                    {gitlabConnection
                      ? "Advanced manual GitLab setup"
                      : connected
                        ? "Add GitLab group"
                        : "Connect GitLab"}
                  </LinkButton>
                ) : null}
                {gitLabInstancesConfiguration(actor.userId) ? (
                  <LinkButton
                    href="/setup/gitlab/instance"
                    variant="outline"
                    size="sm"
                  >
                    Connect your own GitLab
                  </LinkButton>
                ) : null}
              </div>
            )}
          </section>
        );
      })}
      <div className="space-y-3 border-t border-cyan-200/10 pt-8">
        <LinkButton href="/dashboard" variant="outline">
          Choose repositories
        </LinkButton>
        <p className="max-w-prose text-sm leading-6 text-slate-400">
          Connecting GitHub does not change your sign-in identity or assign App
          installation ownership. If a new installation reports an ownership
          conflict, contact support to review it. Repeating consent does not
          merge those owners.
        </p>
      </div>
    </>
  );
}
