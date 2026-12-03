"use server";

import { recordAuditEvent } from "@reviewrouter/features-audit-log";
import { PrismaAuditLogRepository } from "@reviewrouter/features-audit-log/composition";
import { requireReviewRouterDatabaseRecoveryWitness } from "@reviewrouter/platform-config";
import { confirmCodexRotatingSetupReadiness } from "@reviewrouter/features-provider-setup";
import {
  assertDashboardRepositoryMutationAllowed,
  createGitHubAppInstallationOctokit,
  dashboardMutationAccessAuditMetadata,
} from "../../../workspace-access/adapters/server/dashboard-mutations";
import { createDashboardRateLimitPolicy } from "../../../dashboard-mutations/adapters/server/dashboard-rate-limits";
import {
  assertDashboardEntitlement,
  assertRepositoryConfigMutable,
  loadDashboardRepository,
} from "../../../repository/adapters/server/dashboard-repository-guards";
import { getPrisma } from "../../../../platform/database/prisma";
import { resolveWorkflowPublicApiUrl } from "../../../workflow-provisioning/adapters/server/workflow-public-api-url";
import { activateConfirmedCodexNamespaceAfterWorkflowMerge } from "../server/codex-rotating-workflow-activation";
import { PrismaCodexRotatingSetupReadiness } from "@reviewrouter/features-provider-setup/composition";
import { createCodexRotatingWriterSchemaPolicy } from "../server/codex-rotating-writer-schema-policy-env";
import {
  providerSecretNamesForAuthMode,
  providerSetupStateForSecretCheckError,
  readFormString,
  readProviderSecretScope,
  readProviderSetupConfirmationMode,
  readProviderSetupSelection,
} from "../../../dashboard-mutations/application/dashboard-action-form-readers";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/application/dashboard-error-codes";
import {
  verifyProviderSecrets,
  assertRepositoryVisibleToGitHubApp,
} from "../../../provider-setup/application/dashboard-github-verification";
import { assertCodexRotatingProviderSetupAllowed } from "../../../provider-setup/adapters/server/dashboard-review-configuration-validation";

export async function confirmProviderSecretSetupClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await confirmProviderSecretSetupMutation(formData);

  return { params };
}

async function confirmProviderSecretSetupMutation(
  formData: FormData,
): Promise<Record<string, string>> {
  const prisma = getPrisma();
  const workspaceId = readFormString(formData, "workspaceId");
  const repositoryId = readFormString(formData, "repositoryId");
  const providerSetup = readProviderSetupSelection(formData);
  const secretScope = readProviderSecretScope(formData);
  const confirmationMode = readProviderSetupConfirmationMode(formData);
  const rotatingCodex =
    providerSetup.authMode === "codex_subscription_oauth_rotating";
  const secretNames = rotatingCodex
    ? []
    : providerSecretNamesForAuthMode(providerSetup.authMode);
  let params: Record<string, string>;

  try {
    const writerSchemaPolicy = createCodexRotatingWriterSchemaPolicy();
    const repository = await loadDashboardRepository({
      prisma,
      workspaceId,
      repositoryId,
    });
    assertCodexRotatingProviderSetupAllowed({
      providerSetup,
      repositoryFullName: repository.fullName,
      repositoryVisibility: repository.visibility,
    });
    assertRepositoryConfigMutable(repository);

    const actor = await assertDashboardRepositoryMutationAllowed(
      workspaceId,
      repository,
    );
    await assertDashboardEntitlement({
      prisma,
      workspaceId,
      actor: actor.actor,
      feature: "action_control_plane",
    });
    await createDashboardRateLimitPolicy(prisma).assertReviewConfigSaveAllowed({
      workspaceId,
      resourceId: repositoryId,
    });
    if (
      actor.accessSource?.source === "repo_manager" &&
      secretScope !== "repository"
    ) {
      throw new Error("organization_secret_scope_forbidden");
    }
    let rotatingReadiness:
      | Awaited<ReturnType<typeof confirmCodexRotatingSetupReadiness>>
      | undefined;
    if (rotatingCodex) {
      if (secretScope !== "repository" || confirmationMode !== "verified") {
        throw new Error("codex_rotating_setup_not_ready");
      }
      const octokit = await createGitHubAppInstallationOctokit(
        repository.installation.githubInstallationId.toString(),
      );
      await assertRepositoryVisibleToGitHubApp({ octokit, repository });
      await activateConfirmedCodexNamespaceAfterWorkflowMerge({
        prisma,
        octokit,
        workspaceId,
        repositoryId,
        githubRepositoryId: repository.githubRepositoryId.toString(),
        owner: repository.owner,
        name: repository.name,
        defaultBranch: repository.defaultBranch,
        expectedRepositoryFullName: repository.fullName,
        expectedApiUrl: resolveWorkflowPublicApiUrl(),
        writerSchemaPolicy,
      });
      rotatingReadiness = await confirmCodexRotatingSetupReadiness(
        {
          workspaceId,
          repositoryId,
          githubRepositoryId: repository.githubRepositoryId.toString(),
          providerInstanceId: `codex-rotating:${repository.githubRepositoryId.toString()}`,
        },
        {
          readiness: new PrismaCodexRotatingSetupReadiness(
            prisma,
            requireReviewRouterDatabaseRecoveryWitness(),
          ),
        },
      );
    } else {
      if (confirmationMode === "verified") {
        const octokit = await createGitHubAppInstallationOctokit(
          repository.installation.githubInstallationId.toString(),
        );
        await assertRepositoryVisibleToGitHubApp({ octokit, repository });
        await verifyProviderSecrets({
          octokit,
          repository,
          secretNames,
          secretScope,
        });
      }

      await prisma.providerSetupState.upsert({
        where: {
          workspaceId_targetKey_providerKind_authMode: {
            workspaceId,
            targetKey: `repo:${repositoryId}`,
            providerKind: providerSetup.providerKind,
            authMode: providerSetup.authMode,
          },
        },
        update: {
          repositoryId,
          state: "configured",
        },
        create: {
          workspaceId,
          repositoryId,
          targetKey: `repo:${repositoryId}`,
          providerKind: providerSetup.providerKind,
          authMode: providerSetup.authMode,
          state: "configured",
        },
      });
    }
    await recordAuditEvent(
      {
        workspaceId,
        actor: actor.actor,
        action: "provider_secret_setup.confirmed",
        targetType: "repository",
        targetId: repositoryId,
        metadata: {
          repository: repository.fullName,
          providerKind: providerSetup.providerKind,
          authMode: providerSetup.authMode,
          confirmationMode,
          credentialScope: secretScope,
          requiredCredentialCount: rotatingCodex ? 1 : secretNames.length,
          ...(rotatingReadiness
            ? {
                readinessSource: "versioned_namespace_activation",
                namespaceEpoch: rotatingReadiness.namespaceEpoch.toString(10),
              }
            : {}),
          ...dashboardMutationAccessAuditMetadata(actor),
        },
      },
      { auditLog: new PrismaAuditLogRepository(prisma) },
    );

    params = {
      notice: "provider_setup_confirmed",
      repository: repository.fullName,
      workspace: workspaceId,
      section: "repositories",
    };
  } catch (error) {
    const failedState =
      rotatingCodex &&
      error instanceof Error &&
      error.message === "codex_rotating_setup_not_ready"
        ? "stale_or_invalid"
        : providerSetupStateForSecretCheckError(error);
    if (failedState) {
      await prisma.providerSetupState.updateMany({
        where: {
          workspaceId,
          targetKey: `repo:${repositoryId}`,
          providerKind: providerSetup.providerKind,
          authMode: providerSetup.authMode,
        },
        data: {
          repositoryId,
          state: failedState,
        },
      });
    }
    params = {
      error: safeDashboardErrorCode(error),
      workspace: workspaceId,
      section: "repositories",
    };
  }

  return params;
}
