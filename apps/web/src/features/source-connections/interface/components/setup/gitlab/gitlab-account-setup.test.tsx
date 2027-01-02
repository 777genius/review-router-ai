// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitLabAccountSetup } from "./gitlab-account-setup";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const props = { projectId: "42", manualSetupAvailable: false };
const target = {
  workspaceName: "team",
  workspaceSlug: "gl-9",
  exists: true,
  canConnect: true,
  canManage: true,
  connectedByOther: false,
  connectedElsewhere: null,
};
function setupFetch(post: Response) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "GET")
      return Response.json({
        projectId: "42",
        fullName: "team/project",
        target,
      });
    if (
      typeof init?.body === "string" &&
      JSON.parse(init.body).operation === "check_status"
    )
      return Response.json({
        result: { mode: "review_status", status: "pending" },
      });
    return post;
  });
}
async function projectReady() {
  await screen.findByText("team/project");
}
describe("selected GitLab project setup", () => {
  it.each([
    [
      { ...target, workspaceName: "Alice", canConnect: false, exists: false },
      /An owner of this GitLab namespace needs to connect ReviewRouter first/,
    ],
    [{ ...target, connectedByOther: true }, /Another person connected/],
  ])("blocks a connection that cannot succeed", async (blocked, message) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          projectId: "42",
          fullName: "team/project",
          target: blocked,
        }),
      ),
    );
    render(<GitLabAccountSetup {...props} />);
    expect(await screen.findByText(message)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Set up reviews" }),
    ).toHaveProperty("disabled", true);
  });
  it("explains namespace ownership when setup is refused after selection", async () => {
    vi.stubGlobal(
      "fetch",
      setupFetch(
        Response.json(
          { error: { code: "gitlab_namespace_owner_required" } },
          { status: 403 },
        ),
      ),
    );
    render(<GitLabAccountSetup {...props} />);
    await projectReady();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    expect(
      await screen.findByText(
        /An owner of this GitLab namespace needs to connect ReviewRouter first/,
      ),
    ).toBeTruthy();
  });
  it("sends only the selected project", async () => {
    const fetch = setupFetch(
      Response.json({
        installationId: "install",
        result: { mode: "ci_config_path" },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    render(<GitLabAccountSetup {...props} />);
    await projectReady();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    expect((await screen.findByRole("status")).textContent).toContain(
      "The GitLab CI job also needs access to AI model credentials",
    );
    expect(fetch).toHaveBeenCalledWith("/api/connections/gitlab/install", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: "42" }),
    });
  });
  it("offers a valid GitLab setup merge request without claiming installation is complete", async () => {
    vi.stubGlobal(
      "fetch",
      setupFetch(
        Response.json({
          installationId: null,
          result: {
            mode: "setup_merge_request",
            mergeRequestUrl:
              "https://gitlab.com/team/project/-/merge_requests/7",
          },
        }),
      ),
    );
    render(<GitLabAccountSetup {...props} />);
    await projectReady();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    expect(
      (
        await screen.findByRole("link", { name: "Open setup merge request" })
      ).getAttribute("href"),
    ).toBe("https://gitlab.com/team/project/-/merge_requests/7");
    expect(screen.getByRole("status").textContent).toContain(
      "merge the setup merge request",
    );
    expect(
      screen.getByRole("button", { name: "Check merge and finish setup" }),
    ).toBeTruthy();
  });
  it("explains that protected setup is connected and activation is automatic", async () => {
    vi.stubGlobal(
      "fetch",
      setupFetch(
        Response.json({
          installationId: "install",
          result: { mode: "protected_setup_ready" },
        }),
      ),
    );
    render(<GitLabAccountSetup {...props} />);
    await projectReady();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    expect(
      await screen.findByText(/review admission still needs confirmation/),
    ).toBeTruthy();
  });
  it.each([
    ["active", "Model status unavailable"],
    ["paused", "Reviews paused"],
    ["needs_attention", "Setup needs attention"],
  ])("shows the scoped review status %s", async (status, message) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "GET")
          return Response.json({
            projectId: "42",
            fullName: "team/project",
            target,
          });
        if (
          typeof init?.body === "string" &&
          JSON.parse(init.body).operation === "check_status"
        )
          return Response.json({ result: { mode: "review_status", status } });
        return Response.json({
          installationId: "install",
          result: { mode: "protected_setup_ready" },
        });
      }),
    );
    render(<GitLabAccountSetup {...props} />);
    await projectReady();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    expect(await screen.findByText(message, { exact: false })).toBeTruthy();
  });
  it("loads an existing project's readiness without repeating installation", async () => {
    const reviewStatus = {
      mode: "review_status",
      status: "active",
      presentation: {
        label: "Ready for a review",
        detail: "Open a merge request with the selected model.",
        reason: "awaiting_first_review",
      },
    };
    const fetch = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "GET"
        ? Response.json({
            projectId: "42",
            fullName: "team/project",
            target,
            reviewStatus,
          })
        : Response.json({ result: reviewStatus }),
    );
    vi.stubGlobal("fetch", fetch);
    render(<GitLabAccountSetup {...props} />);
    expect(
      await screen.findByText(/Open a merge request with the selected model/),
    ).toBeTruthy();
    const writes = fetch.mock.calls.filter(
      ([, init]) => init?.method === "POST",
    );
    expect(writes).toHaveLength(0);
    expect(
      screen.queryByRole("link", { name: "Set up an AI provider" }),
    ).toBeNull();
  });
  it("lets a project member reach settings while the editor checks permissions", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          projectId: "42",
          fullName: "team/project",
          target: { ...target, canManage: false },
          reviewStatus: {
            mode: "review_status",
            status: "active",
            repositoryId: "repo-42",
            presentation: {
              label: "Review configuration required",
              detail: "Select an available model.",
              reason: "configuration_required",
            },
          },
        }),
      ),
    );
    render(<GitLabAccountSetup {...props} />);
    expect(await screen.findByText(/check access and choose/)).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Review project settings" })
        .getAttribute("href"),
    ).toContain("repository_id=repo-42");
  });
  it.each([
    ["https://gitlab.com/team/project/-/merge_requests/9", true],
    ["https://other.example/team/project/-/merge_requests/9", false],
    ["https://gitlab.com/team/other/-/merge_requests/9", false],
  ] as const)(
    "only links confirmed results for this GitLab project (%s)",
    async (url, allowed) => {
      const reviewStatus = {
        mode: "review_status",
        status: "active",
        presentation: {
          label: "Review verified",
          detail: "Published.",
          reason: "publication_confirmed",
          latestSuccess: { url },
        },
      };
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init?: RequestInit) =>
          Response.json(
            init?.method === "GET"
              ? {
                  projectId: "42",
                  fullName: "team/project",
                  target,
                  reviewStatus,
                }
              : { result: reviewStatus },
          ),
        ),
      );
      render(<GitLabAccountSetup {...props} />);
      await screen.findByText(/Review verified/);
      expect(
        screen
          .queryByRole("link", { name: "Open last successful review" })
          ?.getAttribute("href"),
      ).toBe(allowed ? url : undefined);
    },
  );
  it.each([
    [
      "awaiting_first_review",
      "Open a merge request to verify the selected model.",
      false,
    ],
    [
      "provider_incompatible",
      "Choose a compatible model for this project.",
      true,
    ],
    [
      "configuration_resave_required",
      "Check the saved model in project settings.",
      true,
    ],
    ["configuration_required", "Select a model for this project.", true],
  ] as const)(
    "uses the server’s next step for %s without offering a second provider",
    async (reason, detail, repair) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init?: RequestInit) => {
          if (init?.method === "GET")
            return Response.json({
              projectId: "42",
              fullName: "team/project",
              target,
            });
          if (
            typeof init?.body === "string" &&
            JSON.parse(init.body).operation === "check_status"
          )
            return Response.json({
              result: {
                mode: "review_status",
                status: "active",
                repositoryId: "repo-for-gitlab-instance",
                presentation: {
                  label: "Ready for a review",
                  detail,
                  reason,
                },
              },
            });
          return Response.json({
            installationId: "install",
            result: { mode: "protected_setup_ready" },
          });
        }),
      );
      render(<GitLabAccountSetup {...props} />);
      await projectReady();
      fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
      expect(await screen.findByText(new RegExp(detail))).toBeTruthy();
      const settings = screen.queryByRole("link", {
        name: "Review project settings",
      });
      if (repair) {
        expect(settings?.getAttribute("href")).toBe(
          `/dashboard?workspace=${target.workspaceSlug}&section=repositories&repository=team%2Fproject&repository_id=repo-for-gitlab-instance`,
        );
      } else {
        expect(settings).toBeNull();
      }
      expect(
        screen.queryByRole("link", { name: "Set up an AI provider" }),
      ).toBeNull();
      expect(
        screen.queryByText("Reviews need an AI provider in this workspace."),
      ).toBeNull();
    },
  );
  it("offers a scoped setup recheck when review readiness needs attention", async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "GET")
        return Response.json({
          projectId: "42",
          fullName: "team/project",
          target,
        });
      if (
        typeof init?.body === "string" &&
        JSON.parse(init.body).operation === "check_status"
      )
        return Response.json({
          result: { mode: "review_status", status: "needs_attention" },
        });
      return Response.json({
        installationId: "install",
        result: { mode: "protected_setup_ready" },
      });
    });
    vi.stubGlobal("fetch", fetch);
    render(<GitLabAccountSetup {...props} />);
    await projectReady();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Recheck review setup" }),
    );
    expect(
      fetch.mock.calls.filter(
        ([, init]) =>
          typeof init?.body === "string" &&
          init.body === JSON.stringify({ projectId: "42" }),
      ),
    ).toHaveLength(2);
  });
  it("finishes setup after the merge", async () => {
    let postCount = 0;
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "GET")
        return Response.json({
          projectId: "42",
          fullName: "team/project",
          target,
        });
      postCount += 1;
      return Response.json({
        installationId: "install",
        result:
          postCount === 1
            ? {
                mode: "setup_merge_request",
                mergeRequestUrl:
                  "https://gitlab.com/team/project/-/merge_requests/7",
              }
            : { mode: "already_configured" },
      });
    });
    vi.stubGlobal("fetch", fetch);
    render(<GitLabAccountSetup {...props} />);
    await projectReady();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Check merge and finish setup",
      }),
    );
    expect((await screen.findByRole("status")).textContent).toContain(
      "Project CI configuration is ready",
    );
    expect(postCount).toBe(2);
  });
  it.each([
    {
      installationId: "install",
      result: {
        mode: "setup_merge_request",
        mergeRequestUrl: "https://evil.example/-/merge_requests/7",
      },
    },
    {
      installationId: "install",
      result: {
        mode: "setup_merge_request",
        mergeRequestUrl: "https://gitlab.com/other/project/-/merge_requests/7",
      },
    },
    {
      installationId: "install",
      result: {
        mode: "setup_merge_request",
        mergeRequestUrl:
          "https://gitlab.com/team/project/-/merge_requests/7?token=unsafe",
      },
    },
    { installationId: "install", result: { mode: "setup_merge_request" } },
    { installationId: "install", result: { mode: "unexpected" } },
    { installationId: null, result: { mode: "ci_config_path" } },
  ])(
    "does not claim success for incomplete or untrusted results",
    async (payload) => {
      vi.stubGlobal("fetch", setupFetch(Response.json(payload)));
      render(<GitLabAccountSetup {...props} />);
      await projectReady();
      fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
      expect((await screen.findByRole("alert")).textContent).toContain(
        "Check its status before retrying",
      );
      expect(screen.queryByRole("status")).toBeNull();
      expect(
        screen.queryByRole("link", { name: "Open setup merge request" }),
      ).toBeNull();
    },
  );
  it("does not show the previous project's result after selection changes", async () => {
    let resolvePost!: (response: Response) => void;
    const post = new Promise<Response>((resolve) => {
      resolvePost = resolve;
    });
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return post;
      const projectId = new URL(
        url,
        "https://reviewrouter.example",
      ).searchParams.get("projectId");
      return Response.json({
        projectId,
        fullName: projectId === "42" ? "team/project" : "team/second",
        target,
      });
    });
    vi.stubGlobal("fetch", fetch);
    const view = render(<GitLabAccountSetup {...props} />);
    await projectReady();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    view.rerender(<GitLabAccountSetup {...props} projectId="43" />);
    expect(await screen.findByText("team/second")).toBeTruthy();
    await act(async () => {
      resolvePost(
        Response.json({
          installationId: "install",
          result: { mode: "ci_config_path" },
        }),
      );
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(/Project CI configuration is ready/)).toBeNull();
  });
  it("blocks setup when the selected project cannot be confirmed", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json({ projectId: "43", fullName: "team/other" }),
      );
    vi.stubGlobal("fetch", fetch);
    render(<GitLabAccountSetup {...props} />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not confirm this GitLab project",
    );
    expect(
      screen.getByRole("button", { name: "Set up reviews" }),
    ).toHaveProperty("disabled", true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("lets the user recheck lost access and pause managed reviews", async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? Response.json(
            { error: { code: "gitlab_project_permission_required" } },
            { status: 403 },
          )
        : Response.json(
            { error: { code: "permission-required" } },
            { status: 403 },
          ),
    );
    vi.stubGlobal("fetch", fetch);
    render(<GitLabAccountSetup {...props} />);
    expect(await screen.findByText(/Maintainer or Owner/)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Recheck access and pause unavailable reviews",
      }),
    );
    expect(await screen.findByText(/paused managed reviews/)).toBeTruthy();
    expect(fetch).toHaveBeenLastCalledWith(
      "/api/connections/gitlab/install",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          projectId: "42",
          operation: "check_access",
        }),
      }),
    );
  });
  it("offers to pause reviews when the selected project was archived", async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? Response.json(
            { error: { code: "gitlab_project_archived" } },
            { status: 409 },
          )
        : Response.json({ error: { code: "archived" } }, { status: 409 }),
    );
    vi.stubGlobal("fetch", fetch);
    render(<GitLabAccountSetup {...props} />);
    expect(await screen.findByText(/project is archived/)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Recheck access and pause unavailable reviews",
      }),
    );
    expect(await screen.findByText(/paused managed reviews/)).toBeTruthy();
    expect(fetch).toHaveBeenLastCalledWith(
      "/api/connections/gitlab/install",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          projectId: "42",
          operation: "check_access",
        }),
      }),
    );
  });
  it("returns to setup when a recheck finds that access was restored", async () => {
    let reads = 0;
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST")
        return Response.json({ result: { mode: "access_available" } });
      return ++reads === 1
        ? Response.json(
            { error: { code: "permission-required" } },
            { status: 403 },
          )
        : Response.json({ projectId: "42", fullName: "team/project", target });
    });
    vi.stubGlobal("fetch", fetch);
    render(<GitLabAccountSetup {...props} />);
    await screen.findByText(/Maintainer or Owner/);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Recheck access and pause unavailable reviews",
      }),
    );
    expect(await screen.findByText("team/project")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Set up reviews" }),
    ).toHaveProperty("disabled", false);
    expect(
      fetch.mock.calls.filter(([, init]) => init?.method === "POST"),
    ).toHaveLength(1);
  });
  it.each([
    ["permission-required", "Maintainer or Owner", false],
    ["reconnect-required", "Reconnect your GitLab account", true],
    ["consent-required", "Authorize GitLab setup", true],
  ])("explains a project check failure: %s", async (code, message, hasLink) => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(Response.json({ error: { code } }, { status: 409 })),
    );
    render(<GitLabAccountSetup {...props} />);
    expect((await screen.findByRole("alert")).textContent).toContain(message);
    expect(
      Boolean(
        screen.queryByRole("link", { name: "Open repository connections" }),
      ),
    ).toBe(hasLink);
    expect(
      screen.getByRole("button", { name: "Set up reviews" }),
    ).toHaveProperty("disabled", true);
  });
  it("reports skipped setup without displaying untrusted provider details", async () => {
    vi.stubGlobal(
      "fetch",
      setupFetch(
        Response.json({
          installationId: null,
          result: { mode: "skipped", reason: "PRIVATE_PROVIDER_DETAIL" },
        }),
      ),
    );
    render(<GitLabAccountSetup {...props} />);
    await projectReady();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    expect((await screen.findByRole("status")).textContent).toContain(
      "Setup was not applied",
    );
    expect(screen.queryByText(/PRIVATE_PROVIDER_DETAIL/)).toBeNull();
  });
});
