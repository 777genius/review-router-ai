import type { GitLabConnectionStatus } from "@reviewrouter/features-auth/gitlab-connection";
import { FormSubmitButton } from "../../../dashboard-mutations/ui";
import { GitLabRepositoryCatalogue } from "./gitlab-repository-catalogue";

const copy: Record<GitLabConnectionStatus["state"], string> = {
  missing: "No GitLab account connected for repository discovery.",
  connected: "Your GitLab account is connected for repository discovery only.",
  "reconnect-required": "Reconnect GitLab to renew repository access.",
  conflict: "GitLab account ownership needs review. No accounts were merged.",
  busy: "GitLab access is being renewed. Refresh this page to check again.",
};

export function GitLabAccountControls({
  connection,
  enabled,
}: {
  readonly connection: GitLabConnectionStatus;
  readonly enabled: boolean;
}): React.ReactElement {
  const setupScope = connection.scope === "api";
  return (
    <div className="space-y-4">
      <p className="text-sm leading-6 text-slate-300 [overflow-wrap:anywhere]">
        {connection.state === "connected" && setupScope
          ? "Your GitLab account is connected for repository setup."
          : copy[connection.state]}{" "}
        {connection.login ? `Account: ${connection.login}.` : ""} Connecting an
        account does not itself install ReviewRouter.
      </p>
      <form
        action={
          setupScope
            ? "/api/connections/gitlab/setup-consent"
            : "/api/connections/gitlab/begin"
        }
        method="post"
      >
        <input
          type="hidden"
          name="revision"
          value={connection.revision ?? "absent"}
        />
        <FormSubmitButton
          disabled={!enabled || connection.state === "conflict"}
          pendingLabel="Opening GitLab…"
          idleLabel={
            connection.revision === null
              ? "Connect GitLab account"
              : "Reconnect GitLab account"
          }
        />
      </form>
      {connection.state === "connected" && !setupScope ? (
        <form
          action="/api/connections/gitlab/setup-consent"
          method="post"
          className="space-y-2"
        >
          <input
            type="hidden"
            name="revision"
            value={connection.revision ?? "absent"}
          />
          <p className="text-sm leading-6 text-slate-300">
            GitLab setup requires its broad API permission across your account.
            ReviewRouter will configure only projects you explicitly select; the
            permission is not project-limited.
          </p>
          <FormSubmitButton
            disabled={!enabled}
            pendingLabel="Opening GitLab…"
            idleLabel="Authorize GitLab setup"
          />
        </form>
      ) : null}
      {connection.revision !== null ? (
        <form
          action="/api/connections/gitlab/disconnect"
          method="post"
          className="space-y-2"
        >
          <input type="hidden" name="revision" value={connection.revision} />
          <p className="text-sm leading-6 text-slate-300">
            Disconnect stops account access and new reviews from managed GitLab
            projects. Existing GitLab configuration remains. You can also revoke
            the application in GitLab.
          </p>
          <FormSubmitButton
            variant="outline"
            disabled={!enabled}
            pendingLabel="Disconnecting…"
            idleLabel="Disconnect GitLab account"
          />
        </form>
      ) : null}
      {connection.state === "connected" && enabled ? (
        <GitLabRepositoryCatalogue setupAllowed={setupScope} />
      ) : null}
    </div>
  );
}
