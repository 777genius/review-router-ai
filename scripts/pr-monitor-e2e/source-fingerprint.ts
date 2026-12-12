import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, readlink } from "node:fs/promises";
import path from "node:path";

async function consumeGit(
  root: string,
  args: string[],
  consume: (chunk: Buffer) => void,
) {
  const child = spawn("git", args, {
    cwd: root,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`git ${args[0]} failed: ${code ?? signal}`));
    });
  });
  const drained = async () => {
    for await (const chunk of child.stdout) consume(chunk);
  };
  await Promise.all([exited, drained()]);
}

/** Compare the tracked diff and untracked identities at two points in time. */
export async function worktreeDigest(root: string, head: string) {
  const hash = createHash("sha256");
  const diff = createHash("sha256");
  await consumeGit(
    root,
    ["diff", "--binary", "--no-ext-diff", "--no-textconv", head],
    (chunk) => diff.update(chunk),
  );
  hash.update(diff.digest());
  const chunks: Buffer[] = [];
  await consumeGit(
    root,
    ["ls-files", "--others", "--exclude-standard", "-z"],
    (chunk) => chunks.push(chunk),
  );
  const listing = Buffer.concat(chunks);
  const files: Buffer[] = [];
  for (let start = 0; start < listing.length; ) {
    const end = listing.indexOf(0, start);
    if (end < 0) throw new Error("Incomplete Git filename listing");
    files.push(listing.subarray(start, end));
    start = end + 1;
  }
  for (const file of files.sort(Buffer.compare)) {
    const filePath =
      process.platform === "win32"
        ? path.join(root, file.toString("utf8"))
        : Buffer.concat([Buffer.from(path.resolve(root) + path.sep), file]);
    const stat = await lstat(filePath);
    const symlink = stat.isSymbolicLink();
    if (!symlink && !stat.isFile())
      throw new Error(
        `Unsupported untracked entry ${JSON.stringify(file.toString("utf8"))}; move or ignore it before qualification`,
      );
    const bytes = symlink
      ? await readlink(filePath, { encoding: "buffer" })
      : await readFile(filePath);
    const digest = createHash("sha256").update(bytes).digest();
    hash
      .update(file)
      .update("\0")
      .update(symlink ? "L" : "F")
      .update(digest);
  }
  return hash.digest("hex");
}
