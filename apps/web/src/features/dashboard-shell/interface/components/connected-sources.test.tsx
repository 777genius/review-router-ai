// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { DashboardWorkspaceSummary } from "../../../source-connections/public";
import { ConnectedSources } from "./connected-sources";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock(
  "../../../repository/adapters/actions/installation-sync-actions",
  () => ({
    requestInstallationSyncClientAction: vi.fn(async () => ({ params: {} })),
  }),
);
afterEach(cleanup);

const installation = (githubInstallationId: string) => ({
  accountLogin: "acme",
  accountType: "Organization",
  accountAvatarUrl: null,
  githubInstallationId,
  status: "active",
  repositorySelection: "all",
  organizationSecretPolicy: null,
});
const summary: DashboardWorkspaceSummary = {
  workspace: {
    id: "w",
    name: "Acme",
    slug: "acme",
    // A reinstall leaves the older row behind.
    installations: [installation("100"), installation("200")],
    gitLabInstallations: [
      {
        id: "g",
        sourceBaseUrl: "https://gitlab.com",
        namespacePath: "acme/platform",
        sourceKind: "group",
        status: "active",
        selectedProjects: 1,
        lastInstalledAt: null,
      },
    ],
    auditEvents: [],
  },
  repositoryCount: 1,
  hasWorkspaceWideAccess: true,
};
const view = (value: DashboardWorkspaceSummary) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConnectedSources summary={value} actorId="a" mutationsEnabled />
    </QueryClientProvider>,
  );

it("refreshes the current installation of each account and links GitLab management", () => {
  const { container } = view(summary);
  expect(
    screen.getAllByRole("button", { name: "Refresh repositories" }),
  ).toHaveLength(1);
  expect(
    container.querySelector<HTMLInputElement>(
      'input[name="githubInstallationId"]',
    )?.value,
  ).toBe("200");
  expect(
    screen
      .getByRole("link", { name: "Manage acme/platform" })
      .getAttribute("href"),
  ).toBe("/account/repositories");
});

it("offers a refresh only with workspace-wide access", () => {
  view({ ...summary, hasWorkspaceWideAccess: false });
  expect(screen.getByText("acme")).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Refresh repositories" }),
  ).toBeNull();
});
