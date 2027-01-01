import {
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import {
  runBoundedTestCommand,
  verifiedActionDirectory,
} from "./action-checkout-preflight";

async function waitForChildPid(path: string): Promise<number> {
  const deadline = Date.now() + 4_000;
  for (;;) {
    try {
      const text = await readFile(path, "utf8");
      if (!text && Date.now() < deadline) {
        await delay(20);
        continue;
      }
      const pid = Number(text);
      if (!Number.isSafeInteger(pid) || pid < 1)
        throw new Error("invalid_child_pid");
      return pid;
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !("code" in error) ||
        error.code !== "ENOENT" ||
        Date.now() >= deadline
      )
        throw error;
      await delay(20);
    }
  }
}

describe("Action checkout preflight", () => {
  it("accepts the exact clean checkout and rejects wrong SHA or dirty source", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "rr-action-checkout-"));
    const git = (...args: string[]) =>
      runBoundedTestCommand(cwd, "git", ["-C", cwd, ...args]);
    try {
      await git("init", "-q");
      await mkdir(join(cwd, "src"));
      await writeFile(
        join(cwd, "src", "example.ts"),
        "export const value = 1;\n",
      );
      await writeFile(join(cwd, "package.json"), "{}\n");
      await writeFile(join(cwd, "package-lock.json"), "{}\n");
      await git("add", "src", "package.json", "package-lock.json");
      await git(
        "-c",
        "user.name=iliya",
        "-c",
        "user.email=iliyazelenkog@gmail.com",
        "commit",
        "-qm",
        "test",
      );
      const sha = (await git("rev-parse", "HEAD")).trim();
      expect(await verifiedActionDirectory(cwd, sha, 3)).toBe(
        await realpath(cwd),
      );
      await expect(
        verifiedActionDirectory(cwd, "0".repeat(40), 3),
      ).rejects.toThrow("action_checkout_sha_mismatch");
      await writeFile(join(cwd, "src", "untracked.ts"), "untracked");
      await expect(verifiedActionDirectory(cwd, sha, 3)).rejects.toThrow(
        "action_checkout_source_dirty",
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("rejects a failed child and bounded output overflow", async () => {
    await expect(
      runBoundedTestCommand(process.cwd(), process.execPath, [
        "-e",
        "process.exit(7)",
      ]),
    ).rejects.toThrow("action_checkout_git_failed");
    await expect(
      runBoundedTestCommand(process.cwd(), process.execPath, [
        "-e",
        "process.stdout.write('a'.repeat(300000))",
      ]),
    ).rejects.toMatchObject({ code: "output-limit" });
  });

  for (const mode of ["timeout", "cancelled"] as const) {
    it(`cleans up the real direct child before ${mode} settles`, async () => {
      const cwd = await mkdtemp(join(tmpdir(), "rr-action-child-"));
      const controller = new AbortController();
      const pidFile = join(cwd, "pid");
      // Attach a rejection handler immediately; the process can fail before the
      // readiness file is observed. The runner still owns child cleanup.
      const completion = runBoundedTestCommand(
        cwd,
        process.execPath,
        [
          "-e",
          "require('fs').writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)",
          pidFile,
        ],
        {
          timeoutMs: mode === "timeout" ? 5_000 : 10_000,
          signal: controller.signal,
        },
      ).then(
        () => null,
        (error: unknown) => error,
      );
      try {
        const pid = await waitForChildPid(pidFile);
        if (mode === "cancelled") controller.abort();
        expect(await completion).toMatchObject({ code: mode });
        expect(() => process.kill(pid, 0)).toThrow(
          expect.objectContaining({ code: "ESRCH" }),
        );
      } finally {
        controller.abort();
        await completion;
        await rm(cwd, { recursive: true, force: true });
      }
    }, 15_000);
  }
});
