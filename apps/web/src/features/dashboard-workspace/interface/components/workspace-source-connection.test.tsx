// @vitest-environment jsdom
import { cleanup, render as renderView, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSourceConnectionPanel } from "./workspace-source-connection";

// The refresh form invalidates the scan query, as under the root layout.
const render = (ui: ReactElement) =>
  renderView(ui, {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient()}>
        {children}
      </QueryClientProvider>
    ),
  });

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock(
  "../../../repository/adapters/actions/installation-sync-actions",
  () => ({
    requestInstallationSyncClientAction: vi.fn(async () => ({ params: {} })),
  }),
);

afterEach(() => {
  cleanup();
});

describe("WorkspaceSourceConnectionPanel", () => {
  it("groups GitHub repositories by installation identity", () => {
    render(
      <WorkspaceSourceConnectionPanel
        workspaceId="w"
        workspaceKey="team"
        hasWorkspaceWideAccess
        mutationsEnabled
        gitLabInstallations={[]}
        installations={[
          {
            id: "current",
            accountLogin: "team",
            accountType: "Organization",
            accountAvatarUrl: null,
            githubInstallationId: "123",
            status: "active",
            repositorySelection: "selected",
          },
        ]}
        repositories={[
          {
            selected: true,
            fullName: "team/stale",
            provider: "github",
            installationId: "old",
          },
          {
            selected: true,
            fullName: "team/current",
            provider: "github",
            installationId: "current",
          },
        ]}
      />,
    );
    expect(screen.queryByText("team/stale")).toBeNull();
    expect(screen.getByText("team/current")).toBeTruthy();
  });
  it("does not attribute GitLab projects to a GitHub organization with the same name", () => {
    render(
      <WorkspaceSourceConnectionPanel
        workspaceId="w"
        workspaceKey="team"
        hasWorkspaceWideAccess
        mutationsEnabled
        gitLabInstallations={[]}
        installations={[
          {
            accountLogin: "team",
            accountType: "Organization",
            accountAvatarUrl: null,
            githubInstallationId: "123",
            status: "active",
            repositorySelection: "selected",
          },
        ]}
        repositories={[
          { selected: true, fullName: "team/gitlab-only", provider: "gitlab" },
        ]}
      />,
    );
    expect(screen.queryByText("team/gitlab-only")).toBeNull();
  });
  it("offers the configured GitLab account connection", () => {
    render(
      <WorkspaceSourceConnectionPanel
        workspaceId="w"
        workspaceKey="team"
        installations={[]}
        gitLabInstallations={[]}
        repositories={[]}
        hasWorkspaceWideAccess
        mutationsEnabled
        gitLabAccountAvailable
      />,
    );
    expect(
      screen.getByRole("link", { name: "Connect GitLab" }).getAttribute("href"),
    ).toBe("/account/repositories");
    expect(screen.queryByText(/GitLab setup is in development/)).toBeNull();
  });
  it("links existing GitLab sources to account repository management", () => {
    render(
      <WorkspaceSourceConnectionPanel
        workspaceId="workspace-1"
        workspaceKey="team"
        hasWorkspaceWideAccess
        mutationsEnabled
        repositories={[]}
        installations={[]}
        gitLabInstallations={[
          {
            id: "g1",
            namespacePath: "team/project",
            sourceKind: "project",
            status: "active",
            selectedProjects: 1,
          },
        ]}
      />,
    );
    expect(
      screen
        .getByRole("link", { name: "Manage GitLab repositories" })
        .getAttribute("href"),
    ).toBe("/account/repositories");
    expect(
      screen.queryByText(/GitLab token and Codex auth are not stored/),
    ).toBeNull();
  });
  it("explains that GitHub is the repository source, not ChatGPT accounts", () => {
    render(
      <WorkspaceSourceConnectionPanel
        workspaceId="workspace-1"
        workspaceKey="Padelapp-Club"
        hasWorkspaceWideAccess
        mutationsEnabled
        repositories={[]}
        gitLabInstallations={[]}
        installations={[
          {
            accountLogin: "Padelapp-Club",
            accountType: "Organization",
            accountAvatarUrl: null,
            githubInstallationId: "123",
            status: "active",
            repositorySelection: "all",
          },
        ]}
      />,
    );

    expect(screen.getByText("Repository sources")).toBeTruthy();
    expect(screen.getByText("GitHub: Padelapp-Club")).toBeTruthy();
    expect(
      screen.getAllByText(/GitLab group or project/).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText(/Repositories come from the GitHub App/),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Accounts" }).getAttribute("href"),
    ).toBe(
      "/dashboard/setup?workspace=Padelapp-Club#dashboard-section-content",
    );
    expect(screen.getByText("Padelapp-Club")).toBeTruthy();
    expect(screen.getByText("Refresh repos")).toBeTruthy();
    expect(screen.queryByText("GitHub App connection")).toBeNull();
    expect(
      screen.queryByText("Installation sync and repository selection."),
    ).toBeNull();
  });

  it("collapses connected sources and hides stale duplicate installs", () => {
    render(
      <WorkspaceSourceConnectionPanel
        workspaceId="workspace-1"
        workspaceKey="777genius"
        hasWorkspaceWideAccess
        mutationsEnabled
        repositories={[]}
        gitLabInstallations={[]}
        installations={[
          {
            accountLogin: "777genius",
            accountType: "User",
            accountAvatarUrl: null,
            githubInstallationId: "100",
            status: "active",
            repositorySelection: "all",
          },
          {
            accountLogin: "777genius",
            accountType: "User",
            accountAvatarUrl: null,
            githubInstallationId: "200",
            status: "active",
            repositorySelection: "all",
          },
        ]}
      />,
    );

    const panel = screen.getByText("Repository sources").closest("details");
    expect(panel?.open).toBe(false);
    expect(screen.getByText("1 connected")).toBeTruthy();
    expect(screen.getAllByText("777genius")).toHaveLength(1);
    expect(screen.getAllByText("Refresh repos")).toHaveLength(1);
  });

  it("keeps GitLab and extra GitHub install help collapsed when a source is already connected", () => {
    render(
      <WorkspaceSourceConnectionPanel
        workspaceId="workspace-1"
        workspaceKey="Padelapp-Club"
        hasWorkspaceWideAccess
        mutationsEnabled
        repositories={[]}
        gitLabInstallations={[]}
        installations={[
          {
            accountLogin: "Padelapp-Club",
            accountType: "Organization",
            accountAvatarUrl: null,
            githubInstallationId: "123",
            status: "active",
            repositorySelection: "all",
          },
        ]}
      />,
    );

    const addSource = screen
      .getByText("Connect another GitHub or GitLab source")
      .closest("details");
    expect(addSource?.open).toBe(false);
    expect(
      screen.getByRole("button", {
        name: "Connect GitLab (In development, unavailable)",
      }),
    ).toHaveProperty("disabled", true);
    expect(screen.queryByRole("link", { name: /Connect GitLab/i })).toBeNull();
  });
});
