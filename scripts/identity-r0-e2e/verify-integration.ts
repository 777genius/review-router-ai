import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const fixture = dirname(fileURLToPath(import.meta.url));
const source = join(
  fixture,
  "../../packages/features/auth/src/infrastructure/identity",
);
const require = createRequire(import.meta.url);
const publicAdapterExports = [
  "@reviewrouter/features-auth/identity/configuration",
  "@reviewrouter/features-auth/identity/session",
  "@reviewrouter/features-auth/identity/lifecycle",
  "@reviewrouter/features-auth/identity/closure",
  "@reviewrouter/features-auth/identity/delivery",
] as const;
for (const specifier of publicAdapterExports) {
  const installed = dirname(require.resolve(specifier));
  assert.equal(
    await realpath(source),
    await realpath(installed),
    `The focused auth feature export must resolve to its reviewed adapter owner: ${specifier}`,
  );
}

async function files(root: string, prefix = ""): Promise<string[]> {
  const names = await readdir(join(root, prefix));
  const result: string[] = [];
  for (const name of names.sort()) {
    const path = prefix === "" ? name : join(prefix, name);
    const entry = await lstat(join(root, path));
    assert.equal(entry.isSymbolicLink(), false);
    if (entry.isDirectory()) result.push(...(await files(root, path)));
    else {
      assert.equal(entry.isFile(), true);
      result.push(path);
    }
  }
  return result;
}

const declared = await files(source);
assert.ok(declared.includes("index.ts"));
const digests = [];
for (const path of declared) {
  const original = await readFile(join(source, path));
  assert.deepEqual(
    await readFile(join(installed, path)),
    original,
    `Resolved auth adapter differs from its source owner: ${path}`,
  );
  digests.push({
    path,
    sha256: createHash("sha256").update(original).digest("hex"),
  });
}
process.stdout.write(
  JSON.stringify({ identityAdapterOwner: "features-auth", files: digests }) +
    "\n",
);
