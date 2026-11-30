import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

/** Bind both E2E receipts to tracked changes and untracked file identities. */
export async function worktreeDigest(root: string, head: string) {
  const hash = createHash("sha256");
  const diff = execFileSync("git", ["diff", "--binary", head], { cwd: root });
  hash.update(createHash("sha256").update(diff).digest());
  const files = execFileSync(
    "git",
    ["ls-files", "--others", "--exclude-standard", "-z"],
    { cwd: root, encoding: "utf8" },
  )
    .split("\0")
    .filter(Boolean)
    .sort();
  for (const file of files) {
    const digest = createHash("sha256")
      .update(await readFile(path.join(root, file)))
      .digest();
    hash.update(file + "\0").update(digest);
  }
  return hash.digest("hex");
}
