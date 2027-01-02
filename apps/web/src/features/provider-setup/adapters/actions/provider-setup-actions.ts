"use server";

import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { assertDashboardScmRepositoryConfigMutationAllowed as assertDashboardRepositoryConfigMutationAllowed } from "../../../repository/server";

import { z } from "zod";
import {
  assertProviderSelectionAccessRights,
  assignProviderProfileToRepositories,
  assignProviderSelectionsToRepositories,
  clearRepositoryProviderSelections,
  setWorkspaceDefaultProviders,
  reviewerExecutionPatchSchema,
  repositoryReviewerExecutionPatchSchema,
  clearRepositoryProviderSelection,
  reviewProviderModeSchema,
  reviewProviderSelectionSchema,
  setWorkspaceDefaultProvider,
  type ProviderRepositoryFacts,
} from "@reviewrouter/features-review-config";
import {
  assertDashboardMutationAllowed,
  assertDashboardSignedInMutationActor,
} from "../../../workspace-access/server";
import {
  dashboardProviderActor,
  dashboardProviderSelection,
  dashboardRepositoryCapability,
} from "../server/dashboard-provider-selections";
import { createDashboardRateLimitPolicy } from "../../../dashboard-mutations/server";
import {
  assertDashboardEntitlement,
  assertGatewayReviewActorUnchanged,
  assertDashboardRepositoryBindingUnchanged,
  assertRepositoryConfigMutable,
  loadDashboardRepository,
} from "../../../repository/server";
import { getPrisma } from "../../../../platform/database/prisma";
import {
  managedKeyDenial,
  PROVIDER_SETUP_MAX_REPOSITORIES,
} from "../../application/provider-setup-model";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/public";
import { dashboardProviderProfiles } from "../../../provider-catalog/server";
import {
  type ProviderSetupAssignmentResult,
  type ProviderSetupActionResult,
  actionError,
} from "../../application/provider-setup-action-results";
import { authorizeRepositories } from "../server/provider-setup-repository-authorization";
import { selectionDependencies } from "../server/production-provider-selections";
import { revalidateDashboard } from "../server/provider-setup-revalidation";

const settingsSchema = reviewProviderSelectionSchema
  .omit({ profileId: true, requiredHealthy: true })
  .strict();

const saveRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    target: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("workspace") }).strict(),
      z
        .object({
          kind: z.literal("repositories"),
          repositoryIds: z
            .array(z.string().trim().min(1))
            .min(1)
            .max(PROVIDER_SETUP_MAX_REPOSITORIES),
        })
        .strict(),
    ]),
    provider: z.discriminatedUnion("kind", [
      z
        .object({ kind: z.literal("profile"), profileId: z.string().min(1) })
        .strict(),
      z
        .object({
          kind: z.literal("new"),
          credential: z.unknown(),
          model: z.string(),
        })
        .strict(),
    ]),
    settings: settingsSchema,
  })
  .strict();

export type ProviderSetupSaveRequest = z.input<typeof saveRequestSchema>;

/**
 * Saves the provider of the workspace default or of fixed repositories. A
 * repository target never changes the default; attaching a new provider
 * registers it in the workspace list. Each repository is authorized and
 * written on its own and reported in the result.
 */
export async function saveProviderSetupAction(
  request: ProviderSetupSaveRequest,
): Promise<ProviderSetupActionResult> {
  const parsed = saveRequestSchema.safeParse(request);
  if (!parsed.success) return { status: "error", error: "invalid_form" };
  const { workspaceId, target, settings } = parsed.data;
  const provider =
    parsed.data.provider.kind === "profile"
      ? parsed.data.provider
      : {
          kind: "new" as const,
          credential: parsed.data.provider.credential as never,
          model: parsed.data.provider.model,
        };
  // One provider per scope in this dialog; it is always required healthy.
  const selectionSettings = { ...settings, requiredHealthy: true };
  const prisma = getPrisma();
  try {
    if (target.kind === "workspace") {
      const actor = await assertDashboardMutationAllowed(workspaceId);
      // Refusals that need no quota come first (a hosted pool, for one).
      const { selection, draft } = await dashboardProviderSelection({
        prisma,
        workspaceId,
        provider,
        settings: selectionSettings,
      });
      await assertDashboardEntitlement({
        prisma,
        workspaceId,
        actor: actor.actor,
        feature: "action_control_plane",
      });
      await createDashboardRateLimitPolicy(
        prisma,
      ).assertReviewConfigSaveAllowed({ workspaceId });
      await setWorkspaceDefaultProvider(
        {
          workspaceId,
          actor: dashboardProviderActor(actor),
          selection,
          ...(draft ? { draft } : {}),
        },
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
      return { status: "saved", results: [] };
    }

    // Access rights and the chosen provider are decided before the rate
    // limit, the entitlement and the GitHub permission checks of each
    // repository; every write decides again under its locks.
    await assertProviderSelectionAccessRights(
      {
        workspaceId,
        actor: dashboardProviderActor(
          await assertDashboardSignedInMutationActor(),
        ),
      },
      { profiles: dashboardProviderProfiles(prisma) },
    );
    const { selection, draft, credentialKind } =
      await dashboardProviderSelection({
        prisma,
        workspaceId,
        provider,
        settings: selectionSettings,
      });
    const authorized = await authorizeRepositories(
      workspaceId,
      target.repositoryIds,
    );
    const first = batchAuthority(authorized);
    if (!first) {
      revalidateDashboard();
      return { status: "saved", results: authorized.refused };
    }
    const byId = new Map(
      authorized.allowed.map((item) => [item.repository.id, item] as const),
    );
    const assignments = await assignProviderProfileToRepositories(
      {
        workspaceId,
        actor: dashboardProviderActor(first.actor),
        profileId: selection.profileId,
        settings: settingsWithoutProfile(selection),
        ...(draft ? { draft } : {}),
        repositories: authorized.allowed.map(
          (item): ProviderRepositoryFacts => ({
            repositoryId: item.repository.id,
            capability: dashboardRepositoryCapability(item.actor),
          }),
        ),
      },
      selectionDependencies({
        workspaceId,
        actor: first.actor,
        repositories: new Map(
          authorized.allowed.map((item) => [
            item.repository.id,
            item.repository,
          ]),
        ),
        recheck: async (repositoryId) => {
          const item = repositoryId ? byId.get(repositoryId) : undefined;
          if (!item || !repositoryId) throw new Error("repository_not_found");
          const current = await loadDashboardRepository({
            prisma,
            workspaceId,
            repositoryId,
          });
          assertRepositoryConfigMutable(current);
          assertDashboardRepositoryBindingUnchanged(item.repository, current);
          assertGatewayReviewActorUnchanged(
            item.actor,
            await assertDashboardRepositoryConfigMutationAllowed(
              workspaceId,
              current,
            ),
          );
        },
      }),
    );
    revalidateDashboard();
    return {
      status: "saved",
      results: [...new Set(target.repositoryIds)].flatMap((repositoryId) => {
        const refused = authorized.refused.find(
          (item) => item.repositoryId === repositoryId,
        );
        if (refused) return [refused];
        const assignment = assignments.find(
          (item) => item.repositoryId === repositoryId,
        );
        const fullName = byId.get(repositoryId)?.repository.fullName ?? "";
        if (!assignment) return [];
        switch (assignment.status) {
          case "applied":
          case "conflict":
            return [{ repositoryId, fullName, status: assignment.status }];
          case "denied": {
            const decision = credentialKind
              ? managedKeyDenial(credentialKind, {
                  allowed: false,
                  reason: assignment.reason,
                })
              : { allowed: false as const, reason: assignment.reason };
            return [
              {
                repositoryId,
                fullName,
                status: "denied",
                ...(decision.allowed ? {} : { reason: decision.reason }),
              },
            ];
          }
          case "failed":
            return [
              {
                repositoryId,
                fullName,
                status: "failed",
                error: safeDashboardErrorCode(new Error(assignment.code)),
              },
            ];
        }
      }),
    };
  } catch (error) {
    return actionError(error);
  }
}

const rosterProviderSchema = saveRequestSchema.shape.provider;
const rosterRowSchema = z
  .object({
    provider: rosterProviderSchema,
    settings: reviewProviderSelectionSchema.omit({ profileId: true }).strict(),
  })
  .strict();
const rosterSaveSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    expectedWorkspaceVersion: z.number().int().min(1).nullable(),
    target: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("workspace") }).strict(),
      z
        .object({
          kind: z.literal("repositories"),
          repositories: z
            .array(
              z
                .object({
                  repositoryId: z.string().min(1),
                  expectedVersion: z.number().int().min(1).nullable(),
                })
                .strict(),
            )
            .min(1)
            .max(PROVIDER_SETUP_MAX_REPOSITORIES),
        })
        .strict(),
    ]),
    reviewers: z.array(rosterRowSchema).min(1).max(16).nullable(),
    providerMode: reviewProviderModeSchema.optional(),
    executionPatch: repositoryReviewerExecutionPatchSchema.optional(),
  })
  .strict();
export type ProviderRosterSaveRequest = z.input<typeof rosterSaveSchema>;

/** Commit the complete reviewer roster and its execution controls against the displayed policy heads. */
export async function saveProviderRosterAction(
  request: ProviderRosterSaveRequest,
): Promise<ProviderSetupActionResult> {
  const parsed = rosterSaveSchema.safeParse(request);
  if (!parsed.success) return { status: "error", error: "invalid_form" };
  const input = parsed.data;
  if (input.target.kind === "repositories") {
    const versions = new Map<string, number | null>();
    for (const row of input.target.repositories) {
      if (
        versions.has(row.repositoryId) &&
        versions.get(row.repositoryId) !== row.expectedVersion
      )
        return { status: "error", error: "invalid_form" };
      versions.set(row.repositoryId, row.expectedVersion);
    }
  }
  const { workspaceId, target } = input;
  const prisma = getPrisma();
  try {
    const actor =
      target.kind === "workspace"
        ? await assertDashboardMutationAllowed(workspaceId)
        : await assertDashboardSignedInMutationActor();
    await assertProviderSelectionAccessRights(
      { workspaceId, actor: dashboardProviderActor(actor) },
      { profiles: dashboardProviderProfiles(prisma) },
    );
    if (target.kind === "workspace" && input.reviewers === null)
      return { status: "error", error: "invalid_form" };
    const resolved = await Promise.all(
      (input.reviewers ?? []).map((row) =>
        dashboardProviderSelection({
          prisma,
          workspaceId,
          provider:
            row.provider.kind === "profile"
              ? row.provider
              : {
                  ...row.provider,
                  credential: row.provider.credential as never,
                },
          settings: row.settings,
        }),
      ),
    );
    const selections = resolved.map((row) => row.selection);
    const drafts = resolved.flatMap((row) => (row.draft ? [row.draft] : []));
    if (target.kind === "workspace") {
      await assertDashboardEntitlement({
        prisma,
        workspaceId,
        actor: actor.actor,
        feature: "action_control_plane",
      });
      await createDashboardRateLimitPolicy(
        prisma,
      ).assertReviewConfigSaveAllowed({ workspaceId });
      await setWorkspaceDefaultProviders(
        {
          workspaceId,
          actor: dashboardProviderActor(actor),
          selections,
          drafts,
          ...(input.providerMode ? { providerMode: input.providerMode } : {}),
          expectedVersion: input.expectedWorkspaceVersion,
          executionPatch: reviewerExecutionPatchSchema.parse(
            input.executionPatch ?? {},
          ),
        },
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
      return { status: "saved", results: [] };
    }
    const authorized = await authorizeRepositories(
      workspaceId,
      target.repositories.map((row) => row.repositoryId),
    );
    const first = batchAuthority(authorized);
    if (!first) return { status: "saved", results: authorized.refused };
    const byId = new Map(
      authorized.allowed.map((item) => [item.repository.id, item] as const),
    );
    const dependencies = selectionDependencies({
      workspaceId,
      actor: first.actor,
      repositories: new Map(
        authorized.allowed.map((item) => [item.repository.id, item.repository]),
      ),
      recheck: async (repositoryId) => {
        const item = repositoryId ? byId.get(repositoryId) : undefined;
        if (!item || !repositoryId) throw new Error("repository_not_found");
        const current = await loadDashboardRepository({
          prisma,
          workspaceId,
          repositoryId,
        });
        assertRepositoryConfigMutable(current);
        assertDashboardRepositoryBindingUnchanged(item.repository, current);
        assertGatewayReviewActorUnchanged(
          item.actor,
          await assertDashboardRepositoryConfigMutationAllowed(
            workspaceId,
            current,
          ),
        );
      },
    });
    const repositories = authorized.allowed.map((item) => ({
      repositoryId: item.repository.id,
      capability: dashboardRepositoryCapability(item.actor),
      expectedVersion: target.repositories.find(
        (row) => row.repositoryId === item.repository.id,
      )!.expectedVersion,
    }));
    let results: ProviderSetupAssignmentResult[];
    if (input.reviewers === null) {
      results = [];
      for (const repository of repositories) {
        try {
          await clearRepositoryProviderSelections(
            {
              workspaceId,
              actor: dashboardProviderActor(first.actor),
              repository,
              expectedWorkspaceVersion: input.expectedWorkspaceVersion,
            },
            dependencies,
          );
          results.push({
            repositoryId: repository.repositoryId,
            fullName: byId.get(repository.repositoryId)!.repository.fullName,
            status: "applied",
          });
        } catch (error) {
          const code = safeDashboardErrorCode(error);
          results.push({
            repositoryId: repository.repositoryId,
            fullName: byId.get(repository.repositoryId)!.repository.fullName,
            status: code === "dashboard_action_stale" ? "conflict" : "failed",
            error: code,
          });
        }
      }
    } else {
      const assignments = await assignProviderSelectionsToRepositories(
        {
          workspaceId,
          actor: dashboardProviderActor(first.actor),
          selections,
          drafts,
          ...(input.providerMode ? { providerMode: input.providerMode } : {}),
          expectedWorkspaceVersion: input.expectedWorkspaceVersion,
          repositories,
          ...(input.executionPatch
            ? { executionPatch: input.executionPatch }
            : {}),
        },
        dependencies,
      );
      results = assignments.map((result) => ({
        repositoryId: result.repositoryId,
        fullName: byId.get(result.repositoryId)!.repository.fullName,
        status: result.status,
        ...(result.status === "denied" ? { reason: result.reason } : {}),
        ...(result.status === "failed"
          ? { error: safeDashboardErrorCode(new Error(result.code)) }
          : {}),
      }));
    }
    revalidateDashboard();
    return { status: "saved", results: [...results, ...authorized.refused] };
  } catch (error) {
    return actionError(error);
  }
}

/**
 * Removes the repository's own provider so it uses the workspace default.
 * Its other repository settings stay.
 */
export async function inheritWorkspaceDefaultProviderAction(input: {
  readonly workspaceId: string;
  readonly repositoryId: string;
}): Promise<ProviderSetupActionResult> {
  const prisma = getPrisma();
  try {
    await assertProviderSelectionAccessRights(
      {
        workspaceId: input.workspaceId,
        actor: dashboardProviderActor(
          await assertDashboardSignedInMutationActor(),
        ),
      },
      { profiles: dashboardProviderProfiles(prisma) },
    );
    const authorized = await authorizeRepositories(input.workspaceId, [
      input.repositoryId,
    ]);
    const item = authorized.allowed[0];
    if (!item) {
      const refused = authorized.refused[0];
      return { status: "error", error: refused?.error ?? "invalid_form" };
    }
    await clearRepositoryProviderSelection(
      {
        workspaceId: input.workspaceId,
        actor: dashboardProviderActor(item.actor),
        repository: {
          repositoryId: item.repository.id,
          capability: dashboardRepositoryCapability(item.actor),
        },
      },
      selectionDependencies({
        workspaceId: input.workspaceId,
        actor: item.actor,
        repositories: new Map([[item.repository.id, item.repository]]),
        recheck: async () => {
          const current = await loadDashboardRepository({
            prisma,
            workspaceId: input.workspaceId,
            repositoryId: input.repositoryId,
          });
          assertRepositoryConfigMutable(current);
          assertDashboardRepositoryBindingUnchanged(item.repository, current);
          assertGatewayReviewActorUnchanged(
            item.actor,
            await assertDashboardRepositoryConfigMutationAllowed(
              input.workspaceId,
              current,
            ),
          );
        },
      }),
    );
    revalidateDashboard();
    return {
      status: "saved",
      results: [
        {
          repositoryId: item.repository.id,
          fullName: item.repository.fullName,
          status: "applied",
        },
      ],
    };
  } catch (error) {
    return actionError(error);
  }
}

function settingsWithoutProfile(
  selection: z.infer<typeof reviewProviderSelectionSchema>,
) {
  const { profileId: _profileId, ...settings } = selection;
  void _profileId;
  return settings;
}

// A GitHub-only local admin override cannot authorize writes to a mixed batch.
function batchAuthority(
  authorized: Awaited<ReturnType<typeof authorizeRepositories>>,
) {
  return (
    authorized.allowed.find(({ repository }) =>
      scmProviderCapability(repository.provider, "managedReviewSetup"),
    ) ?? authorized.allowed[0]
  );
}
