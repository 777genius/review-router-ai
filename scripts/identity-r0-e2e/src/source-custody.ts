import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { required } from "./config.ts";

function hash(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

/** The helper supplies an immutable reviewed manifest and its pinned digest. */
export async function verifyReviewedSource(root: string): Promise<string> {
  const bytes = await readFile(required("RR_R0_REVIEWED_INPUTS"));
  const expected = required("RR_R0_REVIEWED_INPUTS_SHA256");
  assert.match(expected, /^[0-9a-f]{64}$/u);
  assert.equal(hash(bytes), expected);
  const manifest: unknown = JSON.parse(bytes.toString("utf8"));
  assert.ok(
    manifest !== null &&
      typeof manifest === "object" &&
      "files" in manifest &&
      Array.isArray(manifest.files),
  );
  const paths = new Set<string>();
  const entries: readonly unknown[] = manifest.files;
  for (const entry of entries) {
    assert.ok(
      entry !== null &&
        typeof entry === "object" &&
        "path" in entry &&
        "sha256" in entry,
    );
    assert.ok(
      typeof entry.path === "string" && typeof entry.sha256 === "string",
    );
    assert.match(entry.sha256, /^[0-9a-f]{64}$/u);
    assert.ok(
      (entry.path.startsWith("scripts/identity-r0-e2e/") ||
        entry.path.startsWith("integrations/identity/")) &&
        !entry.path.split("/").includes(".."),
    );
    assert.equal(paths.has(entry.path), false);
    paths.add(entry.path);
    assert.equal(
      hash(await readFile(resolve(root, entry.path))),
      entry.sha256,
      "Reviewed source bytes changed",
    );
  }
  const actual: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      // These exact native outputs have separate artifact hashes. Authored
      // tsconfig.json is deliberately not exempted from byte equality.
      const path = join(directory, entry.name);
      const scoped = relative(root, path);
      if (
        [
          "scripts/identity-r0-e2e/node_modules",
          "scripts/identity-r0-e2e/.next",
        ].includes(scoped) &&
        entry.isDirectory()
      )
        continue;
      if (
        scoped === "scripts/identity-r0-e2e/node_modules" &&
        entry.isSymbolicLink()
      )
        continue;
      if (
        [
          "scripts/identity-r0-e2e/pnpm-lock.yaml",
          "scripts/identity-r0-e2e/next-env.d.ts",
          "scripts/identity-r0-e2e/tsconfig.tsbuildinfo",
        ].includes(scoped)
      )
        continue;
      if (entry.isDirectory()) await visit(path);
      else {
        assert.ok(
          entry.isFile(),
          "Only reviewed regular source files are admitted",
        );
        actual.push(scoped);
      }
    }
  };
  await visit(join(root, "scripts/identity-r0-e2e"));
  await visit(join(root, "integrations/identity"));
  assert.deepEqual(
    actual.sort(),
    [...paths].sort(),
    "Unreviewed source file in fixture",
  );
  return expected;
}
