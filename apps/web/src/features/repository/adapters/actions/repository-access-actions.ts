"use server";

import {
  asDashboardGitHubActor,
  getDashboardSignedInActor,
  getDashboardWorkspaceScope,
  repositoryAccessRefreshErrorCode,
} from "../../../workspace-access/adapters/server/dashboard-mutations";
import { createDashboardRateLimitPolicy } from "../../../dashboard-mutations/adapters/server/dashboard-rate-limits";
import { refreshGitHubUserRepositoryAccess } from "../../../workspace-access/adapters/server/github-user-repository-access";
import { getPrisma } from "../../../../platform/database/prisma";
import { readOptionalFormString } from "../../../dashboard-mutations/application/dashboard-action-form-readers";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/application/dashboard-error-codes";
import {
  revalidateDashboard,
  redirectWithParams,
} from "../../../dashboard-navigation/adapters/server/dashboard-mutation-navigation";

export async function refreshRepositoryAccessAction(
  formData: FormData,
): Promise<never> {
  const params = await refreshRepositoryAccessMutation(formData);

  revalidateDashboard();
  redirectWithParams(params);
}

export async function refreshRepositoryAccessClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await refreshRepositoryAccessMutation(formData);

  return { params };
}

async function refreshRepositoryAccessMutation(
  formData: FormData,
): Promise<Record<string, string>> {
  const prisma = getPrisma();
  let params: Record<string, string>;

  try {
    const actor = await getDashboardSignedInActor();
    if (!actor) {
      throw new Error("dashboard_mutation_requires_sign_in");
    }
    const githubActor = asDashboardGitHubActor(actor);
    if (!githubActor) {
      throw new Error("github_user_identity_required");
    }
    await createDashboardRateLimitPolicy(
      prisma,
    ).assertRepositoryAccessRefreshAllowed({ userId: githubActor.userId });
    const workspaceScope = await getDashboardWorkspaceScope();
    const result = await refreshGitHubUserRepositoryAccess({
      prisma,
      actor: githubActor,
      excludedWorkspaceIds:
        workspaceScope.kind === "workspace_ids"
          ? workspaceScope.workspaceIds
          : [],
    });
    if (result.status !== "ready") {
      throw new Error(repositoryAccessRefreshErrorCode(result));
    }

    params = { notice: "repository_access_refreshed" };
  } catch (error) {
    params = { error: safeDashboardErrorCode(error) };
  }

  const workspace = readOptionalFormString(formData, "workspace");
  const section = readOptionalFormString(formData, "section");
  if (workspace) params.workspace = workspace;
  if (section) params.section = section;

  return params;
}
