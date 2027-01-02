import { scmProviderCapability } from "@reviewrouter/shared/scm";
import {
  gitLabReviewConfigurationState,
  presentGitLabReview,
  type GitLabReviewPresentation,
  type GitLabReviewSetupStatus,
} from "@reviewrouter/features-gitlab-integration";
import {
  resolveEffectiveProviderReadiness,
  type EffectiveProviderReadiness,
} from "@reviewrouter/features-provider-setup";
import type { RepositoryHealthStatus } from "@reviewrouter/features-repo-health";
import type {
  EffectiveReviewConfiguration,
  ReviewConfiguration,
} from "@reviewrouter/features-review-config";
import {
  comparableWorkflowRequirement,
  inspectRequiredWorkflowRequirement,
  type WorkflowRequirement,
} from "@reviewrouter/features-workflow-provisioning";
import {
  isGatewayProviderSetupReady,
  type DashboardProviderSetupReadinessRecord,
} from "../../application/dashboard-provider-setup-readiness";
import {
  gatewayReviewV2AuthorizationState,
  type GatewayReviewV2RepositoryReadiness,
} from "../../../account-gateway/server";
import { describeRepositoryHealth } from "../../../repository/server";
import {
  isRepositoryAvailableForSetup,
  repositorySetupState,
  type RepositorySetupState,
} from "../../../repository/public";
import {
  installedReviewRuntimeCompatibility,
  type DashboardRuntimeReleases,
} from "../../../workflow-provisioning/server";
import type {
  AccountsPage,
  AccountsResult,
} from "../../../account-gateway/public";
import {
  isHostedWorkspacePoolSessionReady,
  type HostedPoolRepositoryView,
} from "../../../hosted-account-pool/public";

/**
 * The effective configuration of each repository as the single resolver
 * reads it, including a policy that must be saved again or no provider selection.
 */
export type DashboardRepositoryConfigs = Readonly<{
  effectiveConfigs: ReadonlyMap<
    string,
    ReviewConfiguration | "resave_required" | null
  >;
}>;

export function dashboardRepositoryConfigs(
  repositories: ReadonlyMap<string, EffectiveReviewConfiguration>,
): DashboardRepositoryConfigs {
  return {
    effectiveConfigs: new Map(
      [...repositories].map(
        ([repositoryId, resolved]) =>
          [
            repositoryId,
            resolved.status === "ready"
              ? resolved.config
              : resolved.status === "resave_required"
                ? resolved.status
                : null,
          ] as const,
      ),
    ),
  };
}

export type DashboardReadinessRepository = Readonly<{
  id: string;
  fullName: string;
  provider: string;
  selected: boolean;
  archived: boolean;
  setupStatus: string;
  setupNeedsAttention: boolean;
  gitLabReviewSetupStatus?: GitLabReviewSetupStatus;
  gitLabReviewPresentation?: GitLabReviewPresentation;
  /** What the installed workflow was rendered for; null when not recorded. */
  installedWorkflowRequirement: WorkflowRequirement | null;
  workflowProvisioning?: Readonly<{
    status: string;
    actionVersion: string;
  }> | null;
}>;

export type DashboardRepositoryReadiness<
  Repository extends DashboardReadinessRepository,
> = EffectiveProviderReadiness &
  Readonly<{
    repository: Repository;
    state: RepositorySetupState;
  }>;

/**
 * The one composition of readiness facts: the setup step of each repository
 * row and the state its counts, filter and order use.
 */
export function resolveDashboardRepositoryReadiness<
  Repository extends DashboardReadinessRepository,
>(
  input: DashboardRepositoryConfigs &
    Readonly<{
      repositories: readonly Repository[];
      health: readonly Readonly<{
        repositoryId: string;
        status: RepositoryHealthStatus;
        latestActionHealthReceivedAt?: Date | null;
      }>[];
      providerSetup: readonly DashboardProviderSetupReadinessRecord[];
      hostedRepositories: readonly Pick<
        HostedPoolRepositoryView,
        "id" | "source" | "activation"
      >[];
      gatewayAccounts: AccountsResult<AccountsPage> | undefined;
      gatewayReadiness: ReadonlyMap<string, GatewayReviewV2RepositoryReadiness>;
      runtimeReleases?: DashboardRuntimeReleases | null;
      providerSecretCheckFailedRepositoryFullName: string | null;
    }>,
): readonly DashboardRepositoryReadiness<Repository>[] {
  const healthByRepositoryId = new Map(
    input.health.map((item) => [item.repositoryId, item] as const),
  );
  const hostedByRepositoryId = new Map(
    input.hostedRepositories.map((item) => [item.id, item] as const),
  );
  const providerSetupByRepositoryId = new Map<
    string,
    DashboardProviderSetupReadinessRecord[]
  >();
  for (const item of input.providerSetup) {
    if (!item.repositoryId) continue;
    providerSetupByRepositoryId.set(item.repositoryId, [
      ...(providerSetupByRepositoryId.get(item.repositoryId) ?? []),
      item,
    ]);
  }

  return input.repositories.map((repository) => {
    const configuration = input.effectiveConfigs.get(repository.id);
    const config =
      configuration === "resave_required" ? null : (configuration ?? null);
    const health = healthByRepositoryId.get(repository.id);
    const hosted = hostedByRepositoryId.get(repository.id);
    // A hosted pool binding moves between its hosted and rotating workflows.
    const transition = {
      hostedPoolTransition: hosted?.source === "hosted_workspace_pool",
    };
    const required = config ? knownWorkflowRequirement(config) : null;
    const installed = repository.installedWorkflowRequirement;
    const requiredComparable =
      required && comparableWorkflowRequirement(required, transition);
    const installedComparable =
      installed && comparableWorkflowRequirement(installed, transition);
    const gatewayAuthorization = gatewayReviewV2AuthorizationState(
      input.gatewayReadiness.get(repository.id),
    );
    const gatewayAuthorizationReady = gatewayAuthorization === "ready";
    const readinessGatewayReady = config
      ? isGatewayProviderSetupReady(config, input.gatewayAccounts)
      : false;
    const readiness = resolveEffectiveProviderReadiness({
      providers: config?.providers ?? null,
      requiredWorkflowRequirement: requiredComparable,
      installedWorkflowRequirement: installedComparable,
      runtimeCompatibility: installedReviewRuntimeCompatibility({
        providers: config?.providers ?? null,
        provisioning: repository.workflowProvisioning ?? null,
        requirementMatches:
          requiredComparable !== null &&
          requiredComparable === installedComparable,
        releases: input.runtimeReleases ?? null,
        gatewayAuthorizationReady,
      }),
      setupStatus: repository.setupStatus,
      setupNeedsAttention: repository.setupNeedsAttention,
      healthStatus: health?.status,
      latestActionHealthReceivedAt:
        health?.latestActionHealthReceivedAt ?? null,
      providerSetup: providerSetupByRepositoryId.get(repository.id) ?? [],
      hostedSessionReady: isHostedWorkspacePoolSessionReady(hosted),
      gatewayAccountReady: readinessGatewayReady,
      gatewayAuthorization,
      providerSecretCheckFailed:
        repository.fullName ===
        input.providerSecretCheckFailedRepositoryFullName,
    });
    const healthView = describeRepositoryHealth(readiness.healthStatus);
    const gitLabPresentation =
      scmProviderCapability(repository.provider, "managedReviewSetup") &&
      repository.gitLabReviewSetupStatus
        ? presentGitLabReview({
            setupStatus: repository.gitLabReviewSetupStatus,
            setupIssue: repository.gitLabReviewPresentation?.setupIssue,
            configurationReady: gitLabReviewConfigurationState(
              configuration,
              input.gatewayAccounts?.status === "ok"
                ? readinessGatewayReady
                : undefined,
            ),
            latestSuccess: repository.gitLabReviewPresentation?.latestSuccess,
            latestRun: repository.gitLabReviewPresentation?.latestRun,
            evidenceUnavailable:
              repository.gitLabReviewPresentation?.evidenceUnavailable === true,
          })
        : repository.gitLabReviewPresentation;

    return {
      ...readiness,
      repository: gitLabPresentation
        ? { ...repository, gitLabReviewPresentation: gitLabPresentation }
        : repository,
      state: scmProviderCapability(repository.provider, "managedReviewSetup")
        ? !repository.selected || repository.archived
          ? "unavailable"
          : gitLabPresentation
            ? gitLabPresentation.status === "needs_attention" ||
              gitLabPresentation.status === "paused"
              ? "attention"
              : gitLabPresentation.status === "pending"
                ? "setting_up"
                : gitLabPresentation.status === "verified"
                  ? "ready"
                  : "unverified"
            : repository.setupStatus === "needs_attention" ||
                repository.setupNeedsAttention
              ? "attention"
              : repository.setupStatus === "setup_pr_open"
                ? "setting_up"
                : repository.setupStatus === "configured"
                  ? "unverified"
                  : "not_set_up"
        : repositorySetupState({
            available: isRepositoryAvailableForSetup(repository),
            step: readiness.step,
            healthDanger: healthView.tone === "danger",
            healthBlocksReview: healthView.blocksReview,
            setupNeedsAttention: repository.setupNeedsAttention,
            gatewayAuthorization: readiness.gatewayAuthorization,
            gatewayAccountsRead: input.gatewayAccounts?.status === "ok",
            setupStarted:
              repository.workflowProvisioning != null ||
              repository.setupStatus !== "not_configured",
          }),
    };
  });
}

/** Repositories whose readiness depends on Account Gateway facts. */
export function gatewayReviewRepositoryIds(
  input: DashboardRepositoryConfigs &
    Readonly<{ repositoryIds: readonly string[] }>,
): string[] {
  return input.repositoryIds.filter((repositoryId) => {
    const configuration = input.effectiveConfigs.get(repositoryId);
    return (
      configuration &&
      configuration !== "resave_required" &&
      configuration.providers.some(
        (provider) => provider.authMode === "codex_account_gateway",
      )
    );
  });
}

function knownWorkflowRequirement(
  config: ReviewConfiguration,
): WorkflowRequirement | null {
  try {
    const requirement = inspectRequiredWorkflowRequirement(config);
    return typeof requirement === "string" ? requirement : null;
  } catch {
    // Setup refuses an unsupported provider mix with its own error.
    return null;
  }
}
