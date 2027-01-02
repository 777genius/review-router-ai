"use server";

import { assertDashboardScmRepositoryConfigMutationAllowed as assertDashboardRepositoryConfigMutationAllowed } from "../../../repository/server";

import { PrismaReviewSchedulingSettings } from "@reviewrouter/features-review-config/composition";
import {
  assertDashboardMutationAllowed,
  dashboardMutationAccessAuditMetadata,
} from "../../../workspace-access/server";
import {
  loadDashboardRepository,
  assertRepositoryConfigMutable,
  assertDashboardRepositoryBindingUnchanged,
  assertGatewayReviewActorUnchanged,
} from "../../../repository/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/public";

export async function saveReviewPauseClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  let context: Record<string, string> = { section: "other" };
  try {
    const workspaceId = readText(formData, "workspaceId");
    const repositoryId = formData.has("repositoryId")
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
    const repository = repositoryId
      ? await loadDashboardRepository({ prisma, workspaceId, repositoryId })
      : null;
    if (repository) assertRepositoryConfigMutable(repository);
    const actor = repository
      ? await assertDashboardRepositoryConfigMutationAllowed(
          workspaceId,
          repository,
        )
      : await assertDashboardMutationAllowed(workspaceId);
    const versions = formData.getAll("expectedVersion");
    if (
      versions.length > 1 ||
      (versions.length === 1 &&
        (typeof versions[0] !== "string" ||
          !/^(0|[1-9][0-9]*)$/u.test(versions[0]) ||
          !Number.isSafeInteger(Number(versions[0]))))
    )
      throw new Error("invalid_form_value:expectedVersion");
    const expectedVersion = versions.length ? Number(versions[0]) : undefined;
    if (repository) {
      const current = await loadDashboardRepository({
        prisma,
        workspaceId,
        repositoryId,
      });
      assertRepositoryConfigMutable(current);
      assertDashboardRepositoryBindingUnchanged(repository, current);
      assertGatewayReviewActorUnchanged(
        actor,
        await assertDashboardRepositoryConfigMutationAllowed(
          workspaceId,
          current,
        ),
      );
    } else {
      assertGatewayReviewActorUnchanged(
        actor,
        await assertDashboardMutationAllowed(workspaceId),
      );
    }
    const version = await new PrismaReviewSchedulingSettings(prisma).save({
      workspaceId,
      ...(repositoryId ? { repositoryId } : {}),
      paused: values[0] === "on",
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
      ...(repository
        ? { expectedRepositoryUpdatedAt: repository.updatedAt }
        : {}),
      actor: actor.actor,
      auditMetadata: dashboardMutationAccessAuditMetadata(actor),
    });
    return {
      params: {
        ...context,
        notice: "review_pause_saved",
        ...(version !== undefined ? { version: String(version) } : {}),
      },
    };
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
