"use server";

import { PrismaReviewSchedulingSettings } from "@reviewrouter/features-review-config/composition";
import {
  assertDashboardMutationAllowed,
  assertDashboardRepositoryConfigMutationAllowed,
  dashboardMutationAccessAuditMetadata,
} from "../../../workspace-access/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/public";

export async function saveReviewPauseClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  let workspaceId = "";
  let repositoryId = "";
  let context: Record<string, string> = { section: "other" };
  try {
    workspaceId = readText(formData, "workspaceId");
    repositoryId = formData.has("repositoryId")
      ? readText(formData, "repositoryId")
      : "";
    context = {
      workspace: workspaceId,
      section: repositoryId ? "repositories" : "other",
    };
    if (!workspaceId) throw new Error("invalid_form_value:workspaceId");
    const values = formData.getAll("reviewsPaused");
    if (values.length > 1 || (values.length === 1 && values[0] !== "on"))
      throw new Error("invalid_form_boolean:reviewsPaused");
    const prisma = getPrisma();
    const actor = repositoryId
      ? await (async () => {
          const repository = await prisma.repositoryConnection.findFirst({
            where: { id: repositoryId, workspaceId },
            include: { installation: true },
          });
          if (!repository?.installation || !repository.githubRepositoryId)
            throw new Error("repository_not_found");
          return assertDashboardRepositoryConfigMutationAllowed(workspaceId, {
            ...repository,
            githubRepositoryId: repository.githubRepositoryId,
            installation: repository.installation,
          });
        })()
      : await assertDashboardMutationAllowed(workspaceId);
    await new PrismaReviewSchedulingSettings(prisma).save({
      workspaceId,
      ...(repositoryId ? { repositoryId } : {}),
      paused: values[0] === "on",
      actor: actor.actor,
      auditMetadata: dashboardMutationAccessAuditMetadata(actor),
    });
    return { params: { ...context, notice: "review_pause_saved" } };
  } catch (error) {
    return { params: { ...context, error: safeDashboardErrorCode(error) } };
  }
}

function readText(formData: FormData, name: string): string {
  const values = formData.getAll(name);
  if (
    values.length !== 1 ||
    typeof values[0] !== "string" ||
    !values[0].trim()
  ) {
    throw new Error(`invalid_form_value:${name}`);
  }
  return values[0].trim();
}
