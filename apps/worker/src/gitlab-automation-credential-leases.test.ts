import { describe, expect, it, vi } from "vitest";
import { gitLabRefreshNotSent } from "@reviewrouter/features-auth/gitlab-connection";
import { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import { dotComInstances } from "./test-support/gitlab-instances";

describe("GitLab background refresh", () => {
  it.each([
    [gitLabRefreshNotSent, "releaseRefresh"],
    ["gitlab_connection_provider_unavailable", "failRefresh"],
  ] as const)("after %s calls %s", async (message, expected) => {
    const store = {
      lease: vi.fn().mockResolvedValue({ kind: "refresh" }),
      commitRefresh: vi.fn(),
      failRefresh: vi.fn(),
      releaseRefresh: vi.fn(),
      assertLease: vi.fn(),
    };
    const leases = new GitLabAutomationCredentialLeases(
      store,
      dotComInstances({
        oauth: { refresh: vi.fn().mockRejectedValue(new Error(message)) },
      }),
    );
    await expect(leases.acquireProject({} as never)).rejects.toThrow(message);
    expect(store[expected]).toHaveBeenCalledOnce();
    expect(store.failRefresh.mock.calls.length).toBe(
      expected === "failRefresh" ? 1 : 0,
    );
  });
});
