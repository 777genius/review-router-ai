import { dotComInstances } from "./test-support/gitlab-instances";
import { describe, expect, it, vi } from "vitest";
import { GitLabDirectActivationSweep } from "./gitlab-direct-activation-sweep";

describe("GitLab direct activation sweep", () => {
  it("moves past blocked projects and retries them after the cooldown", async () => {
    const rows = [
      { id: "a", projectId: "11", scmRepositoryIdentityId: "first" },
      { id: "b", projectId: "22", scmRepositoryIdentityId: "second" },
    ];
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(rows);
    const activate = vi
      .fn()
      .mockResolvedValueOnce("blocked")
      .mockResolvedValueOnce("created")
      .mockResolvedValue("created");
    let now = 1_000_000;
    const sweep = new GitLabDirectActivationSweep(
      { $queryRaw: queryRaw },
      { activate },
      () => new Date(now),
      dotComInstances(),
    );
    await expect(sweep.run(10)).resolves.toEqual({
      scanned: 2,
      created: 1,
      failed: 0,
    });
    await sweep.run(10);
    await sweep.run(10);
    expect(activate.mock.calls.map(([target]) => target.projectId)).toEqual([
      "11",
      "22",
      "22",
    ]);
    await sweep.run(10);
    now += 300_001;
    await sweep.run(10);
    expect(activate.mock.calls.map(([target]) => target.projectId)).toEqual([
      "11",
      "22",
      "22",
      "11",
      "22",
    ]);
  });
});
