// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitLabAccountControls } from "./gitlab-account-controls";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const repository = {
  provider: "gitlab",
  sourceBaseUrl: "https://gitlab.com",
  externalRepositoryId: "42",
  fullName: "team/private",
  owner: "team",
  name: "private",
  defaultBranch: "main",
  visibility: "private",
} as const;

describe("GitLab account discovery controls", () => {
  it("offers explicit OAuth consent without password, token or install fields", () => {
    const { container } = render(
      <GitLabAccountControls
        connection={{ revision: null, state: "missing", login: null }}
        enabled
      />,
    );
    const button = screen.getByRole("button", {
      name: "Connect GitLab account",
    });
    const form = button.closest("form");
    expect(form?.getAttribute("action")).toBe("/api/connections/gitlab/begin");
    expect(form?.getAttribute("method")).toBe("post");
    expect(form?.querySelector("input[name=revision]")).toHaveProperty(
      "value",
      "absent",
    );
    expect(container.querySelector("input[type=password]")).toBeNull();
    expect(screen.queryByRole("button", { name: /install/i })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Browse repositories" }),
    ).toBeNull();
  });

  it("searches and pages using the admitted account and clears results after rejected access", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          repositories: [repository],
          page: 1,
          perPage: 50,
          nextPage: 2,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          repositories: [repository],
          page: 1,
          perPage: 50,
          nextPage: 2,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          repositories: [
            {
              ...repository,
              externalRepositoryId: "43",
              fullName: "team/empty",
              name: "empty",
              defaultBranch: null,
            },
          ],
          page: 2,
          perPage: 50,
          nextPage: null,
        }),
      )
      .mockResolvedValueOnce(
        Response.json(
          { error: { code: "reconnect-required" } },
          { status: 409 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <GitLabAccountControls
        connection={{ revision: 1, state: "connected", login: "test-user" }}
        enabled
      />,
    );
    expect(await screen.findByText("team/private")).toBeTruthy();
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/connections/gitlab/projects?page=1&perPage=50",
      expect.objectContaining({
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        signal: expect.any(AbortSignal),
      }),
    );
    fireEvent.change(screen.getByLabelText("Search GitLab repositories"), {
      target: { value: "team" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Browse repositories" }),
    );
    expect(await screen.findByText("team/private")).toBeTruthy();
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/connections/gitlab/projects?page=1&perPage=50&search=team",
      expect.objectContaining({
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        signal: expect.any(AbortSignal),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("team/empty")).toBeTruthy();
    expect(screen.getByText("Empty repository")).toBeTruthy();
    expect(screen.queryByText("team/private")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Reconnect your GitLab account and try again.",
    );
    expect(screen.queryByText("team/empty")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("refreshes the live catalogue and replaces repositories that are no longer returned", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          repositories: [repository],
          page: 1,
          perPage: 50,
          nextPage: null,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          repositories: [
            { ...repository, externalRepositoryId: "43", fullName: "team/new" },
          ],
          page: 1,
          perPage: 50,
          nextPage: null,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <GitLabAccountControls
        connection={{ revision: 1, state: "connected", login: "test-user" }}
        enabled
      />,
    );
    expect(await screen.findByText("team/private")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh repositories" }),
    );
    expect(await screen.findByText("team/new")).toBeTruthy();
    expect(screen.queryByText("team/private")).toBeNull();
  });

  it("allows retrying a failed catalogue request", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          repositories: [repository],
          page: 1,
          perPage: 50,
          nextPage: 2,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ error: { code: "unavailable" } }, { status: 503 }),
      )
      .mockResolvedValueOnce(
        Response.json({
          repositories: [repository],
          page: 2,
          perPage: 50,
          nextPage: null,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <GitLabAccountControls
        connection={{ revision: 1, state: "connected", login: "test-user" }}
        enabled
      />,
    );
    expect(await screen.findByText("team/private")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry loading repositories" }),
    );
    expect(await screen.findByText("team/private")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "/api/connections/gitlab/projects?page=2&perPage=50",
      expect.anything(),
    );
  });

  it("prevents new consent and catalogue access when mutations are disabled", () => {
    render(
      <GitLabAccountControls
        connection={{ revision: 0, state: "connected", login: "test-user" }}
        enabled={false}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Reconnect GitLab account" }),
    ).toHaveProperty("disabled", true);
    expect(
      screen.getByRole("button", { name: "Disconnect GitLab account" }),
    ).toHaveProperty("disabled", true);
    expect(
      screen.queryByRole("button", { name: "Browse repositories" }),
    ).toBeNull();
  });
});
