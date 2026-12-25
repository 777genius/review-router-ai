import { LinkButton } from "@reviewrouter/ui";
import { SourceProviderLogo } from "../../../provider-catalog/ui";
import {
  RepositoryScanRequestForm,
  repositoryScanKey,
} from "../../../repository/ui";
import {
  formatAccountTypeLabel,
  latestInstallationPerAccount,
  type DashboardWorkspaceSummary,
} from "../../../source-connections/public";

/** The selected workspace's sources inside the connect dialog, one action each. */
export function ConnectedSources({
  summary,
  actorId,
  mutationsEnabled,
}: {
  readonly summary: DashboardWorkspaceSummary;
  /** Owner of the Repositories list's scan query, refetched after a refresh. */
  readonly actorId: string | null;
  readonly mutationsEnabled: boolean;
}): React.ReactElement | null {
  const { workspace, hasWorkspaceWideAccess } = summary;
  const installations = latestInstallationPerAccount(
    workspace.installations.filter(
      (installation) => installation.status === "active",
    ),
  );
  if (installations.length + workspace.gitLabInstallations.length === 0)
    return null;
  return (
    <section
      aria-labelledby="connected-sources-title"
      className="mt-6 border-t border-cyan-200/10 pt-5"
    >
      <h3
        id="connected-sources-title"
        className="text-sm font-semibold text-cyan-50"
      >
        Already connected to {workspace.name}
      </h3>
      <ul className="mt-2 divide-y divide-cyan-200/10">
        {installations.map((installation) => (
          <SourceRow
            key={installation.githubInstallationId}
            provider="github"
            name={installation.accountLogin}
            detail={`${formatAccountTypeLabel(installation.accountType)} · ${installation.repositorySelection} repositories`}
          >
            {hasWorkspaceWideAccess ? (
              <RepositoryScanRequestForm
                workspaceId={workspace.id}
                githubInstallationId={installation.githubInstallationId}
                scanQueryKey={
                  actorId ? repositoryScanKey(actorId, workspace.id) : null
                }
                disabled={!mutationsEnabled}
                idleLabel="Refresh repositories"
                pendingLabel="Refreshing..."
              />
            ) : null}
          </SourceRow>
        ))}
        {workspace.gitLabInstallations.map((installation) => (
          <SourceRow
            key={installation.id}
            provider="gitlab"
            name={installation.namespacePath}
            detail={[
              ...(installation.status === "active"
                ? []
                : [installation.status]),
              `${installation.selectedProjects} project${installation.selectedProjects === 1 ? "" : "s"} selected`,
            ].join(" · ")}
          >
            <LinkButton
              href="/account/repositories"
              variant="outline"
              size="sm"
              aria-label={`Manage ${installation.namespacePath}`}
            >
              Manage
            </LinkButton>
          </SourceRow>
        ))}
      </ul>
    </section>
  );
}

function SourceRow({
  provider,
  name,
  detail,
  children,
}: {
  readonly provider: "github" | "gitlab";
  readonly name: string;
  readonly detail: string;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="flex min-w-0 items-center gap-3">
        {/* The GitHub mark is black artwork; invert it on dark surfaces. */}
        <SourceProviderLogo
          provider={provider}
          className={
            provider === "github"
              ? "size-4 shrink-0 [html:not([data-theme=light])_&]:invert"
              : "size-4 shrink-0"
          }
        />
        <div className="min-w-0">
          <p title={name} className="truncate text-sm font-medium text-cyan-50">
            {name}
          </p>
          <p className="text-xs text-slate-400">{detail}</p>
        </div>
      </div>
      {children}
    </li>
  );
}
