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
import type { GitLabConnectionView } from "../../../src/server/gitlab-connection-view";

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
      },
    });

    const wizard = (
      <GitLabConnectWizard
        workspaceId="workspace_1"
        connection={connectedView()}
      />
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(wizard);
    const sourceInput = within(container).getByLabelText<HTMLInputElement>(
      "Paste your GitLab group or project URL",
    );
    const discoverButton = within(container).getByRole<HTMLButtonElement>(
      "button",
      { name: "Find projects" },
    );
    expect(sourceInput.disabled).toBe(true);
    expect(discoverButton.disabled).toBe(true);
    expect(
      within(container).queryByLabelText("GitLab access token"),
    ).toBeNull();

    document.body.append(container);
    render(wizard, { container, hydrate: true });
    expect(sourceInput.disabled).toBe(false);
    expect(discoverButton.disabled).toBe(false);

    fireEvent.change(
      screen.getByLabelText("Paste your GitLab group or project URL"),
      {
        target: { value: "https://gitlab.com/acme/platform" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Find projects" }));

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
    ).toBe("/setup/gitlab?workspaceId=workspace_1");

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
    });
    expect(bodies[1]).toMatchObject({
      workspaceId: "workspace_1",
      selectedProjectIds: ["101"],
      reviewToken: "project-review-token",
    });
    expect(bodies[2]).toEqual({
      workspaceId: "workspace_1",
      installationId: "gitlab_install_1",
    });
    expect(JSON.stringify(bodies)).not.toContain("glpat-test-secret");
    expect(
      bodies.every((body: Record<string, unknown>) => !("token" in body)),
    ).toBe(true);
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
      },
    });

    render(
      <GitLabConnectWizard
        workspaceId="workspace_1"
        connection={connectedView()}
      />,
    );

    fireEvent.change(
      screen.getByLabelText("Paste your GitLab group or project URL"),
      { target: { value: "https://gitlab.com/acme/platform" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Find projects" }));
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

  it("returns to authorization without retaining credentials when install refuses access", async () => {
    mockGitLabWizardFetch({
      installError: { code: "gitlab_api_error_403", status: 403 },
    });

    render(
      <GitLabConnectWizard
        workspaceId="workspace_1"
        connection={connectedView()}
      />,
    );

    fireEvent.change(
      screen.getByLabelText("Paste your GitLab group or project URL"),
      { target: { value: "https://gitlab.com/acme/platform" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Find projects" }));
    await screen.findByText("Select repositories");

    fireEvent.change(screen.getByLabelText("Project or group review token"), {
      target: { value: "project-review-token" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Install ReviewRouter" }),
    );

    expect(
      await screen.findByText(
        "GitLab refused this access. Reconnect or ask the project owner for the required permission.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("GitLab access token")).toBeNull();
    expect(screen.queryByDisplayValue("project-review-token")).toBeNull();
    expect(
      (
        screen.getByLabelText(
          "Paste your GitLab group or project URL",
        ) as HTMLInputElement
      ).value,
    ).toBe("https://gitlab.com/acme/platform");
  });

  it("prefills the source URL for an existing GitLab installation", () => {
    render(
      <GitLabConnectWizard
        workspaceId="workspace_1"
        connection={{ ...connectedView(), resume: null }}
        initialSourceUrl="https://gitlab.example.com/acme/platform"
      />,
    );

    expect(
      (
        screen.getByLabelText(
          "Paste your GitLab group or project URL",
        ) as HTMLInputElement
      ).value,
    ).toBe("https://gitlab.example.com/acme/platform");
  });
  it("requires explicit setup consent for the selection before installation and does not store a review token in the form", async () => {
    const calls = mockGitLabWizardFetch({});
    render(
      <GitLabConnectWizard
        workspaceId="workspace_1"
        connection={{ ...connectedView(), setup: null }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Find projects" }));
    await screen.findByText("Select repositories");
    const approval = screen
      .getByRole("button", { name: "Authorize installation changes" })
      .closest("form");
    expect(approval).not.toBeNull();
    const form = new FormData(approval!);
    expect(form.get("purpose")).toBe("setup");
    expect(form.get("projects")).toBe('["101"]');
    expect(form.get("sourceUrl")).toBe("https://gitlab.com/acme/platform");
    expect(form.has("token")).toBe(false);
    expect(form.has("reviewToken")).toBe(false);
    fireEvent.change(screen.getByLabelText("Project or group review token"), {
      target: { value: "TEST_review_only" },
    });
    const install = screen.getByRole<HTMLButtonElement>("button", {
      name: "Install ReviewRouter",
    });
    expect(install.disabled).toBe(true);
    expect(
      calls.mock.calls.filter(
        ([url]) => url === "/api/dashboard/gitlab/install",
      ),
    ).toHaveLength(0);
  });

  it("keeps an unavailable configuration local without requesting or accepting a browser provider token", () => {
    const calls = mockGitLabWizardFetch({});
    render(
      <GitLabConnectWizard
        workspaceId="workspace_1"
        connection={{
          ...connectedView(),
          configured: false,
          inventory: null,
          setup: null,
          resume: null,
        }}
      />,
    );
    expect(screen.queryByLabelText("GitLab access token")).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Find projects" })
        .disabled,
    ).toBe(true);
    expect(screen.queryByRole("button", { name: "Connect GitLab" })).toBeNull();
    expect(calls).not.toHaveBeenCalled();
  });
});

function connectedView(): GitLabConnectionView {
  return {
    configured: true,
    providerInstance: "https://gitlab.com",
    unavailable: false,
    inventory: {
      state: "connected",
      revision: 0,
      login: "test-owner",
      nativeUserId: "123",
    },
    setup: {
      state: "connected",
      revision: 0,
      login: "test-owner",
      nativeUserId: "123",
    },
    confirmation: null,
    consent: "A".repeat(43),
    resume: {
      workspaceId: "workspace_1",
      sourceUrl: "https://gitlab.com/acme/platform",
      projectIds: ["101"],
    },
  };
}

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
