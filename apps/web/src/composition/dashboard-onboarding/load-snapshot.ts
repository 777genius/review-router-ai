import {
  hydrateDashboardGatewayAccounts,
  loadDashboardGatewayAccounts,
  loadDashboardPersonalAccounts,
} from "../../features/account-gateway/server";
import { loadDashboardBaseShellData } from "../../features/dashboard-workspace/server";
import {
  dashboardWorkspaceUrlKey,
  type DashboardWorkspaceSummary,
} from "../../features/source-connections/public";
import {
  buildOnboardingSnapshot,
  isSuccessfulOnboardingReview,
  mapReviewExecutionState,
  mapReviewIntentState,
  type OnboardingProviderOption,
  type OnboardingRepositoryOption,
  type OnboardingReviewStatus,
  type OnboardingSnapshot,
  type OnboardingTestPullRequest,
} from "../../features/onboarding/public";
import { getPrisma } from "../../platform/database/prisma";
import { loadDashboardSectionData } from "../dashboard-workspace/dashboard-section-data";
import { resolveWorkspaceRepositoryReadiness } from "../dashboard-workspace/workspace-repository-readiness";

export type LoadOnboardingSnapshotQuery = Readonly<{
  workspaceId: string;
  testRepositoryId?: string | null;
  testPullRequestNumber?: number | null;
  preview?: boolean;
}>;

function activeSelectedRepositories(
  repositories: Awaited<
    ReturnType<typeof loadDashboardSectionData>
  >["repositories"],
) {
  return repositories.filter((repository) => repository.selected && !repository.archived);
}

function readyForTestPullRequest(
  readiness: Awaited<
    ReturnType<typeof resolveWorkspaceRepositoryReadiness>
  >[number],
): boolean {
  return (
    readiness.repository.selected &&
    !readiness.repository.archived &&
    readiness.state !== "attention" &&
    readiness.state !== "unavailable" &&
    readiness.step === "ready" &&
    (readiness.state === "ready" || readiness.state === "unverified")
  );
}

function repositoryUrl(input: {
  provider: "github" | "gitlab";
  fullName: string;
  sourceBaseUrl: string | null;
  number: number;
}): string {
  if (input.provider === "gitlab") {
    const base = (input.sourceBaseUrl ?? "").replace(/\/+$/u, "");
    return `${base}/${input.fullName}/-/merge_requests/${input.number}`;
  }
  return `https://github.com/${input.fullName}/pull/${input.number}`;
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
      orderBy: [{ updatedAt: "desc" }, { executionId: "desc" }],
      select: { state: true },
    }),
    prisma.reviewRequestedIntent.findFirst({
      where,
      orderBy: [{ createdAt: "desc" }, { requestId: "desc" }],
      select: { state: true, admissionState: true },
    }),
  ]);
  if (execution) return mapReviewExecutionState(execution.state);
  if (intent)
    return mapReviewIntentState({
      state: intent.state,
      admissionState: intent.admissionState,
    });
  return "waiting";
}

async function loadReviewEvidence(input: {
  workspaceId: string;
  repositoryIds: readonly string[];
  trackedRepositoryId: string | null;
  trackedPullRequestNumber: number | null;
}): Promise<{
  hasPublishedReview: boolean;
  trackedUseful: boolean;
}> {
  const prisma = getPrisma();
  const published = await prisma.reviewExecutionV2.findFirst({
    where: {
      workspaceId: input.workspaceId,
      ...(input.repositoryIds.length > 0
        ? { repositoryConnectionId: { in: [...input.repositoryIds] } }
        : { repositoryConnectionId: "__no_visible_repository__" }),
      state: { in: ["completed", "partial"] },
    },
    orderBy: [{ updatedAt: "desc" }, { executionId: "desc" }],
    select: { executionId: true },
  });
  let trackedUseful = false;
  if (input.trackedRepositoryId && input.trackedPullRequestNumber) {
    const status = await readReviewStatus({
      workspaceId: input.workspaceId,
      repositoryId: input.trackedRepositoryId,
      pullRequestNumber: input.trackedPullRequestNumber,
    });
    trackedUseful = isSuccessfulOnboardingReview(status);
  }
  return { hasPublishedReview: published !== null || trackedUseful, trackedUseful };
}

export async function loadOnboardingSnapshot(
  query: LoadOnboardingSnapshotQuery,
): Promise<OnboardingSnapshot | null> {
  const base = await loadDashboardBaseShellData();
  const selectedWorkspace: DashboardWorkspaceSummary | undefined =
    base.workspaces.find(
      (workspace) => workspace.workspace.id === query.workspaceId,
    );
  if (!selectedWorkspace) return null;

  const workspaceId = selectedWorkspace.workspace.id;
  const workspaceKey = dashboardWorkspaceUrlKey(
    selectedWorkspace.workspace,
    base.workspaces,
  );
  const [data, personal] = await Promise.all([
    loadDashboardSectionData(
      selectedWorkspace,
      "repositories",
      base.repositoryAccess,
      undefined,
      base.signedInActor,
    ),
    loadDashboardPersonalAccounts(workspaceId),
  ]);
  const initialGatewayAccounts = await loadDashboardGatewayAccounts(
    workspaceId,
    personal,
  );
  const gatewayAccounts = await hydrateDashboardGatewayAccounts(
    workspaceId,
    personal,
    initialGatewayAccounts,
    [
      data.reviewConfig?.config,
      ...data.repositoryConfigs.map((row) => row.effective),
    ].flatMap(
      (config) =>
        config?.providers.flatMap((provider) =>
          provider.authMode === "codex_account_gateway"
            ? [provider.gatewayBindingId]
            : [],
        ) ?? [],
    ),
  );
  const readiness = resolveWorkspaceRepositoryReadiness(data, {
    gatewayAccounts,
  });
  const previewMode =
    query.preview === true &&
    process.env.REVIEW_ROUTER_ONBOARDING_PREVIEW === "1";
  const visibleRepositories = activeSelectedRepositories(data.repositories);
  const visibleIds = new Set(visibleRepositories.map((repository) => repository.id));
  const trackedRepository =
    query.testRepositoryId && visibleIds.has(query.testRepositoryId)
      ? visibleRepositories.find((repository) => repository.id === query.testRepositoryId) ?? null
      : null;
  const trackedPullRequestNumber = query.testPullRequestNumber ?? null;
  const errors: Array<{ scope: string; code: string }> = [];
  let hasPublishedReview = false;
  let trackedReviewStatus: OnboardingReviewStatus = "waiting";
  try {
    const review = await loadReviewEvidence({
      workspaceId,
      repositoryIds: visibleRepositories.map((repository) => repository.id),
      trackedRepositoryId: trackedRepository?.id ?? null,
      trackedPullRequestNumber:
        trackedRepository && trackedPullRequestNumber ? trackedPullRequestNumber : null,
    });
    hasPublishedReview = review.hasPublishedReview;
  } catch {
    errors.push({ scope: "review", code: "review_evidence_unavailable" });
  }
  if (trackedRepository && trackedPullRequestNumber) {
    try {
      trackedReviewStatus = await readReviewStatus({
        workspaceId,
        repositoryId: trackedRepository.id,
        pullRequestNumber: trackedPullRequestNumber,
      });
    } catch {
      trackedReviewStatus = "unknown";
      errors.push({ scope: "review", code: "review_evidence_unavailable" });
    }
  }

  const readableRepositories = readiness.filter(
    (item) => item.repository.selected && !item.repository.archived,
  );
  const providerOptions = readiness.flatMap(
    (item) =>
      item.providerPaths.map(
        (path): OnboardingProviderOption => ({
          repositoryId: item.repository.id,
          kind: path.kind,
          ready: path.ready,
          summary: path.ready
            ? "Ready for this repository"
            : "Needs setup before reviews can run",
        }),
      ),
  );
  const readyRepositories = readableRepositories
    .filter((item) => previewMode || readyForTestPullRequest(item))
    .map(
      (item): OnboardingRepositoryOption => ({
        id: item.repository.id,
        fullName: item.repository.fullName,
        provider: item.repository.provider === "gitlab" ? "gitlab" : "github",
      }),
    );
  const readyRepositoryIds = new Set(readyRepositories.map((repository) => repository.id));
  const readyProviderRepositoryIds = new Set(
    providerOptions.filter((option) => option.ready).map((option) => option.repositoryId),
  );
  const blockedRepositoryCount = previewMode
    ? 0
    : readableRepositories.filter((item) => item.state === "attention").length;
  const repositoryTarget =
    readyRepositories[0] ??
    (readableRepositories[0]
      ? {
          id: readableRepositories[0].repository.id,
          fullName: readableRepositories[0].repository.fullName,
          provider:
            readableRepositories[0].repository.provider === "gitlab"
              ? ("gitlab" as const)
              : ("github" as const),
        }
      : null);
  const trackedTestPullRequest: OnboardingTestPullRequest | null =
    trackedRepository && trackedPullRequestNumber
      ? {
          number: trackedPullRequestNumber,
          url: repositoryUrl({
            provider: trackedRepository.provider === "gitlab" ? "gitlab" : "github",
            fullName: trackedRepository.fullName,
            sourceBaseUrl: trackedRepository.sourceBaseUrl ?? null,
            number: trackedPullRequestNumber,
          }),
          repositoryId: trackedRepository.id,
          repositoryFullName: trackedRepository.fullName,
          provider: trackedRepository.provider === "gitlab" ? "gitlab" : "github",
          reviewStatus: trackedReviewStatus,
        }
      : null;
  const canManageProviders = data.canSetDefaultProvider === true;

  return buildOnboardingSnapshot({
    workspaceId,
    workspaceKey,
    generatedAt: Date.now(),
    repositoryCount: visibleRepositories.length,
    readyProviderRepositoryCount: readyProviderRepositoryIds.size,
    readyRepositoryCount: readyRepositoryIds.size,
    hasPublishedReview: previewMode ? false : hasPublishedReview,
    blockedRepositoryCount,
    repositoryTarget,
    providerOptions,
    readyRepositories,
    trackedTestPullRequest,
    capabilities: {
      canManageAccounts: data.hasWorkspaceWideAccess,
      canManageProviders,
      canCreateTestPullRequest: readyRepositories.length > 0,
      canOpenRepository: repositoryTarget !== null,
    },
    errors,
    readErrors: errors.some((error) => error.scope === "review")
      ? { first_review: true }
      : undefined,
  });
}
