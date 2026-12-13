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
  return (
    <div className="space-y-4">
      <p className="text-sm leading-6 text-slate-300 [overflow-wrap:anywhere]">
        {copy[connection.state]}{" "}
        {connection.login ? `Account: ${connection.login}.` : ""}
        {" "}This does not install ReviewRouter or enable reviews.
      </p>
      <form action="/api/connections/gitlab/begin" method="post">
        <input type="hidden" name="revision" value={connection.revision ?? "absent"} />
        <FormSubmitButton
          disabled={!enabled || connection.state === "conflict"}
          pendingLabel="Opening GitLab…"
          idleLabel={connection.revision === null ? "Connect GitLab account" : "Reconnect GitLab account"}
        />
      </form>
      {connection.revision !== null ? (
        <form action="/api/connections/gitlab/disconnect" method="post" className="space-y-2">
          <input type="hidden" name="revision" value={connection.revision} />
          <p className="text-sm leading-6 text-slate-300">
            Disconnect stops account access in ReviewRouter. Existing installed
            repositories are unchanged. You can also revoke the application in GitLab.
          </p>
          <FormSubmitButton
            variant="outline"
            disabled={!enabled}
            pendingLabel="Disconnecting…"
            idleLabel="Disconnect GitLab account"
          />
        </form>
      ) : null}
      {connection.state === "connected" && enabled ? <GitLabRepositoryCatalogue /> : null}
    </div>
  );
}
