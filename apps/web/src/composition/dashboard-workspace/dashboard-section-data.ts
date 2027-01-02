import { scmProviderCapability } from "@reviewrouter/shared/scm";
import {
  inspectConfiguredRuntimeMigrationTarget,
  resolveWorkflowPublicApiUrl,
  readDashboardRuntimeReleases,
} from "../../features/workflow-provisioning/server";
import {
  readGatewayReviewV2RepositoryReadiness,
  type GatewayReviewV2RepositoryReadiness,
} from "../../features/account-gateway/server";
import { createPrismaReviewRunControlRepositories } from "@reviewrouter/features-review-run-control/composition";
import {
  isHostedCodexPoolEnabled,
  requireReviewRouterDatabaseRecoveryWitness,
  resolveReviewRouterActionRef,
} from "@reviewrouter/platform-config";
import { PrismaRepositoryConnectionRepository } from "@reviewrouter/features-repositories";
import {
  listWorkspaceRepositoryHealth,
  PrismaRepositoryHealthRepository,
} from "@reviewrouter/features-repo-health";
import {
  evaluateFeatureEntitlement,
  freeBetaEntitlement,
  PrismaEntitlementRepository,
} from "@reviewrouter/features-entitlements";
import { PrismaAuditLogRepository } from "@reviewrouter/features-audit-log/composition";
import { PrismaHostedPoolQuery } from "@reviewrouter/features-hosted-account-pool";
import {
  listWorkspaceOutboxFailures,
  PrismaOutboxEventRepository,
} from "@reviewrouter/features-outbox";
import { PrismaOrgRulesetProvisioningRepository } from "@reviewrouter/features-org-ruleset-provisioning";
import { listRepositoryWorkflowProvisioning } from "@reviewrouter/features-workflow-provisioning";
import { PrismaWorkflowProvisioningQuery } from "@reviewrouter/features-workflow-provisioning/composition";
import {
  readyReviewConfiguration,
  resolveEffectiveReviewConfigurations,
} from "@reviewrouter/features-review-config";
import {
  PrismaReviewPolicyHeadReader,
  PrismaWorkspaceReviewSettings,
} from "@reviewrouter/features-review-config/composition";
import {
  getWorkspaceSupportDiagnostics,
  PrismaSupportDiagnosticsRepository,
} from "@reviewrouter/features-support-diagnostics";
import {
  canDashboardActorAdminWorkspace,
  getDashboardSignedInActor,
  type DashboardMutationActor,
} from "../../features/workspace-access/server";
import { getPrisma } from "../../platform/database/prisma";
import {
  type DashboardRepositoryAccessScope,
  loadRepositoryScanSnapshot,
} from "../../features/repository/server";
import { loadOrganizationSecretPolicy } from "../../features/source-connections/server";
import {
  loadProviderListView,
  gatewayReviewRepositoryIds,
} from "../../features/provider-setup/server";
import { deriveDashboardProviderSetupReadiness } from "../../features/codex-oauth-rotating/server";
import { PrismaCodexRotatingSetupReadiness } from "@reviewrouter/features-provider-setup/composition";
import type { DashboardSection } from "../../features/dashboard-navigation/public";
import type { ProviderListView } from "../../features/provider-setup/public";
import { loadHostedPoolDashboardView } from "../../features/hosted-account-pool/server";
import type { DashboardWorkspaceSummary } from "../../features/source-connections/public";
import { dashboardProviderProfiles } from "../../features/provider-catalog/server";
import { presentGitLabReview } from "../../features/source-connections/public";
import { readGitLabReviewEvidence } from "../../features/source-connections/server";
import {
  type DashboardWorkspaceData,
  repositoryEffectiveConfigs,
} from "./dashboard-workspace-data";
import {
  projectGitLabManagedRepositoryStatus,
  readSupportedGitLabRuntimeImages,
} from "./gitlab-managed-repository-status";

export async function loadDashboardSectionData(
  selectedWorkspace: DashboardWorkspaceSummary,
  section: DashboardSection,
  repositoryAccess: DashboardRepositoryAccessScope,
  supportAudit?: {
    readonly actor: string;
    readonly reason: "local_admin_override" | "workspace_admin";
  },
  signedInActor: DashboardMutationActor | null = null,
): Promise<DashboardWorkspaceData> {
  const prisma = getPrisma();
  const workspace = selectedWorkspace.workspace;
  const needsReadiness =
    section === "repositories" || section === "diagnostics";
  const needsConfig = needsReadiness || section === "policy";
  const runtimeReleasesPromise = needsReadiness
    ? readDashboardRuntimeReleases({
        inspectRuntimeMigrationTarget: inspectConfiguredRuntimeMigrationTarget,
        env: process.env,
        releases:
          createPrismaReviewRunControlRepositories(prisma).producerReleases,
      })
    : Promise.resolve(null);
  const repositoryStore = new PrismaRepositoryConnectionRepository(prisma);
  const healthStore = new PrismaRepositoryHealthRepository(prisma);
  const entitlementStore = new PrismaEntitlementRepository(prisma);
  const outboxStore = new PrismaOutboxEventRepository(prisma);
  const diagnosticsStore = new PrismaSupportDiagnosticsRepository(prisma);
  const orgRulesetStore = new PrismaOrgRulesetProvisioningRepository(prisma);

  const hasWorkspaceWideAccess = selectedWorkspace.hasWorkspaceWideAccess;
  const independentReadsPromise = Promise.all([
    needsReadiness
      ? listWorkspaceRepositoryHealth(
          {
            workspaceId: workspace.id,
            expectedActionRef: resolveReviewRouterActionRef(),
            workflowProbeMaxRepositories: 0,
          },
          { repositories: healthStore },
        )
      : Promise.resolve([]),
    section === "repositories" && hasWorkspaceWideAccess
      ? orgRulesetStore.findByWorkspaceId(workspace.id)
      : Promise.resolve(null),
    hasWorkspaceWideAccess
      ? Promise.all(
          workspace.installations.map(async (installation) => ({
            ...installation,
            githubInstallationId: installation.githubInstallationId.toString(),
            organizationSecretPolicy:
              section === "repositories"
                ? await loadOrganizationSecretPolicy({
                    ...installation,
                    githubInstallationId: BigInt(
                      installation.githubInstallationId,
                    ),
                  })
                : null,
          })),
        )
      : Promise.resolve(null),
  ]);
  // The repository barrier can remain pending after an independent read fails.
  // Observe that rejection now; the awaited aggregate below still propagates it.
  void independentReadsPromise.catch(() => {});

  // Before the list: every repository of a scan read as finished is in it.
  // Progress is auxiliary, so a failed read keeps the plain list.
  const repositoryScanSnapshot =
    section === "repositories" && hasWorkspaceWideAccess
      ? await loadRepositoryScanSnapshot({
          prisma,
          workspaceId: workspace.id,
        }).catch(() => {
          console.error("repository_scan_read_failed", {
            workspaceId: workspace.id,
          });
          return null;
        })
      : null;
  const [repositories, storedEntitlement] = await Promise.all([
    section === "setup"
      ? Promise.resolve([])
      : repositoryStore.listWorkspaceRepositories(workspace.id),
    entitlementStore.findWorkspaceEntitlement(workspace.id),
  ]);
  const allowedRepositories = hasWorkspaceWideAccess
    ? repositories
    : repositories.filter((repository) =>
        repositoryAccess.repositoryIds.has(repository.id),
      );
  const visibleRepositories: DashboardWorkspaceData["repositories"] =
    needsReadiness
      ? await projectGitLabManagedRepositoryStatus(
          prisma,
          workspace.id,
          allowedRepositories,
          readSupportedGitLabRuntimeImages(process.env),
          signedInActor?.userId ?? null,
          resolveWorkflowPublicApiUrl(),
        )
      : allowedRepositories;
  const visibleRepositoryIds = new Set(
    visibleRepositories.map((repository) => repository.id),
  );
  const entitlement = storedEntitlement ?? freeBetaEntitlement(workspace.id);
  const repositoryIds = visibleRepositories.map((repository) => repository.id);
  const visibleRepositoryOwners = new Set(
    visibleRepositories.map((repository) => repository.owner.toLowerCase()),
  );
  const visibleInstallations = hasWorkspaceWideAccess
    ? workspace.installations
    : workspace.installations.filter((installation) =>
        visibleRepositoryOwners.has(installation.accountLogin.toLowerCase()),
      );
  const providerSetupPromise = needsReadiness
    ? prisma.providerSetupState
        .findMany({
          where: {
            workspaceId: workspace.id,
            repositoryId: { in: repositoryIds },
          },
          select: {
            repositoryId: true,
            providerKind: true,
            authMode: true,
            state: true,
            updatedAt: true,
          },
        })
        .then((providerSetup) =>
          deriveDashboardProviderSetupReadiness({
            providerSetup,
            repositories: visibleRepositories,
            workspaceId: workspace.id,
            readiness: new PrismaCodexRotatingSetupReadiness(
              prisma,
              requireReviewRouterDatabaseRecoveryWitness(),
            ),
          }),
        )
    : Promise.resolve([]);
  const [
    [workspaceHealth, orgRuleset, workspaceWideInstallations],
    [
      policies,
      providerProfiles,
      hostedPool,
      outboxFailures,
      provisioning,
      providerSetup,
      supportDiagnostics,
    ],
  ] = await Promise.all([
    independentReadsPromise,
    Promise.all([
      // Head versions come from the same read as the parsed policy, so an opaque
      // head keeps its own CAS revision and never borrows a later one.
      needsConfig
        ? resolveEffectiveReviewConfigurations(
            { workspaceId: workspace.id, repositoryIds },
            { policyHeads: new PrismaReviewPolicyHeadReader(prisma) },
          )
        : Promise.resolve(null),
      needsConfig
        ? dashboardProviderProfiles(prisma).list(workspace.id)
        : Promise.resolve([]),
      loadHostedPoolDashboardView({
        workspaceId: workspace.id,
        repositories: needsReadiness
          ? visibleRepositories.map((repository) => ({
              id: repository.id,
              fullName: repository.fullName,
              visibility: repository.visibility,
            }))
          : [],
        featureEnabled:
          (needsReadiness || section === "setup") && isHostedCodexPoolEnabled(),
        entitled: evaluateFeatureEntitlement({
          entitlement,
          feature: "hosted_codex_pool",
        }).allowed,
        queries: new PrismaHostedPoolQuery(prisma),
      }),
      section === "diagnostics" && hasWorkspaceWideAccess
        ? listWorkspaceOutboxFailures(
            { workspaceId: workspace.id, limit: 5 },
            { outbox: outboxStore },
          )
        : Promise.resolve([]),
      needsReadiness
        ? listRepositoryWorkflowProvisioning(
            { workspaceId: workspace.id, repositoryIds },
            { provisioning: new PrismaWorkflowProvisioningQuery(prisma) },
          )
        : Promise.resolve([]),
      providerSetupPromise,
      section === "diagnostics" && hasWorkspaceWideAccess
        ? getWorkspaceSupportDiagnostics(
            {
              workspaceId: workspace.id,
              checkedAt: new Date(),
              ...(supportAudit ? { audit: supportAudit } : {}),
            },
            {
              diagnostics: diagnosticsStore,
              ...(supportAudit
                ? { auditLog: new PrismaAuditLogRepository(prisma) }
                : {}),
            },
          )
        : Promise.resolve(null),
    ]),
  ]);
  const dashboardInstallations =
    workspaceWideInstallations ??
    visibleInstallations.map((installation) => ({
      ...installation,
      githubInstallationId: installation.githubInstallationId.toString(),
      organizationSecretPolicy: null,
    }));
  const health = workspaceHealth.filter((item) =>
    visibleRepositoryIds.has(item.repositoryId),
  );
  const reviewConfig = policies
    ? readyReviewConfiguration(policies.workspace)
    : null;
  const repositoryConfigs = repositoryIds.map((repositoryId) => {
    const policy = policies?.repositories.get(repositoryId);
    return {
      repositoryId,
      config:
        policy?.status === "ready" && policy.source === "repository"
          ? readyReviewConfiguration(policy)
          : null,
      effective: policy?.status === "ready" ? policy.config : null,
      status: policy?.status ?? null,
      expectedVersion: policy?.repositoryVersion ?? null,
      policy: policies?.repositoryPolicies.get(repositoryId) ?? null,
    };
  });
  const gatewayReadiness = needsReadiness
    ? await readGatewayReviewV2RepositoryReadiness({
        prisma,
        workspaceId: workspace.id,
        repositoryIds: gatewayReviewRepositoryIds({
          repositoryIds,
          ...repositoryEffectiveConfigs(repositoryConfigs),
        }),
      })
    : new Map<string, GatewayReviewV2RepositoryReadiness>();

  const gitLabEvidence =
    needsReadiness && policies
      ? await readGitLabReviewEvidence({
          prisma,
          workspaceId: workspace.id,
          repositories: visibleRepositories,
          configurations: policies.repositories,
        }).catch(() => null)
      : new Map();
  const presentedRepositories = visibleRepositories.map((repository) => {
    if (
      !scmProviderCapability(repository.provider, "managedReviewSetup") ||
      !("gitLabReviewSetupStatus" in repository)
    )
      return repository;
    const status = repository.gitLabReviewSetupStatus;
    if (!status) return repository;
    const evidence = gitLabEvidence?.get(repository.id);
    return {
      ...repository,
      gitLabReviewPresentation: presentGitLabReview({
        setupStatus: status,
        setupIssue: repository.gitLabReviewPresentation?.setupIssue,
        configurationReady: undefined,
        latestSuccess: evidence?.latestSuccess,
        latestRun: evidence?.latestRun,
        evidenceUnavailable: gitLabEvidence === null,
      }),
    };
  });

  const auditEvents =
    section === "diagnostics" && hasWorkspaceWideAccess
      ? ((
          await prisma.workspace.findUnique({
            where: { id: workspace.id },
            select: {
              auditEvents: {
                orderBy: { createdAt: "desc" },
                take: 5,
                select: {
                  action: true,
                  actor: true,
                  targetType: true,
                  createdAt: true,
                },
              },
            },
          })
        )?.auditEvents ?? [])
      : [];
  const providerList =
    section === "providers" && hasWorkspaceWideAccess
      ? await loadDashboardProviderList(workspace.id, signedInActor)
      : null;
  // Only owners and admins set the default; the repositories section offers
  // the action only to them.
  const canSetDefaultProvider =
    section === "repositories" && hasWorkspaceWideAccess
      ? await canDashboardActorAdminWorkspace({
          actor: signedInActor,
          workspaceId: workspace.id,
        })
      : false;
  const otherSettings =
    section === "other" || section === "repositories"
      ? {
          ...(await new PrismaWorkspaceReviewSettings(prisma).otherSettings(
            workspace.id,
          )),
          canEditOtherSettings: await canDashboardActorAdminWorkspace({
            actor: signedInActor,
            workspaceId: workspace.id,
          }),
        }
      : {};
  return {
    ...otherSettings,
    runtimeReleases: await runtimeReleasesPromise,
    providerList,
    canSetDefaultProvider,
    hasWorkspaceWideAccess,
    workspace: {
      id: workspace.id,
      name: workspace.name,
      slug: workspace.slug,
      installations: dashboardInstallations,
      gitLabInstallations: hasWorkspaceWideAccess
        ? workspace.gitLabInstallations
        : [],
      auditEvents,
    },
    repositoryCount:
      section === "setup"
        ? selectedWorkspace.repositoryCount
        : hasWorkspaceWideAccess
          ? repositories.length
          : visibleRepositories.length,
    repositories: presentedRepositories,
    provisioning,
    providerSetup,
    gatewayReadiness,
    entitlement,
    health,
    reviewConfig,
    reviewConfigStatus: policies?.workspace.status ?? null,
    reviewConfigExpectedVersion: policies?.workspace.workspaceVersion ?? null,
    workspacePolicy: policies?.workspacePolicy ?? null,
    providerProfiles: new Map(
      providerProfiles.map((profile) => [profile.id, profile] as const),
    ),
    repositoryConfigs,
    outboxFailures,
    supportDiagnostics,
    orgRuleset,
    hostedPool,
    repositoryScan: repositoryScanSnapshot
      ? {
          // Scopes the client cache; the polled route authorizes by session.
          actorId: signedInActor?.userId ?? "signed-out",
          snapshot: repositoryScanSnapshot,
        }
      : null,
  };
}

/**
 * The Providers list of the signed-in user. Read-only sessions (changes
 * off) still see it; the list then shows every action as unavailable.
 */
async function loadDashboardProviderList(
  workspaceId: string,
  signedInActor: DashboardMutationActor | null,
): Promise<ProviderListView | null> {
  const actor =
    signedInActor ?? (await getDashboardSignedInActor({ readOnly: true }));
  if (!actor) return null;
  return loadProviderListView({ prisma: getPrisma(), workspaceId, actor });
}
