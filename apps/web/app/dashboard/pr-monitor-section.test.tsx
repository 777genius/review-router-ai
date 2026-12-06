// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PrMonitorSection } from "./pr-monitor-section";

const fixture = vi.hoisted(() => ({
  load: vi.fn(),
  status: 503,
  refresh: vi.fn(),
}));
vi.mock("../../src/server/pr-monitor-host", () => ({ prMonitorHost: {} }));
vi.mock("../../src/server/pr-monitor/composition/root", () => ({
  loadPrMonitorBootstrap: fixture.load,
  prMonitorErrorStatus: () => fixture.status,
}));
vi.mock("next/navigation", () => ({
  unstable_rethrow: () => undefined,
  useRouter: () => ({ refresh: fixture.refresh }),
}));

beforeEach(() => {
  fixture.load.mockRejectedValue(new Error("TEST private provider diagnostic"));
  fixture.refresh.mockClear();
  fixture.status = 503;
});
afterEach(() => cleanup());

it.each([400, 403])(
  "recovers a rejected repository bookmark without losing the workspace (%s)",
  async (status) => {
    fixture.status = status;
    render(
      await PrMonitorSection({
        workspaceId: "TEST-workspace-id",
        params: {
          section: "pull-requests",
          workspace: "TEST-team-slug",
          repositoryId: "TEST-unavailable-repository",
          prNumber: "42",
        },
      }),
    );
    const link = screen.getByRole("link", {
      name: "Choose another repository",
    });
    const destination = new URL(
      link.getAttribute("href")!,
      "https://fixture.test",
    );
    expect(destination.pathname).toBe("/dashboard");
    expect(destination.searchParams.get("workspace")).toBe("TEST-team-slug");
    expect(destination.searchParams.get("section")).toBe("pull-requests");
    expect(destination.searchParams.has("repositoryId")).toBe(false);
    expect(destination.searchParams.has("prNumber")).toBe(false);
    expect(
      screen.queryByRole("button", { name: "Reload pull requests" }),
    ).toBeNull();
    expect(document.body.textContent).not.toContain(
      "TEST private provider diagnostic",
    );
  },
);

it("keeps reload for a transient bootstrap failure", async () => {
  render(await PrMonitorSection({ workspaceId: "TEST-workspace", params: {} }));
  fireEvent.click(screen.getByRole("button", { name: "Reload pull requests" }));
  expect(fixture.refresh).toHaveBeenCalledOnce();
  expect(
    screen.queryByRole("link", { name: "Choose another repository" }),
  ).toBeNull();
});

it("keeps signed-out content free of a private repository recovery route", async () => {
  fixture.status = 401;
  render(await PrMonitorSection({ workspaceId: "TEST-workspace", params: {} }));
  expect(screen.getByText("Sign in to view your pull requests.")).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it.each([
  {
    label: "uses the first repository and pull request",
    repositoryId: ["TEST-first-repository", "TEST-second-repository"],
    prNumber: ["42", "99"],
    expectedRepository: "TEST-first-repository",
    expectedNumber: 42,
  },
  {
    label: "keeps an invalid first pull request unselected",
    repositoryId: ["TEST-first-repository", "TEST-second-repository"],
    prNumber: ["invalid", "42"],
    expectedRepository: "TEST-first-repository",
    expectedNumber: null,
  },
  {
    label: "accepts the largest snapshot endpoint number",
    repositoryId: ["TEST-first-repository"],
    prNumber: ["999999999"],
    expectedRepository: "TEST-first-repository",
    expectedNumber: 999999999,
  },
  {
    label: "rejects a number outside the snapshot endpoint bound",
    repositoryId: ["TEST-first-repository"],
    prNumber: ["1000000000"],
    expectedRepository: "TEST-first-repository",
    expectedNumber: null,
  },
  {
    label: "treats empty repeated parameters as absent",
    repositoryId: [],
    prNumber: [],
    expectedRepository: undefined,
    expectedNumber: null,
  },
])("$label", async (testCase) => {
  fixture.load.mockResolvedValue({
    actorId: "TEST-actor",
    workspaceId: "TEST-workspace",
    repositories: [],
    initialRepositoryId: null,
    initialPage: null,
  });
  const view = await PrMonitorSection({
    workspaceId: "TEST-workspace",
    params: {
      repositoryId: testCase.repositoryId,
      prNumber: testCase.prNumber,
    },
  });
  expect(fixture.load).toHaveBeenLastCalledWith(
    expect.any(Object),
    "TEST-workspace",
    testCase.expectedRepository,
  );
  expect(view).toMatchObject({
    props: { initialNumber: testCase.expectedNumber },
  });
});
