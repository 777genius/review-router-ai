import { Badge } from "@reviewrouter/ui";
import {
  buildInstallationSettingsUrl,
  type DashboardWorkspace,
} from "../../features/source-connections/public";

/** The list is empty and no scan runs or failed. */
export function RepositoryListEmptyState({
  installation,
  canRequestScan,
}: {
  readonly installation: DashboardWorkspace["installations"][number] | null;
  /** The viewer has Refresh repos under Repository sources. */
  readonly canRequestScan: boolean;
}): React.ReactElement {
  const settingsUrl = installation
    ? buildInstallationSettingsUrl(installation)
    : null;
  return (
    <div className="p-5">
      <Badge tone="warning">No repositories yet</Badge>
      {installation ? (
        <p className="mt-3 text-sm leading-6 text-slate-300">
          ReviewRouter does not see any repositories of{" "}
          {installation.accountLogin} yet. Check that the GitHub App can access
          at least one repository in its{" "}
          {settingsUrl ? (
            <a
              href={settingsUrl}
              target="_blank"
              rel="noreferrer"
              className="text-cyan-100 underline decoration-cyan-300/40 underline-offset-4"
            >
              GitHub settings
            </a>
          ) : (
            "GitHub settings"
          )}
          ; ReviewRouter scans again when that access changes.
          {canRequestScan
            ? " If it already has access, use Refresh repos under Repository sources."
            : null}
        </p>
      ) : (
        <p className="mt-3 text-sm leading-6 text-slate-300">
          No source repositories are connected to this workspace yet. Use
          Connect source to add GitHub App repositories. GitLab is in
          development and not available yet.
        </p>
      )}
    </div>
  );
}
