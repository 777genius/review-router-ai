import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { identitySource, required } from "./src/config.ts";
import { command } from "./src/process.ts";

async function prepare(): Promise<void> {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const producer = resolve(required("RR_R0_IDENTITY_ROOT"));
  const outputs = join(root, "tmp/identity-r0");
  await mkdir(outputs, { recursive: true });
  const temporary = await mkdtemp(join(outputs, "package-"));
  const pnpm = process.env.RR_R0_IDENTITY_PNPM ?? "pnpm";
  const head = await command(
    "git",
    ["rev-parse", "HEAD"],
    producer,
    join(temporary, "head.log"),
  );
  assert.equal(head.trim(), identitySource);
  const dirty = await command(
    "git",
    ["status", "--porcelain", "--untracked-files=no"],
    producer,
    join(temporary, "status.log"),
  );
  assert.equal(
    dirty.trim(),
    "",
    "Only the immutable producer source may be packed",
  );
  assert.equal(
    (
      await command(pnpm, ["--version"], producer, join(temporary, "pnpm.log"))
    ).trim(),
    "11.20.0",
  );
  await command(
    pnpm,
    ["build"],
    producer,
    join(temporary, "build.log"),
    process.env,
    600_000,
  );
  await command(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      "import { prepareTestRuntime } from './tools/test-runtime.ts'; await prepareTestRuntime();",
    ],
    producer,
    join(temporary, "test-runtime.log"),
    process.env,
    15_000,
  );
  await command(
    pnpm,
    ["pack", "--pack-destination", temporary],
    join(producer, "packages/contracts"),
    join(temporary, "pack.log"),
  );
  const archives = (await readdir(temporary)).filter((name) =>
    name.endsWith(".tgz"),
  );
  assert.equal(archives.length, 1);
  const archive = archives[0];
  assert.ok(archive !== undefined);
  const bytes = await readFile(join(temporary, archive));
  const inputs = [
    "package.json",
    "pnpm-workspace.yaml",
    "pnpm-lock.yaml",
    "tsconfig.base.json",
    "tsconfig.build.json",
    "packages/contracts/package.json",
    "packages/contracts/tsconfig.json",
    "packages/contracts/proto/identity/v1/identity.proto",
    "packages/contracts/src/index.ts",
    "packages/contracts/src/features/protocol/contracts/consumer-status.ts",
    "packages/contracts/src/features/protocol/contracts/gen/identity/v1/identity_pb.ts",
  ];
  const sourceInputs = await Promise.all(
    inputs.map(async (path) => ({
      path,
      sha256: createHash("sha256")
        .update(await readFile(join(producer, path)))
        .digest("hex"),
    })),
  );
  await copyFile(
    join(temporary, archive),
    join(outputs, "identity-contracts.tgz"),
  );
  await writeFile(
    join(outputs, "contracts-provenance.json"),
    JSON.stringify(
      {
        identityCommit: identitySource,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        sourceInputs,
        operation: "producer-declared-native-build-and-pnpm-pack",
        qualification: "materialized-test-candidate-not-published-sdk",
      },
      null,
      2,
    ) + "\n",
  );
  process.stdout.write(
    JSON.stringify({
      identityContracts: "materialized",
      identityCommit: identitySource,
    }) + "\n",
  );
}

try {
  await prepare();
} catch {
  process.stderr.write(JSON.stringify({ identityContracts: "failed" }) + "\n");
  process.exitCode = 1;
}
