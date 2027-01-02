"use server";

import { z } from "zod";
import {
  archiveWorkspaceProviderProfile,
  assertProviderProfileManagementGate,
  clearWorkspaceDefaultProviders,
  setWorkspaceDefaultProviders,
  changeWorkspaceProviderProfileModel,
  createWorkspaceProviderProfile,
  parseProviderProfileDraft,
  parseProviderProfileLabel,
  parseStoredReviewPolicy,
  ProviderProfileError,
  renameWorkspaceProviderProfile,
  setWorkspaceDefaultProvider,
} from "@reviewrouter/features-review-config";
import { PrismaReviewPolicyHeadReader } from "@reviewrouter/features-review-config/composition";
import {
  assertDashboardMutationAllowed,
  assertDashboardSignedInMutationActor,
} from "../../../workspace-access/server";
import {
  assertDialogSelectableCredential,
  dashboardProviderActor,
} from "../server/dashboard-provider-selections";
import {
  assertDashboardGatewayProviderModelAllowed,
  dashboardProfileModelChangeValidator,
} from "../server/dashboard-review-configuration-validation";
import { createDashboardRateLimitPolicy } from "../../../dashboard-mutations/server";
import {
  assertDashboardEntitlement,
  assertGatewayReviewActorUnchanged,
} from "../../../repository/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { dashboardProviderProfiles } from "../../../provider-catalog/server";
import {
  type ProviderProfileActionResult,
  actionError,
} from "../../application/provider-setup-action-results";
import { selectionDependencies } from "../server/production-provider-selections";
import { revalidateDashboard } from "../server/provider-setup-revalidation";

const createProfileRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    credential: z.unknown(),
    model: z.string(),
  })
  .strict();

/**
 * Adds a provider to the workspace list without selecting it anywhere
 * (owner/admin). Adding one that already exists returns it unchanged.
 */
export async function createProviderProfileAction(
  request: z.input<typeof createProfileRequestSchema>,
): Promise<ProviderProfileActionResult> {
  const parsed = createProfileRequestSchema.safeParse(request);
  if (!parsed.success) return { status: "error", error: "invalid_form" };
  const { workspaceId, credential, model } = parsed.data;
  const prisma = getPrisma();
  try {
    const actor = await assertDashboardMutationAllowed(workspaceId);
    const draft = parseProviderProfileDraft({ credential, model });
    assertDialogSelectableCredential(draft.credential.kind);
    await assertDashboardEntitlement({
      prisma,
      workspaceId,
      actor: actor.actor,
      feature: "action_control_plane",
    });
    await createDashboardRateLimitPolicy(prisma).assertReviewConfigSaveAllowed({
      workspaceId,
    });
    if (draft.credential.kind === "gateway_binding") {
      await assertDashboardGatewayProviderModelAllowed(
        workspaceId,
        {
          gatewayBindingId: draft.credential.bindingId,
          ...(draft.credential.gatewayProfileRef
            ? { gatewayProfileRef: draft.credential.gatewayProfileRef }
            : {}),
        },
        draft.model,
      );
      assertGatewayReviewActorUnchanged(
        actor,
        await assertDashboardMutationAllowed(workspaceId),
      );
    }
    const { created } = await createWorkspaceProviderProfile(
      {
        workspaceId,
        actor: dashboardProviderActor(actor),
        credential,
        model,
      },
      { profiles: dashboardProviderProfiles(prisma) },
    );
    // Adding a non-default profile only changes the Providers list. The
    // dialog refetches that query after saving; revalidating /dashboard here
    // would unmount it before the in-place confirmation can be shown.
    return { status: "saved", created };
  } catch (error) {
    return profileActionError(error, workspaceId);
  }
}

const updateProfileRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    profileId: z.string().trim().min(1),
    label: z.string().optional(),
    model: z.string().optional(),
  })
  .strict()
  .refine((value) => value.label !== undefined || value.model !== undefined);

/**
 * Renames a provider and changes its model, for every repository using it.
 * The policy decides under the write's locks: its creator while still a
 * member, or an owner or admin, and only owners and admins under admin-only
 * Access rights. The label is checked before anything is written.
 */
export async function updateProviderProfileAction(
  request: z.input<typeof updateProfileRequestSchema>,
): Promise<ProviderProfileActionResult> {
  const parsed = updateProfileRequestSchema.safeParse(request);
  if (!parsed.success) return { status: "error", error: "invalid_form" };
  const { workspaceId, profileId, label, model } = parsed.data;
  const prisma = getPrisma();
  try {
    if (label !== undefined) parseProviderProfileLabel(label);
    const actor = await assertDashboardSignedInMutationActor();
    const providerActor = dashboardProviderActor(actor);
    const profiles = dashboardProviderProfiles(prisma);
    // Who may manage providers here at all is decided before the rate limit,
    // the entitlement and any read about the profile.
    await assertProviderProfileManagementGate(
      { workspaceId, actor: providerActor },
      { profiles },
    );
    await createDashboardRateLimitPolicy(prisma).assertReviewConfigSaveAllowed({
      workspaceId,
      resourceId: profileId,
    });
    if (model !== undefined) {
      await assertDashboardEntitlement({
        prisma,
        workspaceId,
        actor: actor.actor,
        feature: "action_control_plane",
      });
      const repositories = await prisma.repositoryConnection.findMany({
        where: { workspaceId },
        select: { id: true, provider: true, fullName: true, visibility: true },
      });
      await changeWorkspaceProviderProfileModel(
        { workspaceId, profileId, actor: providerActor, model },
        {
          profiles,
          validator: dashboardProfileModelChangeValidator({
            workspaceId,
            afterGatewayCatalogCheck: async () => {
              assertGatewayReviewActorUnchanged(
                actor,
                await assertDashboardSignedInMutationActor(),
              );
            },
            repositories: new Map(
              repositories.map((repository) => [repository.id, repository]),
            ),
          }),
        },
      );
    }
    if (label !== undefined)
      await renameWorkspaceProviderProfile(
        { workspaceId, profileId, actor: providerActor, label },
        { profiles },
      );
    revalidateDashboard();
    return { status: "saved" };
  } catch (error) {
    return profileActionError(error, workspaceId);
  }
}

const profileRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    profileId: z.string().trim().min(1),
  })
  .strict();

/**
 * Removes a provider from the workspace list. One still selected by the
 * default or a repository is refused and the refusal names them.
 */
export async function archiveProviderProfileAction(
  request: z.input<typeof profileRequestSchema>,
): Promise<ProviderProfileActionResult> {
  const parsed = profileRequestSchema.safeParse(request);
  if (!parsed.success) return { status: "error", error: "invalid_form" };
  const { workspaceId, profileId } = parsed.data;
  const prisma = getPrisma();
  try {
    const actor = await assertDashboardSignedInMutationActor();
    const providerActor = dashboardProviderActor(actor);
    const profiles = dashboardProviderProfiles(prisma);
    await assertProviderProfileManagementGate(
      { workspaceId, actor: providerActor },
      { profiles },
    );
    await createDashboardRateLimitPolicy(prisma).assertReviewConfigSaveAllowed({
      workspaceId,
      resourceId: profileId,
    });
    await archiveWorkspaceProviderProfile(
      { workspaceId, profileId, actor: providerActor },
      { profiles },
    );
    revalidateDashboard();
    return { status: "saved" };
  } catch (error) {
    return profileActionError(error, workspaceId);
  }
}

/**
 * Stops using any provider as the workspace default (owner/admin). The
 * provider stays in the list; repositories without their own provider wait
 * until a new default is chosen.
 */
export async function clearWorkspaceDefaultProviderAction(input: {
  readonly workspaceId: string;
  readonly profileId?: string;
}): Promise<ProviderProfileActionResult> {
  const workspaceId =
    typeof input?.workspaceId === "string" ? input.workspaceId.trim() : "";
  if (!workspaceId) return { status: "error", error: "invalid_form" };
  const prisma = getPrisma();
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
    if (input.profileId) {
      const heads = await new PrismaReviewPolicyHeadReader(
        prisma,
      ).readPolicyHeads({ scope: "workspace", workspaceId });
      const current = heads.workspace
        ? parseStoredReviewPolicy("workspace", heads.workspace)
        : null;
      const remaining =
        current?.providers?.filter(
          (row) => row.profileId !== input.profileId,
        ) ?? [];
      const dependencies = selectionDependencies({
        workspaceId,
        actor,
        repositories: new Map(),
        recheck: async () =>
          assertGatewayReviewActorUnchanged(
            actor,
            await assertDashboardMutationAllowed(workspaceId),
          ),
      });
      if (remaining.length)
        await setWorkspaceDefaultProviders(
          {
            workspaceId,
            actor: dashboardProviderActor(actor),
            selections: remaining,
            expectedVersion: heads.workspace?.version ?? null,
          },
          dependencies,
        );
      else
        await clearWorkspaceDefaultProviders(
          {
            workspaceId,
            actor: dashboardProviderActor(actor),
            expectedVersion: heads.workspace?.version ?? null,
          },
          dependencies,
        );
      revalidateDashboard();
      return { status: "saved" };
    }
    await setWorkspaceDefaultProvider(
      { workspaceId, actor: dashboardProviderActor(actor), selection: null },
      selectionDependencies({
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
    revalidateDashboard();
    return { status: "saved" };
  } catch (error) {
    return profileActionError(error, workspaceId);
  }
}

async function profileActionError(
  error: unknown,
  workspaceId: string,
): Promise<ProviderProfileActionResult> {
  if (error instanceof ProviderProfileError && error.affected) {
    const ids = error.affected.repositoryIds;
    const repositories = ids.length
      ? await getPrisma()
          .repositoryConnection.findMany({
            where: { workspaceId, id: { in: [...ids] } },
            select: { id: true, fullName: true },
          })
          .catch(() => [])
      : [];
    const names = new Map(
      repositories.map((repository) => [repository.id, repository.fullName]),
    );
    return {
      status: "error",
      error: error.code,
      blocking: {
        workspaceDefault: error.affected.workspaceDefault,
        repositories: ids.map((id) => names.get(id) ?? id).sort(),
      },
    };
  }
  return actionError(error);
}
