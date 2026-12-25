// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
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
  it("identifies a pending setup merge request", () => {
    expect(
      gitLabRepositoryStatus({ ...repository, setupStatus: "setup_pr_open" }),
    ).toBe("Setup merge request pending");
  });
});
