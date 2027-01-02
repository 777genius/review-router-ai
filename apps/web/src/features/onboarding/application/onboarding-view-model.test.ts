import { describe, expect, it } from "vitest";
import {
  buildOnboardingSnapshot,
  onboardingReviewStatusLabel,
  type BuildOnboardingSnapshotInput,
} from "./onboarding-view-model";
import {
  deriveOnboardingTaskProgress,
  isSuccessfulOnboardingReview,
  mapReviewExecutionState,
} from "../domain/onboarding-progress";

function input(
  overrides: Partial<BuildOnboardingSnapshotInput> = {},
): BuildOnboardingSnapshotInput {
  return {
    workspaceId: "workspace-1",
    workspaceKey: "acme",
    generatedAt: 1,
    repositoryCount: 2,
    readyProviderRepositoryCount: 1,
    readyRepositoryCount: 1,
    hasPublishedReview: false,
    blockedRepositoryCount: 0,
    repositoryTarget: { id: "repo-1", fullName: "acme/shop", provider: "github" },
    providerOptions: [
      {
        repositoryId: "repo-1",
        kind: "gateway",
        ready: true,
        summary: "Ready for this repository",
      },
    ],
    readyRepositories: [
      { id: "repo-1", fullName: "acme/shop", provider: "github" },
    ],
    trackedTestPullRequest: null,
    capabilities: {
      canManageAccounts: true,
      canManageProviders: true,
      canCreateTestPullRequest: true,
      canOpenRepository: true,
    },
    errors: [],
    ...overrides,
  };
}

describe("onboarding snapshot", () => {
  it("uses four outcome tasks and only completes the first review on a terminal result", () => {
    const snapshot = buildOnboardingSnapshot(input());
    expect(snapshot.tasks.map((task) => task.id)).toEqual([
      "repositories",
      "provider",
      "repository",
      "first_review",
    ]);
    expect(snapshot.progress).toEqual({ completed: 3, total: 4 });
    expect(snapshot.hidden).toBe(false);
    expect(snapshot.tasks[3]?.status).toBe("current");
    expect(snapshot.tasks[3]?.action).toMatchObject({
      kind: "create_test_pull_request",
    });
  });

  it("hides the checklist after completed evidence and keeps failed reviews visible", () => {
    expect(
      buildOnboardingSnapshot(input({ hasPublishedReview: true })).hidden,
    ).toBe(true);
    expect(
      buildOnboardingSnapshot(
        input({
          trackedTestPullRequest: {
            number: 12,
            url: "https://github.com/acme/shop/pull/12",
            repositoryId: "repo-1",
            repositoryFullName: "acme/shop",
            provider: "github",
            reviewStatus: "failed",
          },
        }),
      ).hidden,
    ).toBe(false);
    expect(
      buildOnboardingSnapshot(
        input({
          hasPublishedReview: true,
          trackedTestPullRequest: {
            number: 12,
            url: "https://github.com/acme/shop/pull/12",
            repositoryId: "repo-1",
            repositoryFullName: "acme/shop",
            provider: "github",
            reviewStatus: "completed",
          },
        }),
      ).trackedTestPullRequest?.reviewStatus,
    ).toBe("completed");
  });

  it("marks unknown reads as unknown rather than completion", () => {
    const progress = deriveOnboardingTaskProgress({
      repositoryCount: 2,
      readyProviderRepositoryCount: 1,
      readyRepositoryCount: 1,
      hasPublishedReview: false,
      blockedRepositoryCount: 0,
      readErrors: { first_review: true },
    });
    expect(progress[3]).toEqual({ id: "first_review", status: "unknown" });
  });

  it("maps only terminal successful states to completion", () => {
    expect(mapReviewExecutionState("completed")).toBe("completed");
    expect(mapReviewExecutionState("partial")).toBe("partial");
    expect(mapReviewExecutionState("planned")).toBe("queued");
    expect(mapReviewExecutionState("mystery")).toBe("unknown");
    expect(isSuccessfulOnboardingReview("running")).toBe(false);
    expect(isSuccessfulOnboardingReview("unknown")).toBe(false);
    expect(onboardingReviewStatusLabel("unknown")).toContain("unavailable");
  });
});
