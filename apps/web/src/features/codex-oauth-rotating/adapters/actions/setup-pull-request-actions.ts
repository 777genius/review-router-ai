"use server";

import {
  WorkflowProvisioningOutcomeError,
  CodexRotatingReviewActionV2Mode,
  codexWorkflowPathForRepository,
  defaultWorkflowPath,
  provisionRepositoryReviewRouterWorkflow,
  type WorkflowSetupGatewayPort,
  ciSecretsWorkflowProviderKind,
  defaultReviewDiscussionMode,
  assertManagedWorkflowSetupOptions,
  requiredWorkflowTransport,
  validateAccountGatewayActionRef,
  reviewRouterWorkflowContract,
} from "@reviewrouter/features-workflow-provisioning";
import { providerApiConfigurationMode } from "@reviewrouter/features-review-config";
import { contextToolsWorkflowSecrets } from "../../../context-tools/adapters/server/context-tools";
import { revalidatePath } from "next/cache";
import { recordAuditEvent } from "@reviewrouter/features-audit-log";
import { PrismaAuditLogRepository } from "@reviewrouter/features-audit-log/composition";
import { resolveApprovedSecretsRuntimeActionRef } from "../../../workflow-provisioning/adapters/server/workflow-provisioning/approved-secrets-action-ref";
import {
  continueCodexRuntimeMigrationSetup,
  readPendingCodexRuntimeMigration,
  withCodexRuntimeMigrationCleanup,
} from "../server/codex-runtime-migration-setup";
import {
  qualifiedGatewayInteractionRuntimeSha,
  isConflictReviewFallbackAllowedForRepository,
  isWorkflowProvisioningEnabled,
  resolveReviewRouterActionRef,
  resolveReviewRouterCodexRotatingActionRef,
} from "@reviewrouter/platform-config";
import { OctokitRepositoryWorkflowProbe } from "@reviewrouter/features-repo-health";
import {
  OctokitWorkflowSetupGateway,
  PrismaWorkflowProvisioningRepository,
  PrismaWorkflowProvisioningTarget,
} from "@reviewrouter/features-workflow-provisioning/composition";
import { PostgresLeaseLock } from "@reviewrouter/platform-locks";
import {
  assertDashboardRepositoryMutationAllowed,
  createGitHubAppInstallationOctokit,
  createGitHubUserOctokit,
  dashboardMutationAccessAuditMetadata,
} from "../../../workspace-access/adapters/server/dashboard-mutations";
import { createDashboardRateLimitPolicy } from "../../../dashboard-mutations/adapters/server/dashboard-rate-limits";
import { assertDashboardEntitlement } from "../../../repository/adapters/server/dashboard-repository-guards";
import { getPrisma } from "../../../../platform/database/prisma";
import {
  AppFirstWorkflowSetupGateway,
  safeWorkflowSetupFallbackReason,
} from "../../../workflow-provisioning/adapters/server/workflow-setup-gateway-fallback";
import { resolveWorkflowPublicApiUrl } from "../../../workflow-provisioning/adapters/server/workflow-public-api-url";
import { isWorkflowSetupAlreadyCurrent } from "../../../workflow-provisioning/adapters/server/workflow-setup-readiness";
import { createCodexRotatingWriterSchemaPolicy } from "../server/codex-rotating-writer-schema-policy-env";
import {
  readFormString,
  readWorkflowStyle,
} from "../../../dashboard-mutations/application/dashboard-action-form-readers";
import {
  dashboardUntrustedWorkflowPathFromError,
  safeDashboardErrorCode,
} from "../../../dashboard-mutations/application/dashboard-error-codes";
import { assertCodexRotatingReviewConfigAllowed } from "../../../provider-setup/adapters/server/dashboard-review-configuration-validation";
import { dashboardReviewConfigurations } from "../../../provider-setup/adapters/server/dashboard-provider-selections";
import {
  resolveDashboardSetupBaseBranch,
  loadResolvedReviewRuntime,
  resolveCodexWorkflowSecretNamespace,
  selectCodexRotatingWriterSchemaVersion,
  resolveCodexRotatingProvisioningActionRef,
  codexRotatingWorkflowSecretInputs,
  resolveCodexRotatingProviderInstanceId,
} from "../server/dashboard-setup-provisioning";
import {
  revalidateDashboard,
  redirectAfterMutation,
} from "../../../dashboard-navigation/adapters/server/dashboard-mutation-navigation";
import { workflowProvisioningOutcomeParams } from "../../../dashboard-mutations/application/workflow-provisioning-outcome-params";

export async function createSetupPullRequestAction(
  formData: FormData,
): Promise<never> {
  const params = await createSetupPullRequestMutation(formData);

  revalidateDashboard();
  revalidatePath("/setup");
  redirectAfterMutation(formData, params);
}

export async function createSetupPullRequestClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await createSetupPullRequestMutation(formData);

  return { params };
}

async function createSetupPullRequestMutation(
  formData: FormData,
): Promise<Record<string, string>> {
  const prisma = getPrisma();
  const repositoryId = readFormString(formData, "repositoryId");
  const workspaceId = readFormString(formData, "workspaceId");
  const workflowStyle = readWorkflowStyle(formData);
  let params: Record<string, string>;
  let auditSubject: {
    readonly actor: string;
    readonly repository: string;
  } | null = null;

  try {
    const repository = await prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
      select: {
        workspaceId: true,
        provider: true,
        githubRepositoryId: true,
        owner: true,
        name: true,
        fullName: true,
        visibility: true,
        defaultBranch: true,
        installation: {
          select: { id: true, githubInstallationId: true },
        },
      },
    });
    if (!repository || repository.workspaceId !== workspaceId) {
      throw new Error("repository_not_found");
    }
    if (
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
      workspaceId,
      githubRepository,
    );
    await assertDashboardEntitlement({
      prisma,
      workspaceId,
      actor: actor.actor,
      feature: "workflow_provisioning",
    });
    auditSubject = { actor: actor.actor, repository: repository.fullName };
    await createDashboardRateLimitPolicy(prisma).assertWorkflowSetupPrAllowed({
      workspaceId,
      repositoryId,
    });
    const resolvedRuntime = await loadResolvedReviewRuntime({
      prisma,
      workspaceId,
      repositoryId,
    });
    const transport = requiredWorkflowTransport(resolvedRuntime.config);
    const discussionMode = defaultReviewDiscussionMode(transport);
    const accountGateway = transport === "gateway";
    const gatewayInteractionRuntimeSha = accountGateway
      ? qualifiedGatewayInteractionRuntimeSha(process.env, {
          workspaceId,
          repositoryId,
        })
      : null;
    const mcpSecrets = accountGateway
      ? await contextToolsWorkflowSecrets(
          workspaceId,
          resolvedRuntime.config.contextTools,
        )
      : undefined;
    const openRouterDirect = transport === "provider_api";
    const providerApiAuthMode = openRouterDirect
      ? providerApiConfigurationMode(resolvedRuntime.config)
      : undefined;
    const managedReview = accountGateway || openRouterDirect;
    assertManagedWorkflowSetupOptions({
      transport,
      workflowStyle,
      discussionMode,
      gatewayInteractionRuntimeAvailable: Boolean(gatewayInteractionRuntimeSha),
    });
    const gatewayActionRef = accountGateway
      ? validateAccountGatewayActionRef(
          process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_ACTION_REF,
        )
      : openRouterDirect
        ? resolveReviewRouterCodexRotatingActionRef()
        : undefined;
    assertCodexRotatingReviewConfigAllowed({
      config: resolvedRuntime.config,
      repository: githubRepository,
    });
    const workflowProviderKind = managedReview
      ? undefined
      : ciSecretsWorkflowProviderKind(resolvedRuntime.config);
    const codexRotatingProviderInstanceId =
      transport === "rotating"
        ? resolveCodexRotatingProviderInstanceId({
            config: resolvedRuntime.config,
            githubRepositoryId: githubRepository.githubRepositoryId.toString(),
            repositoryFullName: repository.fullName,
            repositoryVisibility: repository.visibility,
          })
        : undefined;
    const codexRotatingSecretInputs = codexRotatingProviderInstanceId
      ? codexRotatingWorkflowSecretInputs(resolvedRuntime.config)
      : null;
    const octokit = await createGitHubAppInstallationOctokit(
      githubRepository.installation.githubInstallationId.toString(),
    );
    const setupBaseBranch = await resolveDashboardSetupBaseBranch({
      octokit,
      owner: repository.owner,
      name: repository.name,
      defaultBranch: repository.defaultBranch,
    });
    let setupGateway: WorkflowSetupGatewayPort =
      new AppFirstWorkflowSetupGateway({
        primary: new OctokitWorkflowSetupGateway(octokit),
        ...(actor.accessSource?.source === "repo_manager"
          ? {
              fallback: async () =>
                new OctokitWorkflowSetupGateway(
                  await createGitHubUserOctokit(actor),
                ),
              onFallback: async ({ error }) => {
                await recordAuditEvent(
                  {
                    workspaceId,
                    actor: actor.actor,
                    action: "workflow.setup_pr_app_fallback",
                    targetType: "repository",
                    targetId: repositoryId,
                    metadata: {
                      reason: safeWorkflowSetupFallbackReason(error),
                      ...dashboardMutationAccessAuditMetadata(actor),
                    },
                  },
                  { auditLog: new PrismaAuditLogRepository(prisma) },
                );
              },
            }
          : {}),
      });
    const pendingMigration = codexRotatingProviderInstanceId
      ? await readPendingCodexRuntimeMigration({
          prisma,
          providerInstanceId: codexRotatingProviderInstanceId,
        })
      : null;
    const continueMigration = (sourceActionRef: string) =>
      new PostgresLeaseLock(prisma).withLock(
        `repo:${repositoryId}:workflow-provision`,
        5 * 60_000,
        () =>
          continueCodexRuntimeMigrationSetup({
            prisma,
            workspaceId,
            repositoryId,
            repositoryFullName: repository.fullName,
            githubRepositoryId: githubRepository.githubRepositoryId.toString(),
            githubInstallationId:
              githubRepository.installation.githubInstallationId.toString(),
            defaultBranch: repository.defaultBranch,
            sourceActionRef,
            setupGateway,
          }),
      );
    if (pendingMigration)
      return await continueMigration(pendingMigration.source.actionRef);
    const codexRotatingWorkflowNamespaceInspection =
      codexRotatingProviderInstanceId
        ? await resolveCodexWorkflowSecretNamespace({
            prisma,
            workspaceId,
            repositoryId,
            githubRepositoryId: githubRepository.githubRepositoryId.toString(),
            providerInstanceId: codexRotatingProviderInstanceId,
          })
        : undefined;
    const codexRotatingWorkflowSecretNamespace =
      codexRotatingWorkflowNamespaceInspection?.namespace;
    const codexRotatingV2Provisioning = codexRotatingProviderInstanceId
      ? {
          codexRotatingReviewActionV2Mode: CodexRotatingReviewActionV2Mode.T0,
          codexRotatingWorkflowSchemaVersion:
            await selectCodexRotatingWriterSchemaVersion({
              prisma,
              inspection: codexRotatingWorkflowNamespaceInspection!,
              policy: createCodexRotatingWriterSchemaPolicy(),
            }),
        }
      : null;
    const forkAgenticSandboxEnabled = false;
    const actionRef =
      gatewayActionRef ??
      (codexRotatingProviderInstanceId
        ? await resolveCodexRotatingProvisioningActionRef({
            prisma,
            inspection: codexRotatingWorkflowNamespaceInspection!,
            octokit,
            owner: repository.owner,
            name: repository.name,
            defaultBranch: repository.defaultBranch,
            expectedRepositoryId:
              githubRepository.githubRepositoryId.toString(),
            expectedRepositoryFullName: repository.fullName,
            expectedProviderInstanceId: codexRotatingProviderInstanceId,
          })
        : resolveReviewRouterActionRef());
    if (
      codexRotatingWorkflowNamespaceInspection?.source === "active" &&
      actionRef !== resolveReviewRouterCodexRotatingActionRef()
    ) {
      return await continueMigration(actionRef);
    }
    if (
      codexRotatingWorkflowNamespaceInspection?.source ===
      "confirmed_setup_candidate"
    ) {
      setupGateway = await withCodexRuntimeMigrationCleanup({
        prisma,
        namespaceId:
          codexRotatingWorkflowNamespaceInspection.namespace.namespaceId,
        targetActionRef: actionRef,
        gateway: setupGateway,
      });
    }
    const conflictReviewFallbackAllowed =
      managedReview || codexRotatingProviderInstanceId
        ? false
        : isConflictReviewFallbackAllowedForRepository(repository.fullName);
    const secretsRuntimeActionRef =
      !managedReview &&
      !codexRotatingProviderInstanceId &&
      !conflictReviewFallbackAllowed &&
      workflowStyle === "reusable"
        ? await resolveApprovedSecretsRuntimeActionRef(actionRef, {
            isRegistered: async (commitSha) =>
              !!(await prisma.producerRelease.findFirst({
                where: {
                  actionCommitSha: commitSha,
                  distributionKind: "public_reusable",
                  state: "registered",
                  revokedAt: null,
                },
                select: { producerReleaseId: true },
              })),
            hasSecretsRuntime: async (commitSha) => {
              try {
                const result = await octokit.request(
                  "GET /repos/{owner}/{repo}/contents/{path}",
                  {
                    owner: "777genius",
                    repo: "review-router",
                    path: ".github/workflows/reviewrouter-secrets-runtime.yml",
                    ref: commitSha,
                    request: { timeout: 15000 },
                  },
                );
                return (
                  !Array.isArray(result.data) && result.data.type === "file"
                );
              } catch {
                return false;
              }
            },
          })
        : undefined;
    // Do not newly provision the prepared raw-OAuth Messages transport for a
    // third-party Claude subscription. The approved direct subscription path
    // is the user's GitHub Actions Secret + unmodified Claude Code CLI.
    const claudeSubscriptionActionRef: string | undefined = undefined;
    const workflowPath =
      managedReview || claudeSubscriptionActionRef
        ? reviewRouterWorkflowContract.callerPath
        : codexRotatingProviderInstanceId
          ? codexWorkflowPathForRepository({
              repositoryId: githubRepository.githubRepositoryId.toString(),
              repositoryFullName: repository.fullName,
            })
          : defaultWorkflowPath;
    const workflowReady = await isWorkflowSetupAlreadyCurrent(
      {
        ...(secretsRuntimeActionRef ? { secretsRuntimeActionRef } : {}),
        githubInstallationId:
          githubRepository.installation.githubInstallationId.toString(),
        githubRepositoryId: githubRepository.githubRepositoryId.toString(),
        repositoryFullName: repository.fullName,
        owner: repository.owner,
        name: repository.name,
        defaultBranch: setupBaseBranch,
        actionRef: claudeSubscriptionActionRef ?? actionRef,
        discussionMode,
        ...(accountGateway
          ? {
              codexSessionMode: "account-gateway" as const,
              ...(gatewayInteractionRuntimeSha
                ? { gatewayInteractionRuntimeSha }
                : {}),
              ...(mcpSecrets ? { mcpSecrets } : {}),
            }
          : openRouterDirect
            ? { providerApiAuthMode: providerApiAuthMode! }
            : claudeSubscriptionActionRef
              ? { subscriptionAuthMode: "claude-oauth" as const }
              : {}),
        conflictReviewFallbackEnabled: conflictReviewFallbackAllowed,
        ...(codexRotatingProviderInstanceId
          ? {
              codexRotatingProviderInstanceId,
              codexRotatingWorkflowSecretNamespace:
                codexRotatingWorkflowSecretNamespace!,
              forkAgenticSandboxEnabled,
              ...(codexRotatingSecretInputs ?? {}),
              ...(codexRotatingV2Provisioning ?? {}),
            }
          : {}),
        ...(workflowProviderKind && !claudeSubscriptionActionRef
          ? { providerKind: workflowProviderKind }
          : {}),
      },
      {
        workflowProbe: new OctokitRepositoryWorkflowProbe({
          createRequester: async () => octokit,
        }),
      },
    );

    if (workflowReady) {
      await recordAuditEvent(
        {
          workspaceId,
          actor: actor.actor,
          action: "workflow.setup_pr_skipped",
          targetType: "repository",
          targetId: repositoryId,
          metadata: {
            reason: "workflow_already_current",
            actionVersion: actionRef,
            baseBranch: setupBaseBranch,
            workflowPath,
            ...dashboardMutationAccessAuditMetadata(actor),
          },
        },
        { auditLog: new PrismaAuditLogRepository(prisma) },
      );
      params = {
        notice: "workflow_already_current",
        repository: repository.fullName,
        workspace: workspaceId,
        section: "repositories",
      };
    } else {
      const pullRequest = await new PostgresLeaseLock(prisma).withLock(
        `repo:${repositoryId}:workflow-provision`,
        5 * 60_000,
        async () =>
          provisionRepositoryReviewRouterWorkflow(
            {
              workspaceId,
              installationId: githubRepository.installation.id,
              repositoryId,
              githubRepositoryId:
                githubRepository.githubRepositoryId.toString(),
              repositoryFullName: repository.fullName,
              workflowPath,
              actionRef: claudeSubscriptionActionRef ?? actionRef,
              apiUrl: resolveWorkflowPublicApiUrl(),
              runtimeConfigMode: "oidc",
              ...(accountGateway
                ? {
                    codexSessionMode: "account-gateway" as const,
                    ...(mcpSecrets ? { mcpSecrets } : {}),
                  }
                : openRouterDirect
                  ? { providerApiAuthMode: providerApiAuthMode! }
                  : claudeSubscriptionActionRef
                    ? { subscriptionAuthMode: "claude-oauth" as const }
                    : { staticRuntimeEnv: resolvedRuntime.runtimeEnv }),
              workflowStyle,
              discussionMode,
              conflictReviewFallbackEnabled: conflictReviewFallbackAllowed,
              ...(codexRotatingProviderInstanceId
                ? {
                    codexRotatingProviderInstanceId,
                    codexRotatingWorkflowSecretNamespace:
                      codexRotatingWorkflowSecretNamespace!,
                    forkAgenticSandboxEnabled,
                    ...(codexRotatingV2Provisioning ?? {}),
                  }
                : {}),
              actor: actor.actor,
            },
            {
              targets: new PrismaWorkflowProvisioningTarget(prisma),
              ...(gatewayInteractionRuntimeSha
                ? { gatewayInteractionRuntimeSha }
                : {}),
              ...(secretsRuntimeActionRef ? { secretsRuntimeActionRef } : {}),
              ...(claudeSubscriptionActionRef
                ? { claudeSubscriptionActionRef }
                : {}),
              configurations: dashboardReviewConfigurations(
                prisma,
                actor.userId,
              ),
              trustedGithubRepositoryId:
                githubRepository.githubRepositoryId.toString(),
              setupGateway,
              provisioning: new PrismaWorkflowProvisioningRepository(prisma),
              auditLog: new PrismaAuditLogRepository(prisma),
              enabled: isWorkflowProvisioningEnabled(),
              auditMetadata: dashboardMutationAccessAuditMetadata(actor),
            },
          ),
      );

      params = {
        notice: "setup_pr_ready",
        repository: repository.fullName,
        pr: pullRequest.url,
        branch: pullRequest.baseBranch ?? setupBaseBranch,
        workspace: workspaceId,
        section: "repositories",
      };
    }
  } catch (error) {
    if (error instanceof WorkflowProvisioningOutcomeError) {
      return {
        ...workflowProvisioningOutcomeParams(error),
        workspace: workspaceId,
        section: "repositories",
      };
    }
    const errorCode = safeDashboardErrorCode(error);
    const untrustedWorkflowPath =
      dashboardUntrustedWorkflowPathFromError(error);
    if (auditSubject) {
      try {
        await recordAuditEvent(
          {
            workspaceId,
            actor: auditSubject.actor,
            action: "workflow.setup_pr_failed",
            targetType: "repository",
            targetId: repositoryId,
            metadata: {
              repository: auditSubject.repository,
              errorCode,
              ...(untrustedWorkflowPath
                ? { workflowPath: untrustedWorkflowPath }
                : {}),
            },
          },
          { auditLog: new PrismaAuditLogRepository(prisma) },
        );
      } catch {
        // A failed diagnostics write must not replace the user's own error.
      }
    }
    params = {
      error: errorCode,
      workspace: workspaceId,
      section: "repositories",
    };
  }

  return params;
}
