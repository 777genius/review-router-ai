import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const fixture = dirname(fileURLToPath(import.meta.url));
const source = join(fixture, "../../integrations/identity");
const require = createRequire(import.meta.url);
const installed = dirname(
  dirname(require.resolve("@reviewrouter/identity-integration/session")),
);
assert.notEqual(
  await realpath(source),
  await realpath(installed),
  "The installed local package must be independently checked",
);

async function files(root: string, prefix = "src"): Promise<string[]> {
  const names = await readdir(join(root, prefix));
  const result: string[] = [];
  for (const name of names.sort()) {
    const path = join(prefix, name);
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

const declared = ["README.md", "package.json", ...(await files(source))];
assert.deepEqual(await files(installed), await files(source));
const digests = [];
for (const path of declared) {
  const original = await readFile(join(source, path));
  assert.deepEqual(
    await readFile(join(installed, path)),
    original,
    `Installed integration differs: ${path}`,
  );
  digests.push({
    path,
    sha256: createHash("sha256").update(original).digest("hex"),
  });
}
process.stdout.write(
  JSON.stringify({ integrationSource: "verified", files: digests }) + "\n",
);
