import { ChevronRight } from "lucide-react";
import { Badge, LinkButton } from "@reviewrouter/ui";
import { GitHubAccountAvatar } from "../../../site-chrome/ui";
import {
  ConnectSourceDialog,
  GitLabConnectButton,
} from "../../../source-connections/ui";
import { SourceProviderLogo } from "../../../provider-catalog/ui";
import { dashboardSectionHref } from "../../../dashboard-navigation/public";
import { formatAccountTypeLabel } from "../../../source-connections/public";
import { RepositoryScanRequestForm } from "../../../repository/ui";
import type { repositoryScanKey } from "../../../repository/ui";
import { latestInstallationPerAccount } from "../../../source-connections/public";

export type WorkspaceSourceInstallation = {
  readonly id?: string | undefined;
  readonly accountLogin: string;
  readonly accountType: string;
  readonly accountAvatarUrl: string | null;
  readonly githubInstallationId: string;
  readonly status: string;
  readonly repositorySelection: string;
};

export type WorkspaceGitLabInstallation = {
  readonly id: string;
  readonly namespacePath: string;
  readonly sourceKind: string;
  readonly status: string;
  readonly selectedProjects: number;
};

export type WorkspaceSourceRepository = {
  readonly selected: boolean;
  readonly fullName: string;
  readonly provider?: string | undefined;
  readonly installationId?: string | null | undefined;
};

export function WorkspaceSourceConnectionPanel({
  workspaceId,
  workspaceKey,
  installations,
  gitLabInstallations,
  gitLabAccountAvailable = false,
  appInstallUrl = null,
  repositories,
  scanQueryKey = null,
  hasWorkspaceWideAccess,
  mutationsEnabled,
}: {
  readonly workspaceId: string;
  readonly workspaceKey: string;
  readonly installations: readonly WorkspaceSourceInstallation[];
  readonly gitLabInstallations: readonly WorkspaceGitLabInstallation[];
  readonly gitLabAccountAvailable?: boolean;
  readonly appInstallUrl?: string | null;
  readonly repositories: readonly WorkspaceSourceRepository[];
  /** The Repositories list's scan query, refetched after Refresh repos. */
  readonly scanQueryKey?: ReturnType<typeof repositoryScanKey> | null;
  readonly hasWorkspaceWideAccess: boolean;
  readonly mutationsEnabled: boolean;
}): React.ReactElement {
  const visibleInstallations = latestInstallationPerAccount(installations);
  const connectedCount =
    visibleInstallations.length + gitLabInstallations.length;
  const addSourceOpen = connectedCount === 0;

  return (
    <details
      {...(addSourceOpen ? { open: true } : {})}
      className="group min-w-0 rounded-[1.5rem] border border-cyan-200/10 bg-slate-950/60 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]"
    >
      <summary className="cursor-pointer list-none rounded-xl outline-none transition focus-visible:ring-2 focus-visible:ring-cyan-300/40">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <Badge tone="accent">Repository sources</Badge>
            <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-400">
              {visibleInstallations.map((installation) => (
                <span
                  key={installation.githubInstallationId}
                  className="inline-flex min-w-0 items-center gap-1.5"
                >
                  <SourceProviderLogo
                    provider="github"
                    className="size-4 shrink-0 invert"
                  />
                  <span className="truncate">{installation.accountLogin}</span>
                  <span className="sr-only">GitHub</span>
                </span>
              ))}
              {gitLabInstallations.map((installation) => (
                <span
                  key={installation.id}
                  className="inline-flex min-w-0 items-center gap-1.5"
                >
                  <SourceProviderLogo
                    provider="gitlab"
                    className="size-4 shrink-0"
                  />
                  <span className="truncate">{installation.namespacePath}</span>
                  <span className="sr-only">GitLab</span>
                </span>
              ))}
              {connectedCount === 0 ? "Connect GitHub or GitLab" : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <span className="font-mono text-xs uppercase tracking-[0.16em] text-cyan-100">
              {connectedCount} connected
            </span>
            <span className="rounded-full border border-cyan-200/20 px-3 py-1.5 text-xs font-semibold text-cyan-100">
              <span className="group-open:hidden">Manage</span>
              <span className="hidden group-open:inline">Hide</span>
            </span>
          </div>
        </div>
      </summary>

      <p className="mt-5 border-t border-cyan-200/10 pt-5 text-sm leading-6 text-slate-400">
        Repositories come from the GitHub App or GitLab connection shown here.
        ChatGPT logins used to run reviews are managed under{" "}
        <a
          href={dashboardSectionHref("setup", workspaceKey)}
          className="text-cyan-100 underline decoration-cyan-300/40 underline-offset-4"
        >
          Accounts
        </a>
        .
      </p>

      {connectedCount > 0 ? (
        <ul
          aria-label="Connected sources"
          className="mt-5 divide-y divide-cyan-200/10 border-y border-cyan-200/10"
        >
          {visibleInstallations.map((installation) => (
            <GitHubSourceRow
              key={`${workspaceId}-${installation.githubInstallationId}`}
              workspaceId={workspaceId}
              installation={installation}
              repositories={repositories}
              scanQueryKey={scanQueryKey}
              hasWorkspaceWideAccess={hasWorkspaceWideAccess}
              mutationsEnabled={mutationsEnabled}
            />
          ))}
          {gitLabInstallations.map((installation) => (
            <GitLabSourceRow
              key={installation.id}
              installation={installation}
            />
          ))}
        </ul>
      ) : null}

      <details
        {...(addSourceOpen ? { open: true } : {})}
        className="group/add mt-5"
      >
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg text-sm font-semibold text-cyan-50 outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/40">
          <ChevronRight
            aria-hidden="true"
            className="size-4 shrink-0 text-cyan-200 transition-transform group-open/add:rotate-90"
          />
          Connect another GitHub or GitLab source
        </summary>
        <ul className="mt-3 divide-y divide-cyan-200/10 border-y border-cyan-200/10">
          <SourceRow
            leading={<ProviderMark provider="github" />}
            title="Another GitHub user or organization"
            action={
              <ConnectSourceDialog
                appInstallUrl={appInstallUrl}
                workspaceId={workspaceId}
                triggerLabel="Add workspace"
                triggerVariant="ghost"
                triggerSize="sm"
              />
            }
          >
            Install the GitHub App on that username or organization. Each
            install becomes a separate workspace in the left switcher.
          </SourceRow>
          <SourceRow
            leading={<ProviderMark provider="gitlab" />}
            title="GitLab group or project"
            action={
              gitLabAccountAvailable ? (
                <LinkButton
                  href="/account/repositories"
                  size="sm"
                  variant="outline"
                >
                  Connect GitLab
                </LinkButton>
              ) : (
                <GitLabConnectButton size="sm" />
              )
            }
          >
            {gitLabAccountAvailable
              ? "Connect your GitLab account, then choose the projects to add."
              : "GitLab account connection is not configured for this installation."}
          </SourceRow>
        </ul>
      </details>
    </details>
  );
}

function GitHubSourceRow({
  workspaceId,
  installation,
  repositories,
  scanQueryKey,
  hasWorkspaceWideAccess,
  mutationsEnabled,
}: {
  readonly workspaceId: string;
  readonly installation: WorkspaceSourceInstallation;
  readonly repositories: readonly WorkspaceSourceRepository[];
  readonly scanQueryKey: ReturnType<typeof repositoryScanKey> | null;
  readonly hasWorkspaceWideAccess: boolean;
  readonly mutationsEnabled: boolean;
}): React.ReactElement {
  const selectedRepositories = repositories
    .filter(
      (repository) =>
        repository.selected &&
        repository.provider !== "gitlab" &&
        (installation.id
          ? repository.installationId === installation.id
          : repository.fullName.startsWith(`${installation.accountLogin}/`)),
    )
    .map((repository) => repository.fullName);
  const visibleSelectedRepositories = selectedRepositories.slice(0, 6);
  const hiddenSelectedRepositoryCount =
    selectedRepositories.length - visibleSelectedRepositories.length;
  const organization = installation.accountType === "Organization";

  return (
    <SourceRow
      leading={
        installation.accountAvatarUrl ? (
          <GitHubAccountAvatar
            avatarUrl={installation.accountAvatarUrl}
            login={installation.accountLogin}
            size="md"
          />
        ) : (
          <ProviderMark provider="github" />
        )
      }
      title={installation.accountLogin}
      meta={[
        "GitHub",
        formatAccountTypeLabel(installation.accountType),
        installation.status,
        `${installation.repositorySelection} repositories`,
      ]}
      action={
        hasWorkspaceWideAccess ? (
          <RepositoryScanRequestForm
            workspaceId={workspaceId}
            githubInstallationId={installation.githubInstallationId}
            scanQueryKey={scanQueryKey}
            className="w-full sm:w-auto"
            disabled={!mutationsEnabled || installation.status !== "active"}
            idleLabel="Refresh repos"
            pendingLabel="Refreshing..."
          />
        ) : null
      }
    >
      {!organization ? (
        <p>
          This install belongs to your personal GitHub account. Use repository
          Actions secrets for provider credentials.
        </p>
      ) : installation.repositorySelection === "all" ? (
        <p>
          All organization repositories are available. Setup and secrets still
          apply only to the repository you choose.
        </p>
      ) : visibleSelectedRepositories.length > 0 ? (
        <ul
          aria-label="Selected repositories"
          className="flex flex-wrap gap-1.5"
        >
          {visibleSelectedRepositories.map((repositoryFullName) => (
            <li
              key={repositoryFullName}
              title={repositoryFullName}
              className="max-w-full truncate rounded-md bg-cyan-300/[0.08] px-2 py-0.5 font-mono text-[0.7rem] text-cyan-50"
            >
              {repositoryFullName}
            </li>
          ))}
          {hiddenSelectedRepositoryCount > 0 ? (
            <li className="rounded-md bg-white/[0.04] px-2 py-0.5 text-[0.7rem] text-slate-300">
              +{hiddenSelectedRepositoryCount} more
            </li>
          ) : null}
        </ul>
      ) : (
        <p>
          Selected repositories appear here once ReviewRouter has scanned them.
          The repository list below shows the scan status.
        </p>
      )}
      {hasWorkspaceWideAccess ? null : (
        <p className="mt-1.5 text-slate-400">
          You can manage repositories where your GitHub role has write,
          maintain, or admin access. Workspace sync and organization-wide
          controls are available to workspace owners and admins.
        </p>
      )}
    </SourceRow>
  );
}

function GitLabSourceRow({
  installation,
}: {
  readonly installation: WorkspaceGitLabInstallation;
}): React.ReactElement {
  const count = installation.selectedProjects;
  return (
    <SourceRow
      leading={<ProviderMark provider="gitlab" />}
      title={installation.namespacePath}
      meta={[
        "GitLab",
        installation.sourceKind,
        installation.status,
        `${count} project${count === 1 ? "" : "s"} selected`,
      ]}
      action={
        <LinkButton
          href="/account/repositories"
          variant="outline"
          size="sm"
          className="w-full sm:w-auto"
        >
          Manage GitLab repositories
        </LinkButton>
      }
    >
      <p>
        Manage your GitLab account and browse its current projects in repository
        connections.
      </p>
    </SourceRow>
  );
}

/**
 * One flat source row: identity on the left, its single action on the right.
 * Long names truncate inside the row; on narrow screens the action wraps
 * below and takes the full width.
 */
function SourceRow({
  leading,
  title,
  meta,
  action,
  children,
}: {
  readonly leading: React.ReactNode;
  readonly title: string;
  readonly meta?: readonly string[];
  readonly action?: React.ReactNode;
  readonly children?: React.ReactNode;
}): React.ReactElement {
  return (
    <li className="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6">
      <div className="flex min-w-0 items-start gap-3">
        <span className="shrink-0">{leading}</span>
        <div className="min-w-0 flex-1">
          <p
            title={title}
            className="truncate text-sm font-semibold text-cyan-50"
          >
            {title}
          </p>
          {meta && meta.length > 0 ? (
            <p className="mt-0.5 text-xs text-slate-400 [overflow-wrap:anywhere]">
              {meta.join(" · ")}
            </p>
          ) : null}
          {children ? (
            <div className="mt-1.5 text-xs leading-5 text-slate-300">
              {children}
            </div>
          ) : null}
        </div>
      </div>
      {action ? (
        <div className="grid min-w-0 pl-[3.25rem] sm:flex sm:justify-end sm:pl-0">
          {action}
        </div>
      ) : null}
    </li>
  );
}

function ProviderMark({
  provider,
}: {
  readonly provider: "github" | "gitlab";
}): React.ReactElement {
  return (
    <span className="grid size-10 place-items-center rounded-2xl border border-cyan-200/10 bg-white/[0.03]">
      {/* The GitHub mark is black artwork; invert it on the dark surface. */}
      <SourceProviderLogo
        provider={provider}
        className={provider === "github" ? "size-5 invert" : "size-5"}
      />
    </span>
  );
}
