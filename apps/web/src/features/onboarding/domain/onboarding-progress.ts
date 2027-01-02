export const ONBOARDING_STEP_IDS = [
  "repositories",
  "account",
  "provider",
  "repository",
  "first_review",
] as const;

export type OnboardingStepId = (typeof ONBOARDING_STEP_IDS)[number];

export type OnboardingReviewStatus =
  | "none"
  | "waiting"
  | "queued"
  | "running"
  | "completed"
  | "partial"
  | "failed"
  | "superseded";

export type OnboardingTestPullRequest = Readonly<{
  number: number;
  url: string;
  repositoryId: string;
  repositoryFullName: string;
  reviewStatus: OnboardingReviewStatus;
}>;

export type OnboardingFacts = Readonly<{
  repositoryCount: number;
  accountCount: number;
  providerCount: number;
  readyRepositoryCount: number;
  repositoryTarget: Readonly<{
    id: string;
    fullName: string;
  }> | null;
  testPullRequest: OnboardingTestPullRequest | null;
  canManageWorkspace: boolean;
  accountsReadable: boolean;
  providersReadable: boolean;
}>;

export function isOnboardingStepComplete(
  facts: OnboardingFacts,
  step: OnboardingStepId,
): boolean {
  switch (step) {
    case "repositories":
      return facts.repositoryCount > 0;
    case "account":
      return facts.accountCount > 0;
    case "provider":
      return facts.providerCount > 0;
    case "repository":
      return facts.readyRepositoryCount > 0;
    case "first_review":
      return (
        facts.testPullRequest?.reviewStatus === "completed" ||
        facts.testPullRequest?.reviewStatus === "partial"
      );
  }
}

export function countCompletedOnboardingSteps(facts: OnboardingFacts): number {
  return ONBOARDING_STEP_IDS.filter((step) =>
    isOnboardingStepComplete(facts, step),
  ).length;
}

export function isOnboardingComplete(facts: OnboardingFacts): boolean {
  return countCompletedOnboardingSteps(facts) === ONBOARDING_STEP_IDS.length;
}

export function canCreateOnboardingTestPullRequest(
  facts: OnboardingFacts,
): boolean {
  return facts.readyRepositoryCount > 0 && facts.canManageWorkspace;
}
