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
const props = {
  projectId: "42",
  initialWorkspaceId: "",
  workspaces: [
    { id: "w1", name: "One" },
    { id: "w2", name: "Two" },
  ],
};
function setupFetch(post: Response) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "GET")
      return Response.json({ projectId: "42", fullName: "team/project" });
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
async function chooseWorkspace() {
  await screen.findByText("team/project");
  fireEvent.change(screen.getByRole("combobox", { name: "Workspace" }), {
    target: { value: "w2" },
  });
}
describe("selected GitLab project setup", () => {
  it("explains how to proceed when no workspace is available", async () => {
    vi.stubGlobal("fetch", setupFetch(Response.json({})));
    render(<GitLabAccountSetup {...props} workspaces={[]} />);
    expect(screen.getByText(/No workspaces are available/)).toBeTruthy();
    expect(
      screen.getByText(/requests to your configured AI provider may pass/i),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Set up reviews" }),
    ).toHaveProperty("disabled", true);
    await screen.findByText("team/project");
  });
  it("explains which workspace role setup requires", async () => {
    vi.stubGlobal(
      "fetch",
      setupFetch(
        Response.json(
          { error: { code: "gitlab_workspace_admin_required" } },
          { status: 403 },
        ),
      ),
    );
    render(<GitLabAccountSetup {...props} />);
    await chooseWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    expect(
      await screen.findByText(
        "Choose a workspace where you are an owner or administrator.",
      ),
    ).toBeTruthy();
  });
  it("requires an explicit workspace and sends only the selected project and workspace", async () => {
    const fetch = setupFetch(
      Response.json({
        installationId: "install",
        result: { mode: "ci_config_path" },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    render(<GitLabAccountSetup {...props} />);
    expect(
      screen.getByRole("button", { name: "Set up reviews" }),
    ).toHaveProperty("disabled", true);
    await chooseWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    expect((await screen.findByRole("status")).textContent).toContain(
      "The GitLab CI job also needs access to AI model credentials",
    );
    expect(fetch).toHaveBeenCalledWith("/api/connections/gitlab/install", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: "42", workspaceId: "w2" }),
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
    await chooseWorkspace();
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
    await chooseWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    expect((await screen.findByRole("status")).textContent).toContain(
      "ReviewRouter enables automatic reviews",
    );
  });
  it.each([
    ["active", "GitLab review setup is active"],
    ["paused", "GitLab reviews are paused"],
    ["needs_attention", "GitLab review setup needs attention"],
  ])("shows the scoped review status %s", async (status, message) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "GET")
          return Response.json({ projectId: "42", fullName: "team/project" });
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
    await chooseWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    expect(await screen.findByText(message, { exact: false })).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Workspace" }), {
      target: { value: "w1" },
    });
    expect(screen.queryByText(message, { exact: false })).toBeNull();
  });
  it("offers a scoped setup recheck when review readiness needs attention", async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "GET")
        return Response.json({ projectId: "42", fullName: "team/project" });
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
    await chooseWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Recheck review setup" }),
    );
    expect(
      fetch.mock.calls.filter(
        ([, init]) =>
          typeof init?.body === "string" &&
          init.body === JSON.stringify({ projectId: "42", workspaceId: "w2" }),
      ),
    ).toHaveLength(2);
  });
  it("finishes setup after the merge and does not show its result in another workspace", async () => {
    let postCount = 0;
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "GET")
        return Response.json({ projectId: "42", fullName: "team/project" });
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
    await chooseWorkspace();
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
    fireEvent.change(screen.getByRole("combobox", { name: "Workspace" }), {
      target: { value: "w1" },
    });
    expect(screen.queryByRole("status")).toBeNull();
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
      await chooseWorkspace();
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
      });
    });
    vi.stubGlobal("fetch", fetch);
    const view = render(<GitLabAccountSetup {...props} />);
    await chooseWorkspace();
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
    fireEvent.change(screen.getByRole("combobox", { name: "Workspace" }), {
      target: { value: "w2" },
    });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not confirm this GitLab project",
    );
    expect(
      screen.getByRole("button", { name: "Set up reviews" }),
    ).toHaveProperty("disabled", true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("lets the workspace admin recheck lost access and pause managed reviews", async () => {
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
    const button = screen.getByRole("button", {
      name: "Recheck access and pause unavailable reviews",
    });
    expect(button).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByRole("combobox", { name: "Workspace" }), {
      target: { value: "w2" },
    });
    fireEvent.click(button);
    expect(await screen.findByText(/paused managed reviews/)).toBeTruthy();
    expect(fetch).toHaveBeenLastCalledWith(
      "/api/connections/gitlab/install",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          projectId: "42",
          workspaceId: "w2",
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
    fireEvent.change(screen.getByRole("combobox", { name: "Workspace" }), {
      target: { value: "w2" },
    });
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
          workspaceId: "w2",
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
        : Response.json({ projectId: "42", fullName: "team/project" });
    });
    vi.stubGlobal("fetch", fetch);
    render(<GitLabAccountSetup {...props} />);
    await screen.findByText(/Maintainer or Owner/);
    fireEvent.change(screen.getByRole("combobox", { name: "Workspace" }), {
      target: { value: "w2" },
    });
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
    await chooseWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "Set up reviews" }));
    expect((await screen.findByRole("status")).textContent).toContain(
      "Setup was not applied",
    );
    expect(screen.queryByText(/PRIVATE_PROVIDER_DETAIL/)).toBeNull();
  });
});
