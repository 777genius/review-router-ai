import { redirect } from "next/navigation";
import { Badge, LinkButton } from "@reviewrouter/ui";
import {
  getDashboardMutationStatus,
  getDashboardWorkspaceScope,
  type DashboardWorkspaceScope,
} from "../../../workspace-access/server";
import { countConnectedGitHubInstallations } from "../../../source-connections/server";
import { getGitHubAppInstallUrl } from "../../../source-connections/server";
import { buildGitHubAppSetupNotice } from "../../../source-connections/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { ActionToast } from "../../../dashboard-mutations/ui";
import { ConnectSourceDialog } from "../../../source-connections/ui";
import { GitHubAppInstallPermissionDialog } from "../../../source-connections/ui";
import { GitHubSignInButton } from "../../../auth/ui";
import { LoadingLinkButton } from "../../../site-chrome/ui";
import { LogoMark } from "../../../site-identity/ui";
import { safeGitHubDashboardLink } from "../../application/safe-dashboard-link";
import { SetupInstallRefresher } from "./setup-install-refresher";
import {
  readParam,
  buildSetupSignInCallbackUrl,
  buildSetupRefreshHref,
} from "../../application/setup-search-params";
import {
  setupResultToastSearchParams,
  buildSetupResultNotice,
} from "../../application/setup-result-notice";
import {
  GitHubAppInstallHandoffCard,
  SetupStartCard,
  SetupStepCard,
} from "./setup-page-cards";

type SetupPageProps = {
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
};

type SetupInstallation = NonNullable<
  Awaited<ReturnType<typeof loadSetupInstallation>>
>;

export async function SetupPage({
  searchParams,
}: SetupPageProps): Promise<React.ReactElement> {
  const params = searchParams ? await searchParams : {};

  const installationId = readParam(params.installation_id);
  const setupAction = readParam(params.setup_action);
  const [mutationStatus, workspaceScope] = await Promise.all([
    getDashboardMutationStatus(),
    getDashboardWorkspaceScope(),
  ]);
  const appInstallUrl = getGitHubAppInstallUrl();
  const signInCallbackUrl = buildSetupSignInCallbackUrl(params);
  const setupNotice = buildGitHubAppSetupNotice({
    installationId,
    setupAction,
    signedIn: mutationStatus.signedIn,
  });
  const resultNotice = buildSetupResultNotice(params);
  const installation =
    mutationStatus.signedIn && installationId
      ? await loadSetupInstallation({ installationId, workspaceScope })
      : null;
  const connectedInstallations = mutationStatus.signedIn
    ? await countConnectedGitHubInstallations(workspaceScope)
    : 0;
  if (mutationStatus.signedIn && installation) {
    redirect(buildSetupDashboardRedirect(installation));
  }

  const appInstallReturned = Boolean(setupNotice);
  const heroBody = buildSetupHeroBody({
    installation,
    setupNotice,
    signedIn: mutationStatus.signedIn,
  });
  const setupHeroTitle =
    setupNotice || installationId
      ? "Finish ReviewRouter setup"
      : "Set up ReviewRouter";
  const primarySetupAction = buildPrimarySetupAction({
    appInstallReturned,
    appInstallUrl,
    installation,
    installationId,
    mutationStatusSignedIn: mutationStatus.signedIn,
    setupAction,
    signInCallbackUrl,
  });
  const secondarySetupAction = buildSecondarySetupAction({
    appInstallReturned,
    installation,
    installationId,
    mutationStatusSignedIn: mutationStatus.signedIn,
    signInCallbackUrl,
  });

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6 md:py-12">
      <section className="min-w-0 rounded-[2rem] border border-cyan-300/[0.12] bg-[var(--rr-surface-card-strong)] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.42),0_0_90px_-54px_rgba(0,240,255,0.9)] backdrop-blur-2xl sm:p-8">
        <div className="flex flex-wrap items-center gap-3">
          <LogoMark size="sm" />
          <Badge tone={setupNotice ? "success" : "accent"}>
            {setupNotice?.title ?? "Setup"}
          </Badge>
          {setupNotice ? (
            <span className="rounded-full border border-cyan-300/20 bg-cyan-300/10 px-3 py-1 font-mono text-[0.68rem] font-semibold uppercase tracking-[0.18em] text-cyan-100">
              Installation #{setupNotice.installationId}
            </span>
          ) : null}
        </div>
        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <div className="min-w-0 space-y-4">
            <h1 className="max-w-full text-3xl font-extrabold leading-[1.08] tracking-[-0.035em] text-cyan-50 [overflow-wrap:anywhere] sm:max-w-3xl sm:text-4xl sm:tracking-[-0.04em] md:text-6xl">
              {setupHeroTitle}
            </h1>
            <p className="max-w-full text-base leading-7 text-[var(--rr-color-text-muted)] [overflow-wrap:anywhere] sm:max-w-2xl">
              {heroBody}
            </p>
          </div>
          <div className="grid w-full gap-3 sm:flex sm:w-auto sm:flex-wrap lg:justify-end">
            {primarySetupAction}
            {secondarySetupAction}
          </div>
        </div>
      </section>

      {setupNotice && mutationStatus.signedIn ? (
        <>
          <GitHubAppInstallHandoffCard notice={setupNotice} />
          <SetupInstallRefresher />
        </>
      ) : null}

      {resultNotice ? (
        <ActionToast
          tone={resultNotice.tone}
          title={resultNotice.title}
          body={resultNotice.body}
          actionUrl={resultNotice.prUrl}
          actionLabel={resultNotice.prUrl ? "Open setup PR" : undefined}
          autoOpenUrl={resultNotice.prUrl}
          storageKey={
            resultNotice.prUrl
              ? `reviewrouter:setup-pr:${resultNotice.prUrl}`
              : undefined
          }
          clearUrlSearchParams={setupResultToastSearchParams}
        />
      ) : null}

      {!mutationStatus.signedIn ? null : !installationId ? (
        <SetupStartCard
          appInstallUrl={appInstallUrl}
          connectedInstallations={connectedInstallations}
        />
      ) : setupNotice ? null : (
        <SetupStepCard
          badge="Waiting"
          title="Installation webhook is not synced yet"
          body="If you just installed the App, wait a few seconds and refresh. If it still does not appear, confirm the App was installed on selected repositories and that the setup URL points back to this environment."
          primary={<LinkButton href="/dashboard">Open dashboard</LinkButton>}
          secondary={
            appInstallUrl ? (
              <GitHubAppInstallPermissionDialog
                href={appInstallUrl}
                variant="outline"
                continueLabel="Continue to GitHub App access"
              >
                Manage App access
              </GitHubAppInstallPermissionDialog>
            ) : null
          }
        />
      )}
    </main>
  );
}

function buildSetupDashboardRedirect(installation: SetupInstallation): string {
  const query = new URLSearchParams({
    workspace:
      installation.accountLogin ||
      installation.workspace.slug ||
      installation.workspace.id,
    section: "repositories",
    notice: "app_installed",
  });
  return `/dashboard?${query.toString()}`;
}

function buildSetupHeroBody(input: {
  readonly installation: SetupInstallation | null;
  readonly setupNotice: ReturnType<typeof buildGitHubAppSetupNotice>;
  readonly signedIn: boolean;
}): string {
  if (!input.setupNotice) {
    return "Install the GitHub App, sign in, then use the dashboard to choose one repository, create the setup PR, and run the provider command from your machine.";
  }

  if (!input.signedIn) {
    return "GitHub confirmed the App installation. Sign in once so ReviewRouter can show the repositories you just installed the App on.";
  }

  if (input.installation) {
    return `${input.installation.accountLogin} is linked. Repository metadata normally syncs automatically from GitHub. Open the dashboard to choose a repository and create the setup PR.`;
  }

  return "GitHub confirmed the App installation. ReviewRouter is waiting for the signed GitHub webhook, which normally arrives within a few seconds.";
}

function buildPrimarySetupAction(input: {
  readonly appInstallReturned: boolean;
  readonly appInstallUrl: string | null;
  readonly installation: SetupInstallation | null;
  readonly installationId: string;
  readonly mutationStatusSignedIn: boolean;
  readonly setupAction: string;
  readonly signInCallbackUrl: string;
}): React.ReactNode {
  if (!input.mutationStatusSignedIn && input.installationId) {
    return (
      <GitHubSignInButton
        callbackUrl={input.signInCallbackUrl}
        size="lg"
        className="w-full rounded-2xl sm:min-w-52 sm:w-auto"
      >
        Sign in with GitHub
      </GitHubSignInButton>
    );
  }

  if (input.installation) {
    return (
      <LoadingLinkButton
        href="/dashboard"
        size="lg"
        className="w-full rounded-2xl sm:min-w-44 sm:w-auto"
        pendingLabel="Opening dashboard..."
      >
        Open dashboard
      </LoadingLinkButton>
    );
  }

  if (input.appInstallReturned) {
    return (
      <LoadingLinkButton
        href={buildSetupRefreshHref({
          installationId: input.installationId,
          setupAction: input.setupAction,
        })}
        size="lg"
        className="w-full rounded-2xl sm:min-w-44 sm:w-auto"
        pendingLabel="Refreshing..."
      >
        Refresh install status
      </LoadingLinkButton>
    );
  }

  return (
    <ConnectSourceDialog
      appInstallUrl={input.appInstallUrl}
      triggerLabel="Connect source"
      triggerVariant="solid"
      triggerSize="lg"
      triggerClassName="w-full rounded-2xl sm:min-w-52 sm:w-auto"
    />
  );
}

function buildSecondarySetupAction(input: {
  readonly appInstallReturned: boolean;
  readonly installation: SetupInstallation | null;
  readonly installationId: string;
  readonly mutationStatusSignedIn: boolean;
  readonly signInCallbackUrl: string;
}): React.ReactNode {
  if (!input.mutationStatusSignedIn && !input.installationId) {
    return (
      <GitHubSignInButton
        callbackUrl={input.signInCallbackUrl}
        size="lg"
        variant="outline"
        className="w-full rounded-2xl sm:min-w-36 sm:w-auto"
      >
        Already installed? Sign in
      </GitHubSignInButton>
    );
  }

  if (
    input.mutationStatusSignedIn &&
    !input.installation &&
    !input.appInstallReturned
  ) {
    return (
      <LoadingLinkButton
        href="/dashboard"
        variant="outline"
        size="lg"
        className="w-full rounded-2xl sm:min-w-36 sm:w-auto"
        pendingLabel="Opening dashboard..."
      >
        Open dashboard
      </LoadingLinkButton>
    );
  }

  return null;
}

async function loadSetupInstallation(input: {
  readonly installationId: string;
  readonly workspaceScope: DashboardWorkspaceScope;
}) {
  if (!/^\d+$/.test(input.installationId)) return null;
  if (input.workspaceScope.kind === "none") return null;
  if (
    input.workspaceScope.kind === "workspace_ids" &&
    input.workspaceScope.workspaceIds.length === 0
  ) {
    return null;
  }

  const installation = await getPrisma().gitHubInstallation.findFirst({
    where: {
      githubInstallationId: BigInt(input.installationId),
      ...(input.workspaceScope.kind === "workspace_ids"
        ? { workspaceId: { in: [...input.workspaceScope.workspaceIds] } }
        : {}),
    },
    select: {
      workspaceId: true,
      githubInstallationId: true,
      accountLogin: true,
      accountType: true,
      accountAvatarUrl: true,
      repositorySelection: true,
      workspace: {
        select: { id: true, name: true, slug: true },
      },
      repositories: {
        orderBy: [{ selected: "desc" }, { fullName: "asc" }],
        select: {
          id: true,
          fullName: true,
          defaultBranch: true,
          visibility: true,
          selected: true,
          archived: true,
          setupStatus: true,
          provisioning: {
            orderBy: { updatedAt: "desc" },
            take: 1,
            select: { pullRequestUrl: true },
          },
        },
      },
      _count: { select: { repositories: true } },
    },
  });

  if (!installation) return null;

  return {
    workspace: installation.workspace,
    githubInstallationId: installation.githubInstallationId.toString(),
    accountLogin: installation.accountLogin,
    accountType: installation.accountType,
    accountAvatarUrl: installation.accountAvatarUrl,
    repositorySelection: installation.repositorySelection,
    repositoryCount: installation._count.repositories,
    repositories: installation.repositories.map((repository) => ({
      ...repository,
      setupPullRequestUrl: safeGitHubDashboardLink(
        repository.provisioning[0]?.pullRequestUrl ?? "",
      ),
      provisioning: undefined,
    })),
  };
}
