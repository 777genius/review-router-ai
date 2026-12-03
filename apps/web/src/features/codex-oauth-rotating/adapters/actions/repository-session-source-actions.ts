"use server";

import {
  WorkflowProvisioningOutcomeError,
  CodexRotatingReviewActionV2Mode,
  provisionRepositoryReviewRouterWorkflow,
  provisionHostedPoolRepositoryWorkflow,
  canonicalHostedPoolProviderInstanceId,
} from "@reviewrouter/features-workflow-provisioning";
import { PrismaAuditLogRepository } from "@reviewrouter/features-audit-log/composition";
import {
  isWorkflowProvisioningEnabled,
  isHostedCodexPoolEnabled,
  requireReviewRouterDatabaseRecoveryWitness,
  createGithubHostedPoolActionCatalog,
  resolveHostedPoolActionReleaseForProvision,
} from "@reviewrouter/platform-config";
import {
  OctokitWorkflowSetupGateway,
  PrismaWorkflowProvisioningRepository,
  PrismaWorkflowProvisioningTarget,
} from "@reviewrouter/features-workflow-provisioning/composition";
import { inspectCodexRotatingSetupReadiness } from "@reviewrouter/features-provider-setup";
import { PostgresLeaseLock } from "@reviewrouter/platform-locks";
import {
  assertDashboardRepositoryMutationAllowed,
  createGitHubAppInstallationOctokit,
  createGitHubUserOctokit,
  dashboardMutationAccessAuditMetadata,
} from "../../../workspace-access/adapters/server/dashboard-mutations";
import {
  assertDashboardEntitlement,
  assertRepositoryConfigMutable,
} from "../../../repository/adapters/server/dashboard-repository-guards";
import { getPrisma } from "../../../../platform/database/prisma";
import { AppFirstWorkflowSetupGateway } from "../../../workflow-provisioning/adapters/server/workflow-setup-gateway-fallback";
import { resolveWorkflowPublicApiUrl } from "../../../workflow-provisioning/adapters/server/workflow-public-api-url";
import { PrismaCodexRotatingSetupReadiness } from "@reviewrouter/features-provider-setup/composition";
import { createCodexRotatingWriterSchemaPolicy } from "../server/codex-rotating-writer-schema-policy-env";
import {
  readFormString,
  readNonNegativeInteger,
} from "../../../dashboard-mutations/application/dashboard-action-form-readers";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/application/dashboard-error-codes";
import { assertRepositoryVisibleToGitHubApp } from "../../../provider-setup/application/dashboard-github-verification";
import {
  changeHostedRepositorySessionSource,
  type HostedSessionSource,
} from "../../../hosted-account-pool/adapters/server/hosted-pool-dashboard";
import { createHostedPoolDashboardMutationDependencies } from "../../../hosted-account-pool/adapters/server/hosted-pool-dashboard-dependencies";
import {
  loadResolvedReviewRuntime,
  resolveCodexWorkflowSecretNamespace,
  selectCodexRotatingWriterSchemaVersion,
  resolveCodexRotatingProvisioningActionRef,
} from "../server/dashboard-setup-provisioning";
import { revalidateDashboard } from "../../../dashboard-navigation/adapters/server/dashboard-mutation-navigation";
import { workflowProvisioningOutcomeParams } from "../../../dashboard-mutations/application/workflow-provisioning-outcome-params";

export async function setHostedRepositorySessionSourceClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const workspaceId = readFormString(formData, "workspaceId");
  try {
    const source = readFormString(formData, "source") as HostedSessionSource;
    if (source !== "repository_secret" && source !== "hosted_workspace_pool")
      throw new Error("hosted_session_source_invalid");
    const repositoryId = readFormString(formData, "repositoryId");
    const expectedVersion = readNonNegativeInteger(formData, "expectedVersion");
    const result =
      source === "repository_secret"
        ? {
            activation: "pending" as const,
            setupPullRequest: await provisionPendingRepositoryOwnedWorkflow({
              workspaceId,
              repositoryId,
              expectedBindingRevision: expectedVersion,
            }),
          }
        : await changeHostedRepositorySessionSource(
            {
              workspaceId,
              repositoryId,
              source,
              expectedVersion,
            },
            createHostedPoolDashboardMutationDependencies(),
          );
    const setupPullRequest =
      "setupPullRequest" in result
        ? result.setupPullRequest
        : result.activation === "pending" &&
            result.bindingId &&
            result.bindingRevision
          ? await provisionPendingHostedPoolWorkflow({
              workspaceId,
              repositoryId,
              bindingId: result.bindingId,
              bindingRevision: result.bindingRevision,
            })
          : null;
    revalidateDashboard();
    return {
      params: {
        notice:
          result.activation === "pending"
            ? "hosted_pool_activation_pending"
            : "hosted_pool_source_updated",
        workspace: workspaceId,
        section: "repositories",
        ...(setupPullRequest ? { pr: setupPullRequest.url } : {}),
      },
    };
  } catch (error) {
    if (error instanceof WorkflowProvisioningOutcomeError) {
      revalidateDashboard();
      return {
        params: {
          ...workflowProvisioningOutcomeParams(error),
          workspace: workspaceId,
          section: "repositories",
        },
      };
    }
    return {
      params: {
        error: safeDashboardErrorCode(error),
        workspace: workspaceId,
        section: "repositories",
      },
    };
  }
}

async function provisionPendingHostedPoolWorkflow(input: {
  readonly workspaceId: string;
  readonly repositoryId: string;
  readonly bindingId: string;
  readonly bindingRevision: number;
}) {
  const prisma = getPrisma();
  const repository = await prisma.repositoryConnection.findUnique({
    where: { id: input.repositoryId },
    select: {
      id: true,
      workspaceId: true,
      provider: true,
      githubRepositoryId: true,
      owner: true,
      name: true,
      fullName: true,
      visibility: true,
      defaultBranch: true,
      selected: true,
      archived: true,
      installation: {
        select: { id: true, status: true, githubInstallationId: true },
      },
    },
  });
  if (
    !repository ||
    repository.workspaceId !== input.workspaceId ||
    repository.provider !== "github" ||
    !repository.githubRepositoryId ||
    !repository.installation
  ) {
    throw new Error("repository_not_found");
  }
  const githubRepository = {
    ...repository,
    githubRepositoryId: repository.githubRepositoryId,
    installation: repository.installation,
  };
  const actor = await assertDashboardRepositoryMutationAllowed(
    input.workspaceId,
    githubRepository,
  );
  const octokit = await createGitHubAppInstallationOctokit(
    repository.installation.githubInstallationId.toString(),
  );
  await assertRepositoryVisibleToGitHubApp({
    octokit,
    repository: githubRepository,
  });
  const setupGateway = new AppFirstWorkflowSetupGateway({
    primary: new OctokitWorkflowSetupGateway(octokit),
    ...(actor.accessSource?.source === "repo_manager"
      ? {
          fallback: async () =>
            new OctokitWorkflowSetupGateway(
              await createGitHubUserOctokit(actor),
            ),
        }
      : {}),
  });
  return new PostgresLeaseLock(prisma).withLock(
    `repo:${input.repositoryId}:workflow-provision`,
    5 * 60_000,
    async () => {
      const githubToken =
        process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim();
      const actionRef = (
        await resolveHostedPoolActionReleaseForProvision(
          process.env,
          createGithubHostedPoolActionCatalog(
            githubToken ? { token: githubToken } : {},
          ),
        )
      ).actionRef;
      return provisionHostedPoolRepositoryWorkflow(
        {
          workspaceId: input.workspaceId,
          installationId: githubRepository.installation.id,
          repositoryId: input.repositoryId,
          actionRef,
          apiUrl: resolveWorkflowPublicApiUrl(),
          providerInstanceId: canonicalHostedPoolProviderInstanceId(
            githubRepository.githubRepositoryId.toString(),
          ),
          bindingId: input.bindingId,
          bindingRevision: input.bindingRevision,
          actor: actor.actor,
        },
        {
          targets: new PrismaWorkflowProvisioningTarget(prisma),
          setupGateway,
          provisioning: new PrismaWorkflowProvisioningRepository(prisma),
          auditLog: new PrismaAuditLogRepository(prisma),
          enabled: isWorkflowProvisioningEnabled(),
          auditMetadata: dashboardMutationAccessAuditMetadata(actor),
        },
      );
    },
  );
}

async function provisionPendingRepositoryOwnedWorkflow(input: {
  readonly workspaceId: string;
  readonly repositoryId: string;
  readonly expectedBindingRevision: number;
}) {
  if (!isHostedCodexPoolEnabled())
    throw new Error("hosted_pool_feature_disabled");
  if (input.expectedBindingRevision < 1)
    throw new Error("hosted_pool_binding_revision_conflict");
  const prisma = getPrisma();
  const [repository, binding] = await Promise.all([
    prisma.repositoryConnection.findUnique({
      where: { id: input.repositoryId },
      select: {
        id: true,
        workspaceId: true,
        provider: true,
        githubRepositoryId: true,
        owner: true,
        name: true,
        fullName: true,
        visibility: true,
        defaultBranch: true,
        selected: true,
        archived: true,
        installation: {
          select: { id: true, status: true, githubInstallationId: true },
        },
      },
    }),
    prisma.hostedCodexRepositoryBinding.findFirst({
      where: {
        repositoryConnectionId: input.repositoryId,
        workspaceId: input.workspaceId,
        status: "active",
        revision: BigInt(input.expectedBindingRevision),
        tombstonedAt: null,
      },
      select: { id: true },
    }),
  ]);
  if (
    !repository ||
    !binding ||
    repository.workspaceId !== input.workspaceId ||
    repository.provider !== "github" ||
    !repository.githubRepositoryId ||
    !repository.installation
  ) {
    throw new Error("hosted_pool_binding_revision_conflict");
  }
  const githubRepository = {
    ...repository,
    githubRepositoryId: repository.githubRepositoryId,
    installation: repository.installation,
  };
  assertRepositoryConfigMutable(githubRepository);
  const actor = await assertDashboardRepositoryMutationAllowed(
    input.workspaceId,
    githubRepository,
  );
  await assertDashboardEntitlement({
    prisma,
    workspaceId: input.workspaceId,
    actor: actor.actor,
    feature: "workflow_provisioning",
  });
  await assertDashboardEntitlement({
    prisma,
    workspaceId: input.workspaceId,
    actor: actor.actor,
    feature: "hosted_codex_pool",
  });
  const providerInstanceId = `codex-rotating:${repository.githubRepositoryId.toString()}`;
  await inspectCodexRotatingSetupReadiness(
    {
      workspaceId: input.workspaceId,
      repositoryId: input.repositoryId,
      githubRepositoryId: repository.githubRepositoryId.toString(),
      providerInstanceId,
    },
    {
      readiness: new PrismaCodexRotatingSetupReadiness(
        prisma,
        requireReviewRouterDatabaseRecoveryWitness(),
      ),
    },
  );
  const namespaceInspection = await resolveCodexWorkflowSecretNamespace({
    prisma,
    workspaceId: input.workspaceId,
    repositoryId: input.repositoryId,
    githubRepositoryId: repository.githubRepositoryId.toString(),
    providerInstanceId,
  });
  const writerSchemaVersion = await selectCodexRotatingWriterSchemaVersion({
    prisma,
    inspection: namespaceInspection,
    policy: createCodexRotatingWriterSchemaPolicy(),
  });
  const resolvedRuntime = await loadResolvedReviewRuntime({
    prisma,
    workspaceId: input.workspaceId,
    repositoryId: input.repositoryId,
  });
  const octokit = await createGitHubAppInstallationOctokit(
    repository.installation.githubInstallationId.toString(),
  );
  await assertRepositoryVisibleToGitHubApp({
    octokit,
    repository: githubRepository,
  });
  const actionRef = await resolveCodexRotatingProvisioningActionRef({
    prisma,
    inspection: namespaceInspection,
    octokit,
    owner: repository.owner,
    name: repository.name,
    defaultBranch: repository.defaultBranch,
    expectedRepositoryId: repository.githubRepositoryId.toString(),
    expectedRepositoryFullName: repository.fullName,
    expectedProviderInstanceId: providerInstanceId,
  });
  const setupGateway = new AppFirstWorkflowSetupGateway({
    primary: new OctokitWorkflowSetupGateway(octokit),
    ...(actor.accessSource?.source === "repo_manager"
      ? {
          fallback: async () =>
            new OctokitWorkflowSetupGateway(
              await createGitHubUserOctokit(actor),
            ),
        }
      : {}),
  });
  return new PostgresLeaseLock(prisma).withLock(
    `repo:${input.repositoryId}:workflow-provision`,
    5 * 60_000,
    async () =>
      provisionRepositoryReviewRouterWorkflow(
        {
          workspaceId: input.workspaceId,
          installationId: githubRepository.installation.id,
          repositoryId: input.repositoryId,
          actionRef,
          apiUrl: resolveWorkflowPublicApiUrl(),
          runtimeConfigMode: "oidc",
          staticRuntimeEnv: resolvedRuntime.runtimeEnv,
          codexRotatingProviderInstanceId: providerInstanceId,
          codexRotatingWorkflowSecretNamespace: namespaceInspection.namespace,
          codexRotatingReviewActionV2Mode: CodexRotatingReviewActionV2Mode.T0,
          forkAgenticSandboxEnabled: false,
          codexRotatingWorkflowSchemaVersion: writerSchemaVersion,
          actor: actor.actor,
        },
        {
          targets: new PrismaWorkflowProvisioningTarget(prisma),
          setupGateway,
          provisioning: new PrismaWorkflowProvisioningRepository(prisma),
          auditLog: new PrismaAuditLogRepository(prisma),
          enabled: isWorkflowProvisioningEnabled(),
          auditMetadata: {
            intent: "switch_to_repository_owned_rotating",
            expectedBindingRevision: input.expectedBindingRevision,
            ...dashboardMutationAccessAuditMetadata(actor),
          },
        },
      ),
  );
}
