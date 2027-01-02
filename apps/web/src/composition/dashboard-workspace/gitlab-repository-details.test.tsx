// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { presentGitLabReview } from "../../features/source-connections/public";
import {
  GitLabRepositoryDetails,
  gitLabRepositoryStatus,
} from "./gitlab-repository-details";

afterEach(cleanup);
describe("GitLab repository details", () => {
  const repository = {
    externalRepositoryId: "42",
    sourceBaseUrl: "https://gitlab.com",
    selected: true,
    archived: false,
    setupStatus: "configured" as const,
    gitLabConnectedByViewer: true,
  };
  it("distinguishes recorded setup from review readiness and links to revalidation", () => {
    render(
      <GitLabRepositoryDetails
        repository={repository}
        workspaceId="workspace-1"
        mutationsEnabled
      />,
    );
    expect(
      screen.getByText(
        /does not verify AI model credentials or a successful review/,
      ),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Recheck GitLab setup" })
        .getAttribute("href"),
    ).toBe("/setup/gitlab?projectId=42&workspaceId=workspace-1");
  });
  it("does not offer revalidation for an unavailable project or when changes are disabled", () => {
    const view = render(
      <GitLabRepositoryDetails
        repository={{ ...repository, selected: false }}
        workspaceId="w"
        mutationsEnabled
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
    view.rerender(
      <GitLabRepositoryDetails
        repository={{ ...repository, sourceBaseUrl: "https://gitlab.example" }}
        workspaceId="w"
        mutationsEnabled
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
    view.rerender(
      <GitLabRepositoryDetails
        repository={repository}
        workspaceId="w"
        mutationsEnabled={false}
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
  });
  it("lets only the person who connected the project continue setup", () => {
    render(
      <GitLabRepositoryDetails
        repository={{ ...repository, gitLabConnectedByViewer: false }}
        workspaceId="w"
        mutationsEnabled
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText(/Only the person who connected/)).toBeTruthy();
  });
  it("shows known publication independently from an unverified current configuration", () => {
    render(
      <GitLabRepositoryDetails
        repository={{
          ...repository,
          gitLabReviewPresentation: {
            status: "ready",
            reason: "current_configuration_unverified",
            action: "open_merge_request",
            label: "Ready for a review",
            detail: "The current configuration has not been verified.",
            latestSuccess: {
              url: "https://gitlab.com/team/project/-/merge_requests/7",
              confirmedAt: new Date("2026-12-26T10:00:00Z"),
              currentConfiguration: false,
              currentGeneration: true,
            },
          },
        }}
        workspaceId="w"
        mutationsEnabled
      />,
    );
    expect(screen.getByRole("status").textContent).toContain(
      "The current configuration has not been verified",
    );
    expect(
      screen
        .getByRole("link", { name: "Last known successful review" })
        .getAttribute("href"),
    ).toBe("https://gitlab.com/team/project/-/merge_requests/7");
  });
  it("keeps runner troubleshooting visible after a verified review", () => {
    render(
      <GitLabRepositoryDetails
        repository={{
          ...repository,
          gitLabReviewPresentation: presentGitLabReview({
            setupStatus: "active",
            configurationReady: true,
            latestSuccess: {
              url: "https://gitlab.com/team/project/-/merge_requests/7",
              confirmedAt: new Date(0),
              currentConfiguration: true,
              currentGeneration: true,
            },
          }),
        }}
        workspaceId="w"
        mutationsEnabled
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("Review verified");
    expect(screen.getByText(/If the review job stays pending/)).toBeTruthy();
  });
  it("shows a historical success and the newer review separately", () => {
    render(
      <GitLabRepositoryDetails
        repository={{
          ...repository,
          gitLabReviewPresentation: presentGitLabReview({
            setupStatus: "active",
            configurationReady: true,
            latestSuccess: {
              url: "https://gitlab.com/team/project/-/merge_requests/7",
              confirmedAt: new Date(0),
              currentConfiguration: true,
              currentGeneration: false,
            },
            latestRun: {
              execution: "running",
              completion: null,
              updatedAt: new Date(1),
            },
          }),
        }}
        workspaceId="w"
        mutationsEnabled
      />,
    );
    expect(
      screen.getByRole("link", { name: "Last known successful review" }),
    ).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(
      "The latest review has not been verified",
    );
    expect(screen.getByText(/Latest review: running/)).toBeTruthy();
  });
  it("identifies a pending setup merge request", () => {
    expect(
      gitLabRepositoryStatus({ ...repository, setupStatus: "setup_pr_open" }),
    ).toBe("Setup merge request pending");
  });
});
