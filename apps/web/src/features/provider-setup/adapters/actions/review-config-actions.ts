"use server";

import {
  saveRepositoryReviewSettings,
  saveWorkspaceReviewSettings,
  type RepositoryReviewSettings,
} from "@reviewrouter/features-review-config";
import {
  assertDashboardMutationAllowed,
  assertDashboardRepositoryConfigMutationAllowed,
  dashboardMutationAccessAuditMetadata,
} from "../../../workspace-access/adapters/server/dashboard-mutations";
import { createDashboardRateLimitPolicy } from "../../../dashboard-mutations/adapters/server/dashboard-rate-limits";
import {
  assertDashboardEntitlement,
  assertGatewayReviewActorUnchanged,
  assertRepositoryConfigMutable,
  loadDashboardRepository,
} from "../../../repository/adapters/server/dashboard-repository-guards";
import { getPrisma } from "../../../../platform/database/prisma";
import {
  readFormString,
  readRepositoryReviewSettingsForm,
  readReviewPolicyExpectedVersion,
  readWorkspaceReviewSettingsForm,
} from "../../../dashboard-mutations/application/dashboard-action-form-readers";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/application/dashboard-error-codes";
import {
  dashboardProviderActor,
  dashboardRepositoryCapability,
  dashboardSelectionDependencies,
} from "../server/dashboard-provider-selections";
import {
  revalidateDashboard,
  redirectWithParams,
} from "../../../dashboard-navigation/adapters/server/dashboard-mutation-navigation";

export async function saveWorkspaceReviewConfigAction(
  formData: FormData,
): Promise<never> {
  const params = await saveWorkspaceReviewConfigMutation(formData);

  revalidateDashboard();
  redirectWithParams(params);
}

export async function saveWorkspaceReviewConfigClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await saveWorkspaceReviewConfigMutation(formData);

  return { params };
}

async function saveWorkspaceReviewConfigMutation(
  formData: FormData,
): Promise<Record<string, string>> {
  const prisma = getPrisma();
  const workspaceId = readFormString(formData, "workspaceId");
  let params: Record<string, string>;

  try {
    const actor = await assertDashboardMutationAllowed(workspaceId);
    await assertDashboardEntitlement({
      prisma,
      workspaceId,
      actor: actor.actor,
      feature: "action_control_plane",
    });
    await createDashboardRateLimitPolicy(prisma).assertReviewConfigSaveAllowed({
      workspaceId,
    });
    const saved = await saveWorkspaceReviewSettings(
      {
        workspaceId,
        actor: dashboardProviderActor(actor),
        settings: readWorkspaceReviewSettingsForm(formData),
        expectedVersion: readReviewPolicyExpectedVersion(formData),
        auditMetadata: dashboardMutationAccessAuditMetadata(actor),
      },
      dashboardSelectionDependencies({
        prisma,
        workspaceId,
        actor,
        repositories: new Map(),
        recheck: async () =>
          assertGatewayReviewActorUnchanged(
            actor,
            await assertDashboardMutationAllowed(workspaceId),
          ),
      }),
    );

    params = {
      notice: "review_config_saved",
      version: String(saved.version),
      workspace: workspaceId,
      section: "policy",
    };
  } catch (error) {
    params = {
      error: safeDashboardErrorCode(error),
      workspace: workspaceId,
      section: "policy",
    };
  }

  return params;
}

export async function saveRepositoryReviewConfigAction(
  formData: FormData,
): Promise<never> {
  const params = await saveRepositoryReviewConfigMutation(formData);

  revalidateDashboard();
  redirectWithParams(params);
}

export async function saveRepositoryReviewConfigClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await saveRepositoryReviewConfigMutation(formData);

  return { params };
}

async function saveRepositoryReviewConfigMutation(
  formData: FormData,
): Promise<Record<string, string>> {
  return saveRepositoryReviewSettingsMutation(formData, (form) =>
    readRepositoryReviewSettingsForm(form),
  );
}

export async function clearRepositoryReviewConfigAction(
  formData: FormData,
): Promise<never> {
  const params = await clearRepositoryReviewConfigMutation(formData);

  revalidateDashboard();
  redirectWithParams(params);
}

export async function clearRepositoryReviewConfigClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await clearRepositoryReviewConfigMutation(formData);

  return { params };
}

/**
 * Removes every repository override of the review settings. The repository's
 * own provider stays; "Use the workspace default" in the provider dialog
 * removes that.
 */
async function clearRepositoryReviewConfigMutation(
  formData: FormData,
): Promise<Record<string, string>> {
  return saveRepositoryReviewSettingsMutation(formData, () => ({}));
}

async function saveRepositoryReviewSettingsMutation(
  formData: FormData,
  readSettings: (formData: FormData) => RepositoryReviewSettings,
): Promise<Record<string, string>> {
  const prisma = getPrisma();
  const workspaceId = readFormString(formData, "workspaceId");
  const repositoryId = readFormString(formData, "repositoryId");
  let params: Record<string, string>;

  try {
    const repository = await loadDashboardRepository({
      prisma,
      workspaceId,
      repositoryId,
    });
    assertRepositoryConfigMutable(repository);

    const actor = await assertDashboardRepositoryConfigMutationAllowed(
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
    const settings = readSettings(formData);
    const saved = await saveRepositoryReviewSettings(
      {
        workspaceId,
        actor: dashboardProviderActor(actor),
        repository: {
          repositoryId,
          capability: dashboardRepositoryCapability(actor),
        },
        settings,
        expectedVersion: readReviewPolicyExpectedVersion(formData),
        auditMetadata: {
          repository: repository.fullName,
          ...dashboardMutationAccessAuditMetadata(actor),
        },
      },
      dashboardSelectionDependencies({
        prisma,
        workspaceId,
        actor,
        repositories: new Map([[repositoryId, repository]]),
        recheck: async () => {
          const current = await loadDashboardRepository({
            prisma,
            workspaceId,
            repositoryId,
          });
          assertRepositoryConfigMutable(current);
          assertGatewayReviewActorUnchanged(
            actor,
            await assertDashboardRepositoryConfigMutationAllowed(
              workspaceId,
              current,
            ),
          );
        },
      }),
    );
    const cleared = Object.keys(settings).length === 0;

    params = {
      notice: cleared
        ? "repository_review_config_cleared"
        : "repository_review_config_saved",
      repository: repository.fullName,
      version: String(saved.version),
    };
  } catch (error) {
    params = { error: safeDashboardErrorCode(error) };
  }

  return params;
}
