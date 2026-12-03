"use server";

import { requireReviewRouterDatabaseRecoveryWitness } from "@reviewrouter/platform-config";
import { inspectCodexRotatingSetupReadiness } from "@reviewrouter/features-provider-setup";
import {
  assertDashboardRepositoryMutationAllowed,
  createGitHubAppInstallationOctokit,
} from "../../../workspace-access/adapters/server/dashboard-mutations";
import {
  assertDashboardEntitlement,
  loadDashboardRepository,
} from "../../../repository/adapters/server/dashboard-repository-guards";
import { getPrisma } from "../../../../platform/database/prisma";
import { PrismaCodexRotatingSetupReadiness } from "@reviewrouter/features-provider-setup/composition";
import {
  providerSecretAvailabilityStatusForError,
  providerSecretNamesForAuthMode,
  readFormString,
  readProviderSetupSelection,
} from "../../../dashboard-mutations/application/dashboard-action-form-readers";
import {
  checkProviderSecretAvailability,
  assertRepositoryVisibleToGitHubApp,
} from "../../application/dashboard-github-verification";
import { assertCodexRotatingProviderSetupAllowed } from "../server/dashboard-review-configuration-validation";

export async function checkProviderRepositorySecretClientAction(
  formData: FormData,
): Promise<{
  readonly status:
    | "available_repository"
    | "available_organization"
    | "not_available_to_repository"
    | "missing"
    | "permission_required"
    | "unknown";
}> {
  const prisma = getPrisma();
  const workspaceId = readFormString(formData, "workspaceId");
  const repositoryId = readFormString(formData, "repositoryId");
  const providerSetup = readProviderSetupSelection(formData);
  const rotatingCodex =
    providerSetup.authMode === "codex_subscription_oauth_rotating";
  const secretNames = rotatingCodex
    ? []
    : providerSecretNamesForAuthMode(providerSetup.authMode);

  try {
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

    if (rotatingCodex) {
      try {
        await inspectCodexRotatingSetupReadiness(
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
        return { status: "available_repository" };
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === "codex_rotating_setup_not_ready"
        ) {
          return { status: "missing" };
        }
        throw error;
      }
    }

    const octokit = await createGitHubAppInstallationOctokit(
      repository.installation.githubInstallationId.toString(),
    );
    await assertRepositoryVisibleToGitHubApp({ octokit, repository });

    return await checkProviderSecretAvailability({
      octokit,
      repository,
      secretNames,
      allowOrganizationSecrets: actor.accessSource?.source !== "repo_manager",
    });
  } catch (error) {
    const status = providerSecretAvailabilityStatusForError(error);
    if (status) return { status };

    return { status: "unknown" };
  }
}
