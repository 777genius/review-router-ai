import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setImmediate } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGitHubFixture } from "./github-fixture.ts";
import { worktreeDigest } from "./source-fingerprint.ts";
import {
  cleanupFixture,
  withDeadline,
  type FixtureDeadline,
} from "./runtime.ts";

describe("PR Monitor fixture phase deadline", () => {
  afterEach(() => vi.restoreAllMocks());

  it("rejects a pending HTTP/DB await and aborts its signal before later actions", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    let entered: (deadline: FixtureDeadline) => void = () => {};
    const started = new Promise<FixtureDeadline>((resolve) => {
      entered = resolve;
    });
    let nextAction = false;
    let complete: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      complete = resolve;
    });
    const result = withDeadline(60_000, async (deadline) => {
      await deadline.wait(() => {
        entered(deadline);
        return pending;
      });
      nextAction = true;
    });
    const rejection = expect(result).rejects.toThrow(
      "fixture phase deadline exceeded",
    );
    const deadline = await started;
    now = 60_001;
    expect(() => deadline.remaining()).toThrow(
      "fixture phase deadline exceeded",
    );
    await rejection;
    expect(deadline.signal.aborted).toBe(true);
    complete?.();
    await setImmediate();
    expect(nextAction).toBe(false);
  });

  it("aborts a stalled action when the timer fires without a remaining check", async () => {
    vi.useFakeTimers();
    try {
      let entered: (deadline: FixtureDeadline) => void = () => {};
      const started = new Promise<FixtureDeadline>((resolve) => {
        entered = resolve;
      });
      const result = withDeadline(60_000, async (deadline) => {
        entered(deadline);
        return new Promise<never>(() => {});
      });
      const rejection = expect(result).rejects.toThrow(
        "fixture phase deadline exceeded",
      );
      const deadline = await started;
      await vi.advanceTimersByTimeAsync(60_000);
      await rejection;
      expect(deadline.signal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("observes abort rejection when an action checks an expired deadline synchronously", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const unhandled: unknown[] = [];
    const recordUnhandled = (error: unknown) => {
      unhandled.push(error);
    };
    process.on("unhandledRejection", recordUnhandled);
    try {
      await expect(
        withDeadline(1_000, (deadline) => {
          now = 1_001;
          deadline.remaining();
          return Promise.resolve();
        }),
      ).rejects.toThrow("fixture phase deadline exceeded");
      await setImmediate();
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", recordUnhandled);
    }
  });

  it("rejects a fulfilled result after monotonic expiry before the timer runs", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    await expect(
      withDeadline(1_000, () => {
        now = 1_001;
        return Promise.resolve("late result");
      }),
    ).rejects.toThrow("fixture phase deadline exceeded");
  });

  it("does not start queued work after its monotonic budget expires", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const action = vi.fn(async () => "result");
    const result = withDeadline(1_000, action);
    now = 1_001;
    await expect(result).rejects.toThrow("fixture phase deadline exceeded");
    expect(action).not.toHaveBeenCalled();
  });

  it("caps visible waits and prevents starting work after the deadline", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    let entered: (deadline: FixtureDeadline) => void = () => {};
    const started = new Promise<FixtureDeadline>((resolve) => {
      entered = resolve;
    });
    let called = false;
    const result = withDeadline(60_000, async (deadline) => {
      entered(deadline);
      return new Promise<never>(() => {});
    });
    const rejection = expect(result).rejects.toThrow(
      "fixture phase deadline exceeded",
    );
    const deadline = await started;
    expect(deadline.remaining(15)).toBe(15);
    now = 60_001;
    await expect(
      deadline.wait(async () => {
        called = true;
      }),
    ).rejects.toThrow("fixture phase deadline exceeded");
    await rejection;
    expect(called).toBe(false);
  });

  it("preserves an earlier operation error and cancels its deadline timer", async () => {
    const original = new Error("signed delivery failed");
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    let signal: AbortSignal | undefined;
    await expect(
      withDeadline(25, async (deadline) => {
        signal = deadline.signal;
        now = 26;
        throw original;
      }),
    ).rejects.toBe(original);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(signal?.aborted).toBe(false);
  });
});

describe("PR Monitor fixture cleanup", () => {
  it("attempts server and receipt after browser close rejects, preserving the original error", async () => {
    const receipt = {
      passed: true,
      error: "original phase failure",
      failures: [] as string[],
    };
    const called: string[] = [];
    await cleanupFixture(
      [
        [
          "browser",
          async () => {
            throw new Error("close failed");
          },
        ],
        [
          "server",
          async () => {
            called.push("server");
          },
        ],
        [
          "source evidence",
          async () => {
            throw new Error("git unavailable");
          },
        ],
        [
          "receipt",
          async () => {
            called.push("receipt");
            expect(receipt.passed).toBe(false);
          },
        ],
      ],
      (name) => {
        receipt.passed = false;
        receipt.failures.push(name);
      },
    );
    expect(called).toEqual(["server", "receipt"]);
    expect(receipt.failures).toEqual(["browser", "source evidence"]);
    expect(receipt.error).toBe("original phase failure");
  });
});

async function withFingerprintRepo(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), "pr-monitor-fingerprint-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  try {
    git("init", "-q");
    git("config", "user.email", "fixture@example.invalid");
    git("config", "user.name", "Fixture");
    await writeFile(path.join(root, "tracked"), "base\n");
    git("add", "tracked");
    const hooks = path.join(root, ".git", "empty-fixture-hooks");
    await mkdir(hooks);
    git("-c", `core.hooksPath=${hooks}`, "commit", "-qm", "base");
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe("PR Monitor GitHub fixture", () => {
  it("keeps the pushed check identity during rate limiting and rejects wrong refs", async () => {
    const fixture = createGitHubFixture();
    fixture.setPhase("pushed");
    const head = "b".repeat(40);
    const request = (suffix: string) =>
      fixture.transport({
        path: `/repos/fixture/sample/${suffix}`,
        headers: {},
      });
    expect((await request(`commits/${head}/statuses`)).status).toBe(200);
    await expect(request(`commits/${"a".repeat(40)}/statuses`)).rejects.toThrow(
      "Unexpected fixture endpoint",
    );
    expect((await request("pulls/3/reviews")).status).toBe(200);
    await expect(request("pulls/4/reviews")).rejects.toThrow(
      "Unexpected fixture endpoint",
    );
    expect(await request(`actions/runs?head_sha=${head}`)).toMatchObject({
      body: { total_count: 1, workflow_runs: [{ id: 51, head_sha: head }] },
    });
    const oldHead = "a".repeat(40);
    expect(await request(`actions/runs?head_sha=${oldHead}`)).toMatchObject({
      body: {
        total_count: 1,
        workflow_runs: [{ id: 50, head_sha: oldHead, conclusion: "success" }],
      },
    });
    expect(
      await request(`actions/runs?head_sha=${"c".repeat(40)}`),
    ).toMatchObject({
      body: { total_count: 0, workflow_runs: [] },
    });
    expect(await request("actions/runs/51/attempts/1/jobs")).toMatchObject({
      body: {
        jobs: [{ id: 93, status: "queued", conclusion: null }],
      },
    });
    expect(await request("actions/runs/50/attempts/1/jobs")).toMatchObject({
      body: {
        jobs: [{ id: 91, status: "completed", conclusion: "failure" }],
      },
    });
    expect(await request("actions/runs/50/attempts/2/jobs")).toMatchObject({
      body: {
        jobs: [{ id: 92, status: "completed", conclusion: "success" }],
      },
    });
    fixture.setRateLimited(true);
    expect(await request(`commits/${head}/check-runs`)).toMatchObject({
      status: 429,
      headers: { "retry-after": "120" },
    });
    expect(
      fixture.checkRunEvent({ installationId: 1, repositoryId: 2 }),
    ).toMatchObject({
      check_run: { id: 9, head_sha: head, status: "queued", conclusion: null },
    });
    fixture.setRateLimited(false);
    expect((await request(`commits/${head}/check-runs`)).status).toBe(200);
  });
});

describe("PR Monitor worktree fingerprint", () => {
  it("hashes a tracked diff larger than the subprocess default buffer", async () => {
    await withFingerprintRepo(async (root) => {
      const base = await worktreeDigest(root, "HEAD");
      await writeFile(
        path.join(root, "tracked"),
        "x".repeat(2 * 1024 * 1024) + "\n",
      );
      const changed = await worktreeDigest(root, "HEAD");
      expect(changed).not.toBe(base);
      expect(await worktreeDigest(root, "HEAD")).toBe(changed);
      await expect(worktreeDigest(root, "not-a-real-revision")).rejects.toThrow(
        "git diff failed",
      );
    });
  });

  it("does not let a text conversion filter hide a tracked change", async () => {
    await withFingerprintRepo(async (root) => {
      await writeFile(
        path.join(root, ".gitattributes"),
        "tracked diff=fixture\n",
      );
      execFileSync(
        "git",
        ["config", "diff.fixture.textconv", "echo constant #"],
        { cwd: root },
      );
      const before = await worktreeDigest(root, "HEAD");
      await writeFile(path.join(root, "tracked"), "changed\n");
      expect(
        execFileSync("git", ["diff", "--textconv", "HEAD"], { cwd: root })
          .length,
      ).toBe(0);
      expect(await worktreeDigest(root, "HEAD")).not.toBe(before);
    });
  });

  it.skipIf(process.platform === "win32")(
    "distinguishes raw filename bytes and hashes dangling symlink targets",
    async () => {
      await withFingerprintRepo(async (root) => {
        const raw = Buffer.concat([
          Buffer.from(root + path.sep),
          Buffer.from([255]),
        ]);
        await writeFile(raw, "one");
        await writeFile(path.join(root, "\uFFFD"), "other");
        const before = await worktreeDigest(root, "HEAD");
        await writeFile(raw, "two");
        expect(await worktreeDigest(root, "HEAD")).not.toBe(before);

        const link = path.join(root, "link");
        await symlink("missing-one", link);
        const linked = await worktreeDigest(root, "HEAD");
        await unlink(link);
        await symlink("missing-two", link);
        expect(await worktreeDigest(root, "HEAD")).not.toBe(linked);
      });
    },
  );
});
