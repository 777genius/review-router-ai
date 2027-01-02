import {
  ONBOARDING_STEP_IDS,
  canCreateOnboardingTestPullRequest,
  countCompletedOnboardingSteps,
  isOnboardingStepComplete,
  type OnboardingFacts,
  type OnboardingReviewStatus,
  type OnboardingStepId,
  type OnboardingTestPullRequest,
} from "../domain/onboarding-progress";

export type OnboardingStepState = "complete" | "current" | "upcoming";

export type OnboardingStepActionKind =
  | "link"
  | "create-pr"
  | "refresh"
  | "none";

export type OnboardingStepView = Readonly<{
  id: OnboardingStepId;
  state: OnboardingStepState;
  title: string;
  summary: string;
  detail: string;
  actionLabel: string | null;
  actionKind: OnboardingStepActionKind;
  actionDisabled: boolean;
}>;

export type OnboardingStatus = Readonly<{
  workspaceId: string;
  generatedAt: number;
  facts: OnboardingFacts;
  steps: readonly OnboardingStepView[];
  completed: number;
  total: number;
}>;

const STEP_COPY: Record<
  OnboardingStepId,
  Readonly<{ title: string; detail: string }>
> = {
  repositories: {
    title: "Sync repositories",
    detail:
      "ReviewRouter discovers repositories through the connected GitHub App or GitLab installation. They appear in this workspace automatically once the connection is active.",
  },
  account: {
    title: "Add a provider account",
    detail:
      "Connect the account your reviews will use, such as Codex, Claude Code, OpenAI, or OpenRouter. The credential stays in ReviewRouter and can be reused across repositories. Workspace owners and admins manage shared accounts.",
  },
  provider: {
    title: "Choose a provider",
    detail:
      "Pick a provider and model for the workspace default, or choose one for an individual repository. Repositories without their own provider inherit the workspace default.",
  },
  repository: {
    title: "Finish one repository setup",
    detail:
      "Open a repository, create its setup pull request, and merge it. When the workflow is installed and its provider is ready, the repository shows as ready to review.",
  },
  first_review: {
    title: "Get your first review",
    detail:
      "Create a small test pull request in a ready repository to verify that ReviewRouter starts automatically. If the result is not what you expect, adjust your provider or settings and create a new test pull request.",
  },
};

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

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
  }
}

function repositoriesSummary(facts: OnboardingFacts): string {
  return facts.repositoryCount > 0
    ? `${plural(facts.repositoryCount, "repository", "repositories")} synced`
    : "Connect repositories to this workspace";
}

function accountSummary(facts: OnboardingFacts): string {
  if (facts.accountCount > 0)
    return plural(facts.accountCount, "account", "accounts") + " connected";
  if (!facts.accountsReadable) return "Account status is unavailable";
  if (!facts.canManageWorkspace)
    return "A workspace owner or admin needs to add an account";
  return "Add a provider account";
}

function providerSummary(facts: OnboardingFacts): string {
  if (facts.providerCount > 0)
    return `${plural(facts.providerCount, "provider", "providers")} configured`;
  if (!facts.providersReadable) return "Provider status is unavailable";
  if (!facts.canManageWorkspace)
    return "A workspace owner or admin needs to choose a provider";
  return "Add a provider and model";
}

function repositorySummary(facts: OnboardingFacts): string {
  return facts.readyRepositoryCount > 0
    ? `${plural(facts.readyRepositoryCount, "repository", "repositories")} ready`
    : "Finish one repository's setup";
}

function firstReviewSummary(facts: OnboardingFacts): string {
  if (!facts.testPullRequest) return "Create a test pull request";
  return onboardingReviewStatusLabel(facts.testPullRequest.reviewStatus);
}

function actionLabel(
  step: OnboardingStepId,
  facts: OnboardingFacts,
): string | null {
  switch (step) {
    case "repositories":
      return facts.repositoryCount > 0
        ? "View repositories"
        : "Connect repositories";
    case "account":
      return facts.accountCount > 0 ? "Open accounts" : "Add account";
    case "provider":
      return facts.providerCount > 0 ? "Open providers" : "Add provider";
    case "repository":
      return facts.repositoryTarget ? "Open repository" : "View repositories";
    case "first_review":
      return facts.testPullRequest
        ? "Create new test pull request"
        : "Create test pull request";
  }
}

export function buildOnboardingStatus(
  workspaceId: string,
  facts: OnboardingFacts,
  generatedAt = Date.now(),
): OnboardingStatus {
  const currentStep = ONBOARDING_STEP_IDS.find(
    (step) => !isOnboardingStepComplete(facts, step),
  );
  const steps = ONBOARDING_STEP_IDS.map((id): OnboardingStepView => {
    const complete = isOnboardingStepComplete(facts, id);
    const state: OnboardingStepState = complete
      ? "complete"
      : id === currentStep
        ? "current"
        : "upcoming";
    const summary =
      id === "repositories"
        ? repositoriesSummary(facts)
        : id === "account"
          ? accountSummary(facts)
          : id === "provider"
            ? providerSummary(facts)
            : id === "repository"
              ? repositorySummary(facts)
              : firstReviewSummary(facts);
    const kind: OnboardingStepActionKind =
      id === "first_review" ? "create-pr" : "link";
    const disabled =
      id === "first_review"
        ? !canCreateOnboardingTestPullRequest(facts)
        : (id === "account" || id === "provider") && !facts.canManageWorkspace;
    return {
      id,
      state,
      title: STEP_COPY[id].title,
      summary,
      detail: STEP_COPY[id].detail,
      actionLabel: actionLabel(id, facts),
      actionKind: kind,
      actionDisabled: disabled,
    };
  });
  return {
    workspaceId,
    generatedAt,
    facts,
    steps,
    completed: countCompletedOnboardingSteps(facts),
    total: ONBOARDING_STEP_IDS.length,
  };
}

export function onboardingStepHref(
  step: OnboardingStepId,
  workspaceKey: string,
  facts: OnboardingFacts,
): string {
  switch (step) {
    case "repositories": {
      const query = new URLSearchParams({
        section: "repositories",
        workspace: workspaceKey,
      });
      return `/dashboard?${query.toString()}#dashboard-section-content`;
    }
    case "account": {
      const query = new URLSearchParams({
        workspace: workspaceKey,
        dialog: "add-account",
      });
      return `/dashboard/setup?${query.toString()}#dashboard-section-content`;
    }
    case "provider": {
      const query = new URLSearchParams({
        section: "providers",
        workspace: workspaceKey,
        dialog: "add-provider",
      });
      return `/dashboard?${query.toString()}#dashboard-section-content`;
    }
    case "repository": {
      const query = new URLSearchParams({
        section: "repositories",
        workspace: workspaceKey,
      });
      if (facts.repositoryTarget) {
        query.set("repository", facts.repositoryTarget.fullName);
        query.set("repository_id", facts.repositoryTarget.id);
        return `/dashboard?${query.toString()}#repository-${encodeURIComponent(facts.repositoryTarget.id)}`;
      }
      return `/dashboard?${query.toString()}#dashboard-section-content`;
    }
    case "first_review":
      return `/dashboard?${new URLSearchParams({
        section: "repositories",
        workspace: workspaceKey,
      }).toString()}#dashboard-section-content`;
  }
}

export type OnboardingTestPullRequestRecord = Readonly<{
  number: number;
  url: string;
  repositoryId: string;
  repositoryFullName: string;
  provider: "github" | "gitlab";
}>;

export function toOnboardingTestPullRequest(
  record: OnboardingTestPullRequestRecord,
  reviewStatus: OnboardingReviewStatus,
): OnboardingTestPullRequest {
  return {
    number: record.number,
    url: record.url,
    repositoryId: record.repositoryId,
    repositoryFullName: record.repositoryFullName,
    reviewStatus,
  };
}

export function onboardingStatusFingerprint(
  status: OnboardingStatus | undefined,
): string {
  if (!status) return "pending";
  return `${status.completed}/${status.total}:${status.steps
    .map((step) => `${step.id}=${step.state}`)
    .join(",")}`;
}
