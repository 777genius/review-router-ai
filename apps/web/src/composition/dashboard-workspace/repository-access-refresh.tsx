import { repositoryAccessPresentation } from "../../features/dashboard-mutations/public";
import { Badge, LinkButton } from "@reviewrouter/ui";
import type { DashboardRepositoryAccessScope } from "../../features/repository/server";
import { refreshRepositoryAccessClientAction } from "../../features/repository/adapters/actions/repository-access-actions";
import {
  FormSubmitButton,
  DashboardActionForm,
} from "../../features/dashboard-mutations/ui";
import { GitHubAccountAvatar } from "../../features/site-chrome/ui";
import { ConnectSourceDialog } from "../../features/source-connections/ui";
import type { DashboardSection } from "../../features/dashboard-navigation/public";
import { SourceProviderLabel } from "../../features/provider-catalog/ui";
import { GitLabAccessCheck } from "./gitlab-access-check";

export function DashboardEmptyAccessState({
  repositoryAccess,
  githubLogin,
  githubAvatarUrl,
  appInstallUrl,
}: {
  readonly repositoryAccess: DashboardRepositoryAccessScope;
  readonly githubLogin: string | null;
  readonly githubAvatarUrl: string | null;
  readonly appInstallUrl: string | null;
}): React.ReactElement {
  const copy = repositoryAccessPresentation(
    repositoryAccess.status,
    repositoryAccess.errorCode,
    "empty",
  );

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-5 px-4 py-6 sm:px-6 md:py-10">
      <section className="rounded-[2rem] border border-cyan-300/[0.12] bg-[var(--rr-surface-card-strong)] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.42),0_0_90px_-54px_rgba(0,240,255,0.9)] backdrop-blur-2xl sm:p-8">
        <div className="flex flex-wrap items-center gap-3">
          <Badge tone={copy.tone}>{copy.badge}</Badge>
          {githubLogin ? (
            <GitHubAccountAvatar
              login={githubLogin}
              avatarUrl={githubAvatarUrl}
              size="sm"
            />
          ) : null}
        </div>
        <div className="mt-6 max-w-3xl space-y-3">
          <h1 className="text-3xl font-extrabold leading-tight text-cyan-50 sm:text-5xl">
            {copy.title}
          </h1>
          <p className="text-sm leading-6 text-slate-300 sm:text-base">
            {copy.body}
          </p>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          {copy.actionUrl ? (
            <LinkButton href={copy.actionUrl} size="lg" className="rounded-2xl">
              {copy.actionLabel}
            </LinkButton>
          ) : null}
          {copy.githubConsentLabel ? (
            <LinkButton
              href="/account/repositories"
              variant="solid"
              size="lg"
              className="rounded-2xl"
            >
              <SourceProviderLabel
                provider="github"
                label={copy.githubConsentLabel}
              />
            </LinkButton>
          ) : null}
          <ConnectSourceDialog
            appInstallUrl={appInstallUrl}
            triggerLabel="Connect source"
            triggerVariant={
              copy.githubConsentLabel || copy.actionUrl ? "outline" : "solid"
            }
            triggerSize="lg"
            triggerClassName="rounded-2xl"
          />
          {copy.canRefresh ? (
            <RepositoryAccessRefreshForm
              triggerLabel="Refresh GitHub access"
              size="lg"
              className="rounded-2xl"
            />
          ) : null}
          <GitLabAccessCheck state={repositoryAccess.gitLab} />
        </div>
      </section>
    </main>
  );
}

function RepositoryAccessRefreshForm({
  workspaceKey,
  section,
  triggerLabel = "Refresh access",
  size = "sm",
  className = "",
}: {
  readonly workspaceKey?: string;
  readonly section?: DashboardSection;
  readonly triggerLabel?: string;
  readonly size?: "sm" | "md" | "lg";
  readonly className?: string;
}): React.ReactElement {
  return (
    <DashboardActionForm
      action={refreshRepositoryAccessClientAction}
      fallbackParams={{
        error: "dashboard_action_failed",
        ...(workspaceKey ? { workspace: workspaceKey } : {}),
        ...(section ? { section } : {}),
      }}
    >
      {workspaceKey ? (
        <input type="hidden" name="workspace" value={workspaceKey} />
      ) : null}
      {section ? <input type="hidden" name="section" value={section} /> : null}
      <FormSubmitButton
        variant="outline"
        size={size}
        className={className}
        idleLabel={triggerLabel}
        pendingLabel="Refreshing..."
      />
    </DashboardActionForm>
  );
}

export function RepositoryAccessRefreshNotice({
  repositoryAccess,
  workspaceKey,
  selectedSection,
}: {
  readonly repositoryAccess: DashboardRepositoryAccessScope;
  readonly workspaceKey: string;
  readonly selectedSection: DashboardSection;
}): React.ReactElement {
  const copy = repositoryAccessPresentation(
    repositoryAccess.status,
    repositoryAccess.errorCode,
  );

  return (
    <section
      aria-label="GitHub repository access"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan-200/10 bg-slate-950/60 p-4"
    >
      <div className="min-w-0">
        <Badge tone={copy.tone}>{copy.badge}</Badge>
        <p className="mt-2 text-sm font-semibold leading-6 text-cyan-50">
          {copy.title}
        </p>
        <p className="mt-2 text-sm leading-6 text-slate-300">{copy.body}</p>
        {repositoryAccess.checkedAt ? (
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Last checked {repositoryAccess.checkedAt.toISOString()}
          </p>
        ) : null}
      </div>
      <div className="flex w-full flex-wrap gap-2 sm:w-auto sm:justify-end">
        {copy.actionUrl ? (
          <LinkButton
            href={copy.actionUrl}
            size="sm"
            className="w-full sm:w-auto"
          >
            {copy.actionLabel}
          </LinkButton>
        ) : null}
        {copy.githubConsentLabel ? (
          <LinkButton
            href="/account/repositories"
            variant="solid"
            size="sm"
            className="w-full rounded-xl sm:w-auto"
          >
            {copy.githubConsentLabel}
          </LinkButton>
        ) : null}
        {copy.canRefresh ? (
          <RepositoryAccessRefreshForm
            workspaceKey={workspaceKey}
            section={selectedSection}
            triggerLabel="Refresh GitHub access"
            className="w-full sm:w-auto"
          />
        ) : null}
      </div>
    </section>
  );
}
