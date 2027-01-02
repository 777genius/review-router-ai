export const ONBOARDING_TASK_IDS = [
  "repositories",
  "provider",
  "repository",
  "first_review",
] as const;

export type OnboardingTaskId = (typeof ONBOARDING_TASK_IDS)[number];

export type OnboardingTaskStatus =
  | "complete"
  | "current"
  | "upcoming"
  | "blocked"
  | "unknown";

export type OnboardingReviewStatus =
  | "none"
  | "waiting"
  | "queued"
  | "running"
  | "completed"
  | "partial"
  | "failed"
  | "superseded"
  | "unknown";

export type OnboardingTaskFacts = Readonly<{
  repositoryCount: number;
  readyProviderRepositoryCount: number;
  readyRepositoryCount: number;
  hasPublishedReview: boolean;
  blockedRepositoryCount: number;
  readErrors?: Partial<Record<OnboardingTaskId, boolean>> | undefined;
}>;

export type OnboardingTaskProgress = Readonly<{
  id: OnboardingTaskId;
  status: OnboardingTaskStatus;
}>;

export function isSuccessfulOnboardingReview(
  status: OnboardingReviewStatus,
): boolean {
  return status === "completed" || status === "partial";
}

export function isFailedOnboardingReview(
  status: OnboardingReviewStatus,
): boolean {
  return status === "failed" || status === "superseded";
}

export function mapReviewExecutionState(
  state: string | null | undefined,
): OnboardingReviewStatus {
  switch (state) {
    case "planned":
      return "queued";
    case "running":
      return "running";
    case "completed":
      return "completed";
    case "partial":
      return "partial";
    case "failed":
      return "failed";
    case "superseded":
      return "superseded";
    default:
      return "unknown";
  }
}

export function mapReviewIntentState(input: {
  readonly admissionState: string | null;
  readonly state: string | null;
}): OnboardingReviewStatus {
  if (input.admissionState === "rejected") return "failed";
  if (input.state === "superseded") return "superseded";
  if (input.state === "terminal") return "failed";
  return "queued";
}

function taskComplete(
  facts: OnboardingTaskFacts,
  task: OnboardingTaskId,
): boolean {
  switch (task) {
    case "repositories":
      return facts.repositoryCount > 0;
    case "provider":
      return facts.readyProviderRepositoryCount > 0;
    case "repository":
      return facts.readyRepositoryCount > 0;
    case "first_review":
      return facts.hasPublishedReview;
  }
}

function taskBlocked(
  facts: OnboardingTaskFacts,
  task: OnboardingTaskId,
): boolean {
  if (task === "repository") return facts.blockedRepositoryCount > 0;
  return false;
}

export function deriveOnboardingTaskProgress(
  facts: OnboardingTaskFacts,
): readonly OnboardingTaskProgress[] {
  const completed = ONBOARDING_TASK_IDS.map((id) => taskComplete(facts, id));
  const currentIndex = completed.findIndex((complete) => !complete);
  return ONBOARDING_TASK_IDS.map((id, index): OnboardingTaskProgress => {
    if (facts.readErrors?.[id]) return { id, status: "unknown" };
    if (completed[index]) return { id, status: "complete" };
    if (index !== currentIndex) return { id, status: "upcoming" };
    return {
      id,
      status: taskBlocked(facts, id) ? "blocked" : "current",
    };
  });
}

export function countCompletedOnboardingTasks(
  progress: readonly OnboardingTaskProgress[],
): number {
  return progress.filter((task) => task.status === "complete").length;
}
