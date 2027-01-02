import {
  countCompletedOnboardingTasks,
  deriveOnboardingTaskProgress,
  isFailedOnboardingReview,
  isSuccessfulOnboardingReview,
  type OnboardingReviewStatus,
  type OnboardingTaskId,
  type OnboardingTaskStatus,
} from "../domain/onboarding-progress";

export type OnboardingCapabilities = Readonly<{
  canManageAccounts: boolean;
  canManageProviders: boolean;
  canCreateTestPullRequest: boolean;
  canOpenRepository: boolean;
}>;

export type OnboardingAction =
  | Readonly<{ kind: "link"; label: string; href: string }>
  | Readonly<{
      kind: "create_test_pull_request";
      label: string;
      disabled: boolean;
      disabledReason?: string | undefined;
    }>
  | Readonly<{ kind: "none"; label: null }>;

export type OnboardingTaskView = Readonly<{
  id: OnboardingTaskId;
  status: OnboardingTaskStatus;
  title: string;
  summary: string;
  detail: string;
  action: OnboardingAction;
}>;

export type OnboardingRepositoryOption = Readonly<{
  id: string;
  fullName: string;
  provider: "github" | "gitlab";
}>;

export type OnboardingProviderOption = Readonly<{
  repositoryId: string;
  kind: "gateway" | "repository_secrets" | "hosted_pool";
  ready: boolean;
  summary: string;
}>;

export type OnboardingTestPullRequest = Readonly<{
  number: number;
  url: string;
  repositoryId: string;
  repositoryFullName: string;
  provider: "github" | "gitlab";
  reviewStatus: OnboardingReviewStatus;
}>;

export type OnboardingSnapshot = Readonly<{
  workspaceId: string;
  generatedAt: number;
  hidden: boolean;
  tasks: readonly OnboardingTaskView[];
  progress: Readonly<{ completed: number; total: number }>;
  providerOptions: readonly OnboardingProviderOption[];
  readyRepositories: readonly OnboardingRepositoryOption[];
  trackedTestPullRequest: OnboardingTestPullRequest | null;
  capabilities: OnboardingCapabilities;
  errors: readonly Readonly<{ scope: string; code: string }>[];
}>;

export type BuildOnboardingSnapshotInput = Readonly<{
  workspaceId: string;
  workspaceKey: string;
  generatedAt: number;
  repositoryCount: number;
  readyProviderRepositoryCount: number;
  readyRepositoryCount: number;
  hasPublishedReview: boolean;
  blockedRepositoryCount: number;
  repositoryTarget: OnboardingRepositoryOption | null;
  providerOptions: readonly OnboardingProviderOption[];
  readyRepositories: readonly OnboardingRepositoryOption[];
  trackedTestPullRequest: OnboardingTestPullRequest | null;
  capabilities: OnboardingCapabilities;
  errors: readonly Readonly<{ scope: string; code: string }>[];
  readErrors?: Partial<Record<OnboardingTaskId, boolean>> | undefined;
}>;

const TASK_COPY: Record<OnboardingTaskId, Readonly<{ title: string; detail: string }>> = {
  repositories: {
    title: "Repositories",
    detail:
      "Connect a GitHub App or GitLab installation so repositories appear in this workspace.",
  },
  provider: {
    title: "Review provider",
    detail:
      "Connect an account and choose a provider for at least one repository. The checklist accepts any usable provider path.",
  },
  repository: {
    title: "Repository ready",
    detail:
      "Install the repository workflow and make sure its provider, health and authorization are ready for review.",
  },
  first_review: {
    title: "First review",
    detail:
      "Open a test pull request, or open one manually. The step completes after a review finishes and publishes its result.",
  },
};

const PROVIDER_PATH_LABELS: Record<OnboardingProviderOption["kind"], string> = {
  gateway: "Account Gateway",
  repository_secrets: "Repository secrets",
  hosted_pool: "Hosted pool",
};

export function onboardingReviewStatusLabel(
  status: OnboardingReviewStatus,
): string {
  switch (status) {
    case "none":
      return "No test pull request yet";
    case "waiting":
      return "Pull request created — waiting for review";
    case "queued":
      return "Review queued";
    case "running":
      return "Review running";
    case "completed":
      return "First review completed";
    case "partial":
      return "Review finished with partial coverage";
    case "failed":
      return "Review did not complete";
    case "superseded":
      return "Review was superseded";
    case "unknown":
      return "Review status is unavailable";
  }
}

export function providerPathLabel(
  kind: OnboardingProviderOption["kind"],
): string {
  return PROVIDER_PATH_LABELS[kind];
}

function repositoriesHref(workspaceKey: string): string {
  return `/dashboard?${new URLSearchParams({
    section: "repositories",
    workspace: workspaceKey,
  }).toString()}#dashboard-section-content`;
}

function repositoryHref(
  workspaceKey: string,
  repository: OnboardingRepositoryOption,
): string {
  return `/dashboard?${new URLSearchParams({
    section: "repositories",
    workspace: workspaceKey,
    repository: repository.fullName,
    repository_id: repository.id,
  }).toString()}#repository-${encodeURIComponent(repository.id)}`;
}

function providersHref(workspaceKey: string): string {
  return `/dashboard?${new URLSearchParams({
    section: "providers",
    workspace: workspaceKey,
  }).toString()}#dashboard-section-content`;
}

function setupHref(workspaceKey: string): string {
  return `/dashboard/setup?${new URLSearchParams({
    workspace: workspaceKey,
  }).toString()}#dashboard-section-content`;
}

function accountsHref(workspaceKey: string): string {
  return `/dashboard/setup?${new URLSearchParams({
    workspace: workspaceKey,
    dialog: "add-account",
  }).toString()}#dashboard-section-content`;
}

function providerSummary(input: BuildOnboardingSnapshotInput): string {
  if (input.readyProviderRepositoryCount > 0) {
    const readyPaths = [
      ...new Set(
        input.providerOptions
          .filter((option) => option.ready)
          .map((option) => providerPathLabel(option.kind)),
      ),
    ];
    return readyPaths.length > 0
      ? `${readyPaths.join(", ")} ready`
      : "A review provider is ready";
  }
  return "Choose a review provider";
}

function repositorySummary(input: BuildOnboardingSnapshotInput): string {
  if (input.readyRepositoryCount > 0) {
    return `${input.readyRepositoryCount} ${input.readyRepositoryCount === 1 ? "repository" : "repositories"} ready`;
  }
  if (input.blockedRepositoryCount > 0) return "Repository setup needs attention";
  return "Finish one repository setup";
}

function firstReviewSummary(input: BuildOnboardingSnapshotInput): string {
  if (input.trackedTestPullRequest) {
    const label = onboardingReviewStatusLabel(
      input.trackedTestPullRequest.reviewStatus,
    );
    if (isFailedOnboardingReview(input.trackedTestPullRequest.reviewStatus)) {
      return label;
    }
    return label;
  }
  if (input.hasPublishedReview) return "First review completed";
  return "Create or open a pull request";
}

function taskSummary(
  id: OnboardingTaskId,
  input: BuildOnboardingSnapshotInput,
): string {
  switch (id) {
    case "repositories":
      return input.repositoryCount > 0
        ? `${input.repositoryCount} ${input.repositoryCount === 1 ? "repository" : "repositories"} synced`
        : "Connect repositories";
    case "provider":
      return providerSummary(input);
    case "repository":
      return repositorySummary(input);
    case "first_review":
      return firstReviewSummary(input);
  }
}

function taskAction(
  id: OnboardingTaskId,
  input: BuildOnboardingSnapshotInput,
): OnboardingAction {
  switch (id) {
    case "repositories":
      return {
        kind: "link",
        label: input.repositoryCount > 0 ? "View repositories" : "Connect repositories",
        href: repositoriesHref(input.workspaceKey),
      };
    case "provider":
      if (!input.capabilities.canManageProviders) {
        return {
          kind: "link",
          label: "Open setup",
          href: setupHref(input.workspaceKey),
        };
      }
      return {
        kind: "link",
        label: input.readyProviderRepositoryCount > 0 ? "View providers" : "Set up provider",
        href: providersHref(input.workspaceKey),
      };
    case "repository":
      return input.repositoryTarget
        ? {
            kind: "link",
            label: "Open repository",
            href: repositoryHref(input.workspaceKey, input.repositoryTarget),
          }
        : {
            kind: "link",
            label: "View repositories",
            href: repositoriesHref(input.workspaceKey),
          };
    case "first_review": {
      if (input.readyRepositories.length === 0 || !input.capabilities.canCreateTestPullRequest) {
        return {
          kind: "link",
          label: "Finish repository setup",
          href: repositoriesHref(input.workspaceKey),
        };
      }
      return {
        kind: "create_test_pull_request",
        label: "Create test pull request",
        disabled: false,
      };
    }
  }
}

export function buildOnboardingSnapshot(
  input: BuildOnboardingSnapshotInput,
): OnboardingSnapshot {
  const progress = deriveOnboardingTaskProgress({
    repositoryCount: input.repositoryCount,
    readyProviderRepositoryCount: input.readyProviderRepositoryCount,
    readyRepositoryCount: input.readyRepositoryCount,
    hasPublishedReview: input.hasPublishedReview,
    blockedRepositoryCount: input.blockedRepositoryCount,
    readErrors: input.readErrors,
  });
  const tasks = progress.map(
    (task): OnboardingTaskView => ({
      id: task.id,
      status: task.status,
      title: TASK_COPY[task.id].title,
      summary: taskSummary(task.id, input),
      detail: TASK_COPY[task.id].detail,
      action: taskAction(task.id, input),
    }),
  );
  return {
    workspaceId: input.workspaceId,
    generatedAt: input.generatedAt,
    hidden: input.hasPublishedReview,
    tasks,
    progress: {
      completed: countCompletedOnboardingTasks(progress),
      total: progress.length,
    },
    providerOptions: input.providerOptions,
    readyRepositories: input.readyRepositories,
    trackedTestPullRequest: input.trackedTestPullRequest,
    capabilities: input.capabilities,
    errors: input.errors,
  };
}

export function accountsActionHref(workspaceKey: string): string {
  return accountsHref(workspaceKey);
}

export function onboardingReviewIsSuccessful(
  status: OnboardingReviewStatus,
): boolean {
  return isSuccessfulOnboardingReview(status);
}
