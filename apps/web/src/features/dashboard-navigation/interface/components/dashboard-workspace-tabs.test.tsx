// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardWorkspaceTabs } from "./dashboard-workspace-tabs";
import { WorkspaceSwitcher } from "./dashboard-workspace-navigation";

vi.mock(
  "../../../source-connections/interface/components/connect-source-dialog",
  () => ({
    ConnectSourceDialog: () => null,
  }),
);

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

describe("DashboardWorkspaceTabs", () => {
  it("renders a GitHub redirect request as an ephemeral pending workspace tab", async () => {
    Object.defineProperty(document, "referrer", {
      value:
        "https://github.com/apps/review-router-ai/installations/select_target",
      configurable: true,
    });

    render(
      <DashboardWorkspaceTabs
        selectedWorkspaceId="workspace-personal"
        items={[
          {
            id: "workspace-personal",
            label: "777genius",
            repositoryCount: 268,
            href: "/dashboard?workspace=777genius",
          },
        ]}
        pendingInstallRequest={{
          id: "github-app-organization-request-pending",
          label: "Padelapp-Club",
          statusLabel: "Request pending",
          href: "/dashboard?section=repositories",
        }}
      />,
    );

    expect(
      screen.getByRole("tab", { name: /777genius268 repos/ }),
    ).toBeTruthy();
    await waitFor(() => {
      expect(
        screen.getByRole("tab", { name: /Padelapp-Club.*Request pending/ }),
      ).toBeTruthy();
    });
    expect(screen.queryByText("0 repos")).toBeNull();
  });
});

describe("DashboardWorkspaceTabs repository count", () => {
  it("uses the singular for one repository", () => {
    render(
      <DashboardWorkspaceTabs
        selectedWorkspaceId="one"
        items={[
          {
            id: "one",
            label: "get-tok",
            repositoryCount: 1,
            href: "/dashboard",
          },
        ]}
      />,
    );

    expect(screen.getByRole("tab", { name: /get-tok1 repo$/ })).toBeTruthy();
  });
});

describe("Compact workspace dropdown", () => {
  it("lists the workspaces and Add workspace, and opens the chosen one", async () => {
    render(
      <DashboardWorkspaceTabs
        selectedWorkspaceId="one"
        items={[
          { id: "one", label: "first", repositoryCount: 3, href: "/a" },
          { id: "two", label: "second", repositoryCount: 1, href: "/b" },
        ]}
        addWorkspace={{ appInstallUrl: null, workspaceId: "one" }}
      />,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "Workspace" }));
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining("first3 repos"),
      expect.stringContaining("second1 repo"),
      "Add workspace",
    ]);
    const second = options[1]!;
    fireEvent.mouseMove(second);
    fireEvent.pointerDown(second, { pointerType: "mouse" });
    fireEvent.click(second);
    expect(router.push).toHaveBeenCalledWith("/b", { scroll: false });
  });
});

it("shows the GitLab logo for a namespace before its first installation", () => {
  render(
    <WorkspaceSwitcher
      part="tabs"
      selectedWorkspaceId="namespace"
      selectedSection="setup"
      appInstallUrl={null}
      pendingOrganizationInstallRequest={null}
      workspaces={[
        {
          workspace: {
            id: "personal",
            name: "@rrtester",
            slug: "personal",
            installations: [],
            gitLabInstallations: [],
            auditEvents: [],
          },
          repositoryCount: 0,
          hasWorkspaceWideAccess: true,
        },
        {
          workspace: {
            id: "namespace",
            name: "r09",
            slug: "gl-12f66bcac480140912dc65c5bfe0a8cc-7",
            installations: [],
            gitLabInstallations: [],
            auditEvents: [],
          },
          repositoryCount: 0,
          hasWorkspaceWideAccess: true,
        },
      ]}
      fallbackUser={{ githubLogin: null, githubAvatarUrl: null }}
    />,
  );

  const tab = screen.getByRole("tab", { name: /r09.*0 repos/ });
  expect(tab.querySelector("img")?.getAttribute("src")).toBe(
    "/service-icons/gitlab.svg",
  );
});

it("shows a GitLab namespace avatar and falls back to its logo if loading fails", () => {
  render(
    <WorkspaceSwitcher
      part="tabs"
      selectedWorkspaceId="namespace"
      selectedSection="setup"
      appInstallUrl={null}
      pendingOrganizationInstallRequest={null}
      fallbackUser={{ githubLogin: null, githubAvatarUrl: null }}
      workspaces={[
        {
          workspace: {
            id: "one",
            name: "One",
            slug: "one",
            installations: [],
            gitLabInstallations: [],
            auditEvents: [],
          },
          repositoryCount: 0,
          hasWorkspaceWideAccess: true,
        },
        {
          workspace: {
            id: "namespace",
            name: "Team",
            slug: "gl-9",
            gitLabNamespaceAvatarUrl: "https://gitlab.com/team.png",
            installations: [],
            gitLabInstallations: [],
            auditEvents: [],
          },
          repositoryCount: 0,
          hasWorkspaceWideAccess: true,
        },
      ]}
    />,
  );
  const tab = screen.getByRole("tab", { name: /Team.*0 repos/ });
  const avatar = tab.querySelector("img")!;
  expect(avatar.getAttribute("src")).toBe("https://gitlab.com/team.png");
  fireEvent.error(avatar);
  expect(tab.querySelector("img")?.getAttribute("src")).toBe(
    "/service-icons/gitlab.svg",
  );
});

describe("WorkspaceSwitcher pending organization links", () => {
  it.each([
    [
      "context-tools",
      "/dashboard/context-tools?workspaceId=workspace+%2F%2B%26%3F",
    ],
    ["repositories", "/dashboard?section=repositories"],
    ["setup", "/dashboard/setup"],
  ] as const)(
    "keeps the pending %s tab on the authorized workspace route",
    async (selectedSection, expectedHref) => {
      Object.defineProperty(document, "referrer", {
        value:
          "https://github.com/apps/review-router-ai/installations/select_target",
        configurable: true,
      });
      const selectedWorkspaceId = "workspace /+&?";
      render(
        <WorkspaceSwitcher
          part="tabs"
          selectedWorkspaceId={selectedWorkspaceId}
          selectedSection={selectedSection}
          appInstallUrl={null}
          workspaces={[
            {
              workspace: {
                id: selectedWorkspaceId,
                name: "acme",
                slug: "acme",
                installations: [],
                gitLabInstallations: [],
                auditEvents: [],
              },
              repositoryCount: 1,
              hasWorkspaceWideAccess: true,
            },
          ]}
          pendingOrganizationInstallRequest={{
            id: "github-app-organization-request-pending",
            accountLogin: "Padelapp-Club",
          }}
          fallbackUser={{ githubLogin: null, githubAvatarUrl: null }}
        />,
      );
      const pending = await screen.findByRole("tab", { name: /Padelapp-Club/ });
      expect(pending.getAttribute("href")).toBe(expectedHref);
    },
  );
});
