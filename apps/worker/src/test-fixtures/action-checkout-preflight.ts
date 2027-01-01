import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";
import { createProcessExecutor } from "node-or-bun";
import { createNodeProcessAdapter } from "node-or-bun/node";

const executor = createProcessExecutor(createNodeProcessAdapter());

/** Run a finite test command without a shell and bound its output and lifetime. */
export async function runBoundedTestCommand(
  cwd: string,
  command: string,
  args: readonly string[],
  options: Readonly<{ timeoutMs?: number; signal?: AbortSignal }> = {},
): Promise<string> {
  const result = await executor.run({
    command,
    args,
    cwd,
    environment: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: process.env.HOME ?? cwd,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_OPTIONAL_LOCKS: "0",
    },
    timeoutMs: options.timeoutMs ?? 10_000,
    maxCaptureBytesTotal: 262_144,
    strictUtf8: true,
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (result.exitCode !== 0 || result.signal !== null)
    throw new Error("action_checkout_git_failed");
  return result.stdout;
}

async function runGit(root: string, args: readonly string[]): Promise<string> {
  return runBoundedTestCommand(root, "git", ["-C", root, ...args]);
}

/** Verify the exact Action test checkout, including ignored and untracked source. */
export async function verifiedActionDirectory(
  directory: string,
  expectedSha: string,
  expectedCount: number,
): Promise<string> {
  if (!isAbsolute(directory) || !/^[0-9a-f]{40}$/.test(expectedSha))
    throw new Error("action_checkout_input_invalid");
  const root = await realpath(directory);
  const top = (await runGit(root, ["rev-parse", "--show-toplevel"])).trim();
  const head = (await runGit(root, ["rev-parse", "HEAD"])).trim();
  if ((await realpath(top)) !== root || head !== expectedSha)
    throw new Error("action_checkout_sha_mismatch");
  const paths = ["src", "package.json", "package-lock.json"];
  const dirty = await runGit(root, [
    "status",
    "--porcelain=v1",
    "--untracked-files=all",
    "--ignored=matching",
    "--",
    ...paths,
  ]);
  if (dirty.trim()) throw new Error("action_checkout_source_dirty");
  const tree = await runGit(root, [
    "ls-tree",
    "-r",
    "-z",
    expectedSha,
    "--",
    ...paths,
  ]);
  const entries = tree.split("\0").filter(Boolean);
  if (entries.length !== expectedCount)
    throw new Error("action_checkout_source_incomplete");
  for (const entry of entries) {
    const match = /^100644 blob ([a-f0-9]{40})\t(.+)$/.exec(entry);
    if (!match) throw new Error("action_checkout_entry_invalid");
    const path = join(root, match[2]!);
    if (
      !(await lstat(path)).isFile() ||
      !(await realpath(path)).startsWith(`${root}${sep}`)
    )
      throw new Error("action_checkout_file_invalid");
    const bytes = await readFile(path);
    const digest = createHash("sha1")
      .update(`blob ${bytes.length}\0`)
      .update(bytes)
      .digest("hex");
    if (digest !== match[1]) throw new Error("action_checkout_source_mismatch");
  }
  return root;
}
