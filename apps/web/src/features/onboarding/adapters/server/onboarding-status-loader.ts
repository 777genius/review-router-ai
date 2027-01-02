import {
  loadDashboardGatewayAccounts,
  loadDashboardPersonalAccounts,
} from "../../../account-gateway/server";
import type {
  AccountsPage,
  AccountsResult,
} from "../../../account-gateway/public";
import {
  getDashboardSignedInActor,
  getDashboardWorkspaceScope,
} from "../../../workspace-access/server";
import { getPrisma } from "../../../../platform/database/prisma";
import {
  buildOnboardingStatus,
  toOnboardingTestPullRequest,
  type OnboardingStatus,
} from "../../application/onboarding-view-model";
import type {
  OnboardingReviewStatus,
  OnboardingTestPullRequest,
} from "../../domain/onboarding-progress";

export type OnboardingStatusQuery = Readonly<{
  workspaceId: string;
  testRepositoryId?: string | null;
  testPullRequestNumber?: number | null;
}>;

function activeAccounts(
  accounts: AccountsResult<AccountsPage> | undefined,
): number {
  if (accounts?.status !== "ok") return 0;
  return accounts.value.accounts.filter((account) => {
    if (account.state !== "active") return false;
    if (!account.binding) return true;
    return account.binding.state === "active" && !account.binding.fencePending;
  }).length;
}

async function readReviewStatus(input: {
  workspaceId: string;
  repositoryId: string;
  pullRequestNumber: number;
}): Promise<OnboardingReviewStatus> {
  const prisma = getPrisma();
  const where = {
    workspaceId: input.workspaceId,
    repositoryConnectionId: input.repositoryId,
    pullRequestNumber: input.pullRequestNumber,
  };
  const [execution, intent] = await Promise.all([
    prisma.reviewExecutionV2.findFirst({
      where,
      orderBy: { updatedAt: "desc" },
      select: { state: true },
    }),
    prisma.reviewRequestedIntent.findFirst({
      where,
      orderBy: { createdAt: "desc" },
      select: { state: true, admissionState: true, terminalReason: true },
    }),
  ]);
  if (execution) {
    switch (execution.state) {
      case "completed":
        return "completed";
      case "partial":
        return "partial";
      case "failed":
        return "failed";
      case "running":
        return "running";
      case "planned":
        return "queued";
      case "superseded":
        return "superseded";
    }
  }
  if (intent) {
    if (intent.admissionState === "rejected") return "failed";
    if (intent.state === "terminal") return "failed";
    if (intent.state === "superseded") return "superseded";
    return "queued";
  }
  return "waiting";
}

async function readTestPullRequest(input: {
  workspaceId: string;
  repositoryId: string | null;
  pullRequestNumber: number | null;
}): Promise<OnboardingTestPullRequest | null> {
  if (!input.repositoryId || !input.pullRequestNumber) return null;
  const repository = await getPrisma().repositoryConnection.findFirst({
    where: {
      id: input.repositoryId,
      workspaceId: input.workspaceId,
      archived: false,
    },
    select: { id: true, fullName: true, provider: true },
  });
  if (!repository) return null;
  const reviewStatus = await readReviewStatus({
    workspaceId: input.workspaceId,
    repositoryId: repository.id,
    pullRequestNumber: input.pullRequestNumber,
  });
  return toOnboardingTestPullRequest(
    {
      number: input.pullRequestNumber,
      url: "",
      repositoryId: repository.id,
      repositoryFullName: repository.fullName,
      provider: repository.provider === "gitlab" ? "gitlab" : "github",
    },
    reviewStatus,
  );
}

/**
 * One read of the onboarding facts for a signed-in workspace member.
 * Returns null when the workspace is missing or the viewer is not a member.
 */
export async function loadOnboardingStatus(
  query: OnboardingStatusQuery,
): Promise<OnboardingStatus | null> {
  const actor = await getDashboardSignedInActor({ readOnly: true });
  if (!actor) return null;
  const prisma = getPrisma();
  const [workspace, scope] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: query.workspaceId },
      select: {
        deletionState: true,
        personalOwnerUserId: true,
        members: {
          where: { userId: actor.userId },
          select: { role: true },
        },
      },
    }),
    getDashboardWorkspaceScope(),
  ]);
  if (!workspace || workspace.deletionState !== "active") return null;
  const localOverride = scope.kind === "all";
  const role = workspace.personalOwnerUserId
    ? workspace.personalOwnerUserId === actor.userId
      ? "owner"
      : null
    : (workspace.members[0]?.role ?? null);
  if (!role && !localOverride) return null;
  const canManageWorkspace =
    localOverride || role === "owner" || role === "admin";

  const [personal, repositories, testPullRequest, providerCount] =
    await Promise.all([
      loadDashboardPersonalAccounts(query.workspaceId),
      prisma.repositoryConnection.findMany({
        where: { workspaceId: query.workspaceId },
        select: {
          id: true,
          fullName: true,
          selected: true,
          archived: true,
          setupStatus: true,
          provisioning: {
            select: { status: true },
            take: 1,
            orderBy: { updatedAt: "desc" },
          },
        },
        orderBy: { fullName: "asc" },
      }),
      readTestPullRequest({
        workspaceId: query.workspaceId,
        repositoryId: query.testRepositoryId ?? null,
        pullRequestNumber: query.testPullRequestNumber ?? null,
      }),
      prisma.workspaceProviderProfile.count({
        where: { workspaceId: query.workspaceId },
      }),
    ]);
  const accounts = await loadDashboardGatewayAccounts(
    query.workspaceId,
    personal,
  );
  const activeRepositories = repositories.filter(
    (repository) => !repository.archived,
  );
  const readyRepositories = activeRepositories.filter(
    (repository) =>
      repository.selected &&
      (repository.setupStatus === "configured" ||
        repository.provisioning.some((item) => item.status === "configured")),
  );
  const repositoryTarget =
    readyRepositories[0] ??
    activeRepositories.find((repository) => repository.selected) ??
    activeRepositories[0] ??
    null;

  return buildOnboardingStatus(query.workspaceId, {
    repositoryCount: activeRepositories.length,
    accountCount: activeAccounts(accounts),
    providerCount,
    readyRepositoryCount: readyRepositories.length,
    repositoryTarget: repositoryTarget
      ? { id: repositoryTarget.id, fullName: repositoryTarget.fullName }
      : null,
    testPullRequest,
    canManageWorkspace,
    accountsReadable: accounts.status === "ok",
    providersReadable: true,
  });
}
