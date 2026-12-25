// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitLabConnectWizard } from "./gitlab-connect-wizard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("GitLabConnectWizard", () => {
  it("discovers, installs, and requests Codex seed command without forwarding the token", async () => {
    const fetchMock = mockGitLabWizardFetch({
      installResult: {
        installationId: "gitlab_install_1",
        namespacePath: "acme/platform",
        requested: 1,
        succeeded: 1,
        failed: 0,
        setupMergeRequests: [],
        results: [],
      },
    });

    const wizard = (
      <GitLabConnectWizard
        instanceUrl="https://gitlab.example.com"
        workspaceId="workspace_1"
      />
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(wizard);
    const sourceInput = within(container).getByLabelText<HTMLInputElement>(
      "Group or project URL or path",
    );
    const tokenInput = within(container).getByLabelText<HTMLInputElement>(
      "GitLab access token",
    );
    expect(sourceInput.disabled).toBe(true);
    expect(tokenInput.disabled).toBe(true);

    document.body.append(container);
    render(wizard, { container, hydrate: true });
    expect(sourceInput.disabled).toBe(false);
    expect(tokenInput.disabled).toBe(false);

    fireEvent.change(screen.getByLabelText("Group or project URL or path"), {
      target: { value: "https://gitlab.com/acme/platform" },
    });
    fireEvent.change(screen.getByLabelText("GitLab access token"), {
      target: { value: "glpat-test-secret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Discover repositories" }),
    );

    expect(await screen.findByText("Select repositories")).toBeTruthy();
    expect(screen.getByText("acme/platform/api")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Project or group review token"), {
      target: { value: "project-review-token" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Install ReviewRouter" }),
    );

    expect(await screen.findByText("GitLab is connected")).toBeTruthy();
    expect(
      await screen.findByText(/Run this once from a trusted machine/i),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Connect another GitLab source" })
        .getAttribute("href"),
    ).toBe("/setup/gitlab/instance?workspaceId=workspace_1");

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/dashboard/gitlab/codex-command",
        expect.any(Object),
      );
    });

    const bodies = fetchMock.mock.calls.map((call) =>
      JSON.parse(String(call[1]?.body)),
    );
    expect(bodies[0]).toMatchObject({
      workspaceId: "workspace_1",
      sourceUrl: "https://gitlab.com/acme/platform",
      token: "glpat-test-secret",
    });
    expect(bodies[1]).toMatchObject({
      workspaceId: "workspace_1",
      selectedProjectIds: ["101"],
      token: "glpat-test-secret",
      reviewToken: "project-review-token",
    });
    expect(bodies[2]).toEqual({
      workspaceId: "workspace_1",
      installationId: "gitlab_install_1",
    });
    expect(JSON.stringify(bodies[2])).not.toContain("glpat-test-secret");
    expect(JSON.stringify(bodies[0])).not.toContain("project-review-token");
    expect(JSON.stringify(bodies[2])).not.toContain("project-review-token");
  });

  it("shows setup MR action needed when ci_config_path cannot be changed directly", async () => {
    mockGitLabWizardFetch({
      installResult: {
        installationId: "gitlab_install_2",
        namespacePath: "acme/platform",
        requested: 1,
        succeeded: 1,
        failed: 0,
        setupMergeRequests: [
          {
            projectId: "101",
            mergeRequestUrl:
              "https://gitlab.com/acme/platform/api/-/merge_requests/8",
          },
        ],
        results: [
          {
            projectId: "101",
            status: "fulfilled",
            result: { mode: "setup_merge_request" },
          },
        ],
      },
    });

    render(
      <GitLabConnectWizard
        instanceUrl="https://gitlab.example.com"
        workspaceId="workspace_1"
      />,
    );

    fireEvent.change(screen.getByLabelText("Group or project URL or path"), {
      target: { value: "https://gitlab.com/acme/platform" },
    });
    fireEvent.change(screen.getByLabelText("GitLab access token"), {
      target: { value: "glpat-test-secret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Discover repositories" }),
    );
    await screen.findByText("Select repositories");

    fireEvent.change(screen.getByLabelText("Project or group review token"), {
      target: { value: "project-review-token" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Install ReviewRouter" }),
    );

    expect(await screen.findByText("Action needed")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Open setup MR for project #101" })
        .getAttribute("href"),
    ).toBe("https://gitlab.com/acme/platform/api/-/merge_requests/8");
  });

  it("returns to token input when install rejects the token", async () => {
    mockGitLabWizardFetch({
      installError: { code: "gitlab_api_error_403", status: 403 },
    });

    render(
      <GitLabConnectWizard
        instanceUrl="https://gitlab.example.com"
        workspaceId="workspace_1"
      />,
    );

    fireEvent.change(screen.getByLabelText("Group or project URL or path"), {
      target: { value: "https://gitlab.com/acme/platform" },
    });
    fireEvent.change(screen.getByLabelText("GitLab access token"), {
      target: { value: "glpat-old-secret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Discover repositories" }),
    );
    await screen.findByText("Select repositories");

    fireEvent.change(screen.getByLabelText("Project or group review token"), {
      target: { value: "project-review-token" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Install ReviewRouter" }),
    );

    expect(
      await screen.findByText(
        "GitLab refused the token. Check token scopes and permissions.",
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText("GitLab access token")).toBeTruthy();
    expect(
      (
        screen.getByLabelText(
          "Group or project URL or path",
        ) as HTMLInputElement
      ).value,
    ).toBe("https://gitlab.com/acme/platform");
  });

  it("reads a bare path as a project of the entered instance", async () => {
    const fetchMock = mockGitLabWizardFetch({});
    render(
      <GitLabConnectWizard
        instanceUrl="https://gitlab.example.com"
        workspaceId="workspace_1"
      />,
    );
    fireEvent.change(screen.getByLabelText("Group or project URL or path"), {
      target: { value: "acme/platform" },
    });
    fireEvent.change(screen.getByLabelText("GitLab access token"), {
      target: { value: "glpat-test-secret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Discover repositories" }),
    );
    await screen.findByText("Select repositories");
    expect(
      JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)),
    ).toMatchObject({ sourceUrl: "https://gitlab.example.com/acme/platform" });
  });
});

function mockGitLabWizardFetch(input: {
  readonly installResult?: {
    readonly installationId: string;
    readonly namespacePath: string;
    readonly requested: number;
    readonly succeeded: number;
    readonly failed: number;
    readonly setupMergeRequests: readonly {
      readonly projectId: string;
      readonly mergeRequestUrl: string;
    }[];
    readonly results: readonly {
      readonly projectId: string;
      readonly status: "fulfilled" | "rejected";
      readonly result?: { readonly mode: string; readonly reason?: string };
    }[];
  };
  readonly installError?: {
    readonly code: string;
    readonly status: number;
  };
}) {
  const fetchMock = vi.fn(
    async (url: string | URL | Request, init?: RequestInit) => {
      void init;
      const pathname = String(url);
      if (pathname === "/api/dashboard/gitlab/discover") {
        return Response.json({
          source: {
            inputPath: "acme/platform",
            resolvedKind: "group",
            baseUrl: "https://gitlab.com",
            parentGroupPath: "acme",
          },
          projects: [
            {
              projectId: "101",
              fullName: "acme/platform/api",
              name: "api",
              defaultBranch: "main",
              webUrl: "https://gitlab.com/acme/platform/api",
              visibility: "private",
              archived: false,
            },
          ],
        });
      }
      if (pathname === "/api/dashboard/gitlab/install") {
        if (input.installError) {
          return Response.json(
            { error: { code: input.installError.code } },
            { status: input.installError.status },
          );
        }
        return Response.json(input.installResult);
      }
      if (pathname === "/api/dashboard/gitlab/codex-command") {
        return Response.json({
          command:
            'export GITLAB_TOKEN="paste_token_here"\ncurl -fsSL https://reviewrouter.org/install/codex-gitlab | bash -s -- --confirm-write',
          secretName: "CODEX_AUTH_JSON",
          sendsSecretToReviewRouter: false,
          targetLabel: "GitLab group acme/platform",
        });
      }
      return Response.json(
        { error: { code: "unexpected_url" } },
        { status: 500 },
      );
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
