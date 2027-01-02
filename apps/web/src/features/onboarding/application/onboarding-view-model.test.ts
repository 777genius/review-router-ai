import { describe, expect, it } from "vitest";
import type { OnboardingFacts } from "../domain/onboarding-progress";
import {
  buildOnboardingStatus,
  onboardingStepHref,
} from "./onboarding-view-model";

const emptyFacts: OnboardingFacts = {
  repositoryCount: 0,
  accountCount: 0,
  providerCount: 0,
  readyRepositoryCount: 0,
  repositoryTarget: null,
  testPullRequest: null,
  canManageWorkspace: true,
  accountsReadable: true,
  providersReadable: true,
};

describe("onboarding view model", () => {
  it("starts with repositories as the current step", () => {
    const status = buildOnboardingStatus("workspace-1", emptyFacts, 1);
    expect(status.completed).toBe(0);
    expect(status.total).toBe(5);
    expect(status.steps.map((step) => step.state)).toEqual([
      "current",
      "upcoming",
      "upcoming",
      "upcoming",
      "upcoming",
    ]);
    expect(status.steps[4]?.actionDisabled).toBe(true);
  });

  it("advances step by step and enables the test pull request when a repository is ready", () => {
    const status = buildOnboardingStatus(
      "workspace-1",
      {
        ...emptyFacts,
        repositoryCount: 3,
        accountCount: 1,
        providerCount: 1,
        readyRepositoryCount: 1,
        repositoryTarget: { id: "repo-1", fullName: "acme/shop" },
      },
      1,
    );
    expect(status.completed).toBe(4);
    expect(status.steps[4]).toMatchObject({
      state: "current",
      summary: "Create a test pull request",
      actionDisabled: false,
    });
  });

  it("marks the checklist complete after the first review finishes", () => {
    const status = buildOnboardingStatus(
      "workspace-1",
      {
        ...emptyFacts,
        repositoryCount: 1,
        accountCount: 1,
        providerCount: 1,
        readyRepositoryCount: 1,
        testPullRequest: {
          number: 12,
          url: "https://github.com/acme/shop/pull/12",
          repositoryId: "repo-1",
          repositoryFullName: "acme/shop",
          reviewStatus: "completed",
        },
      },
      1,
    );
    expect(status.completed).toBe(5);
    expect(status.steps.every((step) => step.state === "complete")).toBe(true);
  });

  it("keeps the review step current while the test review is running", () => {
    const status = buildOnboardingStatus(
      "workspace-1",
      {
        ...emptyFacts,
        repositoryCount: 1,
        accountCount: 1,
        providerCount: 1,
        readyRepositoryCount: 1,
        testPullRequest: {
          number: 12,
          url: "https://github.com/acme/shop/pull/12",
          repositoryId: "repo-1",
          repositoryFullName: "acme/shop",
          reviewStatus: "running",
        },
      },
      1,
    );
    expect(status.steps[4]).toMatchObject({
      state: "current",
      summary: "Review running",
      actionLabel: "Create new test pull request",
    });
  });

  it("builds action links that land on the right dialog or repository", () => {
    const facts: OnboardingFacts = {
      ...emptyFacts,
      repositoryTarget: { id: "repo-1", fullName: "acme/shop" },
    };
    expect(onboardingStepHref("account", "acme", facts)).toBe(
      "/dashboard/setup?workspace=acme&dialog=add-account#dashboard-section-content",
    );
    expect(onboardingStepHref("provider", "acme", facts)).toBe(
      "/dashboard?section=providers&workspace=acme&dialog=add-provider#dashboard-section-content",
    );
    expect(onboardingStepHref("repository", "acme", facts)).toBe(
      "/dashboard?section=repositories&workspace=acme&repository=acme%2Fshop&repository_id=repo-1#repository-repo-1",
    );
  });

  it("disables account and provider actions for non-managing members", () => {
    const status = buildOnboardingStatus("workspace-1", {
      ...emptyFacts,
      canManageWorkspace: false,
    });
    expect(status.steps[1]?.actionDisabled).toBe(true);
    expect(status.steps[1]?.summary).toContain("workspace owner or admin");
    expect(status.steps[2]?.actionDisabled).toBe(true);
  });
});
