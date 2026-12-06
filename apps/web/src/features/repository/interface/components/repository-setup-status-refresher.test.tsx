// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardActionFormAction } from "../../../dashboard-mutations/ui";
import { setupPullRequestMergedEventName } from "../../application/repository-setup-optimistic-events";
import { RepositorySetupStatusRefresher } from "./repository-setup-status-refresher";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));

const notMerged = { params: { notice: "setup_pr_open" } };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("RepositorySetupStatusRefresher", () => {
  it("polls the passed action and keeps its timers when the action identity changes", async () => {
    const first = vi.fn<DashboardActionFormAction>(async () => notMerged);
    const view = render(
      <RepositorySetupStatusRefresher
        confirmSetupPullRequestMerged={first}
        enabled
        workspaceId="workspace_1"
        repositoryId="repo_1"
        intervalMs={12_000}
      />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(first).toHaveBeenCalledOnce();
    const formData = first.mock.calls[0]![0];
    expect(formData.get("workspaceId")).toBe("workspace_1");
    expect(formData.get("repositoryId")).toBe("repo_1");

    // A server refresh hands a new action reference; polling must not restart.
    const second = vi.fn<DashboardActionFormAction>(async () => ({
      params: { notice: "setup_pr_merged" },
    }));
    view.rerender(
      <RepositorySetupStatusRefresher
        confirmSetupPullRequestMerged={second}
        enabled
        workspaceId="workspace_1"
        repositoryId="repo_1"
        intervalMs={12_000}
      />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(second).not.toHaveBeenCalled();

    const merged = vi.fn();
    window.addEventListener(setupPullRequestMergedEventName, merged);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    window.removeEventListener(setupPullRequestMergedEventName, merged);
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
    expect(merged).toHaveBeenCalledOnce();
    expect(router.refresh).toHaveBeenCalledOnce();
  });
});
