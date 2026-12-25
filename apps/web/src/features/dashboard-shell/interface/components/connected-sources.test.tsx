// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { DashboardWorkspaceSummary } from "../../../source-connections/public";
import { ConnectedSources } from "./connected-sources";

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
it("lists the current installation of each account and links GitLab management", () => {
  render(<ConnectedSources summary={summary} />);
  expect(screen.getAllByText("acme")).toHaveLength(1);
  expect(
    screen
      .getByRole("link", { name: "Manage acme/platform" })
      .getAttribute("href"),
  ).toBe("/account/repositories");
});
