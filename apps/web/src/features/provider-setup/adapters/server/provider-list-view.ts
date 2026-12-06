import {
  savedProfileBindingIds,
  savedProviderProfileFacts,
} from "./saved-provider-profiles";
import type { PrismaClient } from "@prisma/client";
import {
  listWorkspaceProviderProfiles,
  listWorkspaceProviderProfileUsage,
  readProviderManagementFacts,
} from "@reviewrouter/features-review-config";
import {
  buildProviderListView,
  type ProviderListView,
} from "../../application/provider-list-model";
import type { DashboardMutationActor } from "../../../workspace-access/server";
import { dashboardProviderActor } from "./dashboard-provider-selections";
import { dashboardProviderProfiles } from "../../../provider-catalog/server";

const unavailableConnectionStates: ReadonlySet<string> = new Set([
  "disabled",
  "quarantined",
  "suspended",
]);

/**
 * Reads the workspace Providers list for the signed-in user and decides each
 * row's actions with the provider management policy. Only workspace members
 * read it (null otherwise); the dialog of a repository serves everyone else.
 */
export async function loadProviderListView(input: {
  readonly prisma: PrismaClient;
  readonly workspaceId: string;
  readonly actor: DashboardMutationActor;
}): Promise<ProviderListView | null> {
  const { prisma, workspaceId } = input;
  // Taken before the first read: a read that began after a write is newer.
  const readAt = Date.now();
  const dependencies = { profiles: dashboardProviderProfiles(prisma) };
  const [profiles, usage] = await Promise.all([
    listWorkspaceProviderProfiles(workspaceId, dependencies),
    listWorkspaceProviderProfileUsage(workspaceId, dependencies),
  ]);
  const bindingIds = savedProfileBindingIds(profiles);
  const facts = await readProviderManagementFacts(
    {
      workspaceId,
      actor: dashboardProviderActor(input.actor),
      bindingIds,
    },
    dependencies,
  );
  if (!facts || facts.actor.role === null) return null;

  const repositoryIds = [
    ...new Set([
      ...usage.flatMap((item) => item.repositoryIds),
      ...profiles.flatMap((profile) =>
        profile.credential.kind === "repository_rotating"
          ? [profile.credential.repositoryId]
          : [],
      ),
    ]),
  ];
  const creatorIds = [
    ...new Set(
      profiles.flatMap((profile) =>
        profile.createdByUserId ? [profile.createdByUserId] : [],
      ),
    ),
  ];
  const [repositories, creators, members, bindings] = await Promise.all([
    repositoryIds.length
      ? prisma.repositoryConnection.findMany({
          where: { workspaceId, id: { in: repositoryIds } },
          select: { id: true, fullName: true },
        })
      : Promise.resolve([]),
    creatorIds.length
      ? prisma.user.findMany({
          where: { id: { in: creatorIds } },
          select: { id: true, githubLogin: true },
        })
      : Promise.resolve([]),
    creatorIds.length
      ? prisma.workspaceMember.findMany({
          where: { workspaceId, userId: { in: creatorIds } },
          select: { userId: true },
        })
      : Promise.resolve([]),
    bindingIds.length
      ? prisma.workspaceAccountBinding.findMany({
          where: { workspaceId, id: { in: [...new Set(bindingIds)] } },
          select: {
            id: true,
            state: true,
            connection: {
              select: {
                displayName: true,
                ownerWorkspaceId: true,
                state: true,
              },
            },
          },
        })
      : Promise.resolve([]),
  ]);
  const memberIds = new Set(members.map((member) => member.userId));

  return buildProviderListView({
    workspaceId,
    readAt,
    actor: facts.actor,
    workspace: facts.workspace,
    profiles: profiles.map((profile) =>
      savedProviderProfileFacts(profile, facts.personalBindingIds),
    ),
    defaultProfileId:
      usage.find((item) => item.workspaceDefault)?.profileId ?? null,
    usage,
    repositoryNames: new Map(
      repositories.map((repository) => [repository.id, repository.fullName]),
    ),
    creators: new Map(
      creators.map((user) => [
        user.id,
        { login: user.githubLogin, member: memberIds.has(user.id) },
      ]),
    ),
    accounts: new Map(
      bindings.map((binding) => [
        binding.id,
        {
          // Only the workspace's own accounts are named in its list.
          name:
            binding.connection.ownerWorkspaceId === workspaceId
              ? binding.connection.displayName
              : null,
          // Only a known stop is shown; a not yet mirrored state is not one.
          available:
            binding.state === "active" &&
            !unavailableConnectionStates.has(binding.connection.state),
        },
      ]),
    ),
  });
}
