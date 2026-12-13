import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const selectedPath =
  "apps/web/src/features/auth/application/auth-deployment.ts";
const originalSha256 =
  "6b310b9653a276fb34eccd8ae0095d0d555e5eb3c63110604cd9b0a850f48d1d";
const selectedSource =
  'import { createActualWebTestAuth } from "../../../../../../scripts/identity-r0-e2e/src/actual-web-test-auth";\n' +
  "\nexport const webAuth = createActualWebTestAuth();\n";

export const actualHostConstructions = [
  { path: selectedPath, originalSha256, source: selectedSource },
  {
    path: "apps/worker/src/worker-identity-deployment.ts",
    originalSha256:
      "d2974df4e81e500c802e1339f4d0ce1f3c75f0c3c79fa46d2877740fef4cf95c",
    source:
      "// Closed TEST construction input; source custody pins this exact replacement.\n" +
      'import { createTestWorkerIdentityLifecycle } from "../../../scripts/identity-r0-e2e/src/lifecycle-worker-construction.ts";\n' +
      "\nexport { createTestWorkerIdentityLifecycle as createWorkerIdentityLifecycle };\n" +
      "// Preserve the selector's type-only port for the post-materialization strict check.\n" +
      "export type WorkerIdentityConstruction = Parameters<typeof createTestWorkerIdentityLifecycle>[0];\n" +
      "export interface IdentityWorkerModule {\n" +
      "  createWorkerIdentityLifecycle: typeof createTestWorkerIdentityLifecycle;\n" +
      "}\n",
  },
] as const;

export interface SourceFile {
  readonly path: string;
  readonly mode: "100644" | "100755";
  readonly gitBlobSha: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface ReviewedSource {
  readonly schemaVersion: 1;
  readonly commit: string;
  readonly tree: string;
  readonly files: readonly SourceFile[];
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function gitHash(kind: "blob" | "tree", bytes: Uint8Array): string {
  return createHash("sha1")
    .update(kind + " " + bytes.length + "\0")
    .update(bytes)
    .digest("hex");
}

function readManifest(value: unknown): ReviewedSource {
  assert.ok(value !== null && typeof value === "object");
  assert.deepEqual(Object.keys(value).sort(), [
    "commit",
    "files",
    "schemaVersion",
    "tree",
  ]);
  assert.ok("schemaVersion" in value && value.schemaVersion === 1);
  assert.ok("commit" in value && typeof value.commit === "string");
  assert.ok("tree" in value && typeof value.tree === "string");
  assert.ok("files" in value && Array.isArray(value.files));
  assert.match(value.commit, /^[a-f0-9]{40}$/u);
  assert.match(value.tree, /^[a-f0-9]{40}$/u);
  assert.ok(value.files.length > 0 && value.files.length < 20_000);
  const paths = new Set<string>();
  const entries: readonly unknown[] = value.files;
  const files = entries.map((entry): SourceFile => {
    assert.ok(entry !== null && typeof entry === "object");
    assert.deepEqual(Object.keys(entry).sort(), [
      "bytes",
      "gitBlobSha",
      "mode",
      "path",
      "sha256",
    ]);
    assert.ok("path" in entry && typeof entry.path === "string");
    assert.ok(
      "mode" in entry && (entry.mode === "100644" || entry.mode === "100755"),
    );
    assert.ok("gitBlobSha" in entry && typeof entry.gitBlobSha === "string");
    assert.ok("sha256" in entry && typeof entry.sha256 === "string");
    assert.ok("bytes" in entry && typeof entry.bytes === "number");
    assert.ok(Number.isSafeInteger(entry.bytes) && entry.bytes >= 0);
    assert.ok(
      !entry.path.startsWith("/") &&
        [...entry.path].every(
          (character) => character.charCodeAt(0) > 0x1f && character !== "\\",
        ) &&
        entry.path
          .split("/")
          .every((part) => part !== "" && part !== "." && part !== "..") &&
        !paths.has(entry.path),
    );
    paths.add(entry.path);
    assert.match(entry.gitBlobSha, /^[a-f0-9]{40}$/u);
    assert.match(entry.sha256, /^[a-f0-9]{64}$/u);
    return {
      path: entry.path,
      mode: entry.mode,
      gitBlobSha: entry.gitBlobSha,
      sha256: entry.sha256,
      bytes: entry.bytes,
    };
  });
  return { schemaVersion: 1, commit: value.commit, tree: value.tree, files };
}

interface Directory {
  readonly files: Map<string, SourceFile>;
  readonly directories: Map<string, Directory>;
}

export function sourceTree(files: readonly SourceFile[]): string {
  const root: Directory = { files: new Map(), directories: new Map() };
  for (const file of files) {
    const parts = file.path.split("/");
    const name = parts.pop();
    assert.ok(name !== undefined);
    let directory = root;
    for (const part of parts) {
      assert.equal(directory.files.has(part), false);
      let child = directory.directories.get(part);
      if (child === undefined) {
        child = { files: new Map(), directories: new Map() };
        directory.directories.set(part, child);
      }
      directory = child;
    }
    assert.equal(directory.directories.has(name), false);
    assert.equal(directory.files.has(name), false);
    directory.files.set(name, file);
  }
  const hashDirectory = (directory: Directory): string => {
    const entries = [
      ...[...directory.files].map(([name, file]) => ({
        name,
        order: name,
        mode: file.mode,
        hash: file.gitBlobSha,
      })),
      ...[...directory.directories].map(([name, child]) => ({
        name,
        order: name + "/",
        mode: "40000",
        hash: hashDirectory(child),
      })),
    ].sort((a, b) =>
      Buffer.compare(Buffer.from(a.order), Buffer.from(b.order)),
    );
    const bytes = Buffer.concat(
      entries.map((entry) =>
        Buffer.concat([
          Buffer.from(entry.mode + " " + entry.name + "\0"),
          Buffer.from(entry.hash, "hex"),
        ]),
      ),
    );
    return gitHash("tree", bytes);
  };
  return hashDirectory(root);
}

export async function verifyFiles(
  root: string,
  files: readonly SourceFile[],
): Promise<void> {
  for (const file of files) {
    const path = join(root, file.path);
    assert.equal(await realpath(path), path);
    const metadata = await lstat(path);
    assert.ok(metadata.isFile() && !metadata.isSymbolicLink());
    assert.equal((metadata.mode & 0o111) !== 0, file.mode === "100755");
    const bytes = await readFile(path);
    assert.equal(bytes.length, file.bytes);
    assert.equal(gitHash("blob", bytes), file.gitBlobSha);
    assert.equal(digest(bytes), file.sha256);
  }
}

export interface ReviewedWebSource {
  readonly root: string;
  readonly manifest: ReviewedSource;
  readonly manifestDigest: string;
}

export interface MaterializedWebSource extends ReviewedWebSource {
  readonly materializedFiles: readonly SourceFile[];
}

/** Verify the entire checked-in candidate before either real host is started. */
async function reviewManifest(
  manifestPath: string,
  manifestDigest: string,
): Promise<ReviewedWebSource> {
  assert.match(manifestDigest, /^[a-f0-9]{64}$/u);
  const root = await realpath(
    resolve(dirname(fileURLToPath(import.meta.url)), "../../.."),
  );
  const bytes = await readFile(manifestPath);
  assert.ok(bytes.length <= 8_388_608);
  assert.equal(digest(bytes), manifestDigest);
  const untrusted: unknown = JSON.parse(bytes.toString("utf8"));
  const manifest = readManifest(untrusted);
  assert.equal(sourceTree(manifest.files), manifest.tree);
  const options = {
    cwd: root,
    encoding: "utf8" as const,
    timeout: 10_000,
    maxBuffer: 4_194_304,
  };
  assert.equal(
    (await execute("git", ["rev-parse", "HEAD"], options)).stdout.trim(),
    manifest.commit,
  );
  const index = await execute("git", ["ls-files", "--stage", "-z"], options);
  const tracked = index.stdout
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const match = /^(100644|100755) ([a-f0-9]{40}) 0\t(.+)$/u.exec(line);
      assert.ok(match?.[1] && match[2] && match[3]);
      return { path: match[3], mode: match[1], gitBlobSha: match[2] };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
  assert.deepEqual(
    tracked,
    manifest.files
      .map(({ path, mode, gitBlobSha }) => ({ path, mode, gitBlobSha }))
      .sort((a, b) => a.path.localeCompare(b.path)),
  );
  assert.equal(
    (
      await execute(
        "git",
        ["ls-files", "--others", "--exclude-standard", "-z"],
        options,
      )
    ).stdout,
    "",
  );
  return { root, manifest, manifestDigest };
}

export async function reviewActualWebSource(
  manifestPath: string,
  manifestDigest: string,
): Promise<ReviewedWebSource> {
  const reviewed = await reviewManifest(manifestPath, manifestDigest);
  await verifyFiles(reviewed.root, reviewed.manifest.files);
  return reviewed;
}

/**
 * Reuse the exact two constructions left by the completed actual-host stage.
 * The caller immediately verifies the one native Next declaration with
 * sourceAfterNext before starting any joint runtime; every other byte is exact.
 */
export async function reviewMaterializedActualWebSource(
  manifestPath: string,
  manifestDigest: string,
): Promise<MaterializedWebSource> {
  const reviewed = await reviewManifest(manifestPath, manifestDigest);
  const materializedFiles = reviewed.manifest.files.map((file) => {
    const construction = actualHostConstructions.find(
      (value) => value.path === file.path,
    );
    if (construction === undefined) return file;
    assert.equal(file.mode, "100644");
    assert.equal(file.sha256, construction.originalSha256);
    const bytes = Buffer.from(construction.source);
    return {
      ...file,
      gitBlobSha: gitHash("blob", bytes),
      sha256: digest(bytes),
      bytes: bytes.length,
    };
  });
  assert.equal(actualHostConstructions.length, 2);
  assert.ok(
    actualHostConstructions.every((construction) =>
      materializedFiles.some((file) => file.path === construction.path),
    ),
  );
  await verifyFiles(
    reviewed.root,
    materializedFiles.filter((file) => file.path !== "apps/web/next-env.d.ts"),
  );
  return { ...reviewed, materializedFiles };
}

/**
 * Materialize exactly the two reviewed TEST construction modules. Public routes,
 * session readers, worker loop and all other source bytes remain their real owners.
 */
export async function materializeActualWebSource(
  reviewed: ReviewedWebSource,
): Promise<MaterializedWebSource> {
  const { root, manifest, manifestDigest } = reviewed;
  await verifyFiles(root, manifest.files);

  const changes: {
    original: SourceFile;
    selected: SourceFile;
    originalBytes: Buffer;
    selectedBytes: Buffer;
  }[] = [];
  for (const construction of actualHostConstructions) {
    const original = manifest.files.find(
      (file) => file.path === construction.path,
    );
    assert.ok(original !== undefined && original.mode === "100644");
    assert.equal(original.sha256, construction.originalSha256);
    const selectedBytes = Buffer.from(construction.source);
    changes.push({
      original,
      selected: {
        path: original.path,
        mode: "100644",
        gitBlobSha: gitHash("blob", selectedBytes),
        sha256: digest(selectedBytes),
        bytes: selectedBytes.length,
      },
      originalBytes: await readFile(join(root, original.path)),
      selectedBytes,
    });
  }
  const materializedFiles = manifest.files.map(
    (file) =>
      changes.find((change) => change.original.path === file.path)?.selected ??
      file,
  );
  assert.equal(materializedFiles.length, manifest.files.length);
  const output = join(root, "tmp/identity-actual-web");
  await mkdir(output, { recursive: true, mode: 0o700 });
  assert.equal(await realpath(output), output);
  try {
    for (const change of changes)
      await writeFile(join(root, change.original.path), change.selectedBytes);
    await verifyFiles(root, materializedFiles);
    await writeFile(
      join(output, "source-inputs.json"),
      JSON.stringify(
        {
          schemaVersion: 1,
          status: "source-materialized-runtime-not-run",
          reviewedManifestSha256: manifestDigest,
          source: {
            commit: manifest.commit,
            originalTree: manifest.tree,
            materializedTree: sourceTree(materializedFiles),
            fileCount: manifest.files.length,
          },
          constructions: changes.map(({ original, selected }) => ({
            original,
            selected,
          })),
          originalFiles: manifest.files,
          materializedFiles,
        },
        null,
        2,
      ) + "\n",
      { flag: "wx", mode: 0o600 },
    );
    return { ...reviewed, materializedFiles };
  } catch (error) {
    const restored = await Promise.allSettled(
      changes.map((change) =>
        writeFile(join(root, change.original.path), change.originalBytes),
      ),
    );
    const failed = restored.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    throw failed.length
      ? new AggregateError(
          [error, ...failed],
          "actual_web_source_restore_failed",
        )
      : error;
  }
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  try {
    assert.equal(process.argv.length, 4);
    const path = process.argv[2];
    const sha256 = process.argv[3];
    assert.ok(path !== undefined && sha256 !== undefined);
    await materializeActualWebSource(await reviewActualWebSource(path, sha256));
  } catch {
    process.stderr.write('{"actualWebSource":"materialization-failed"}\n');
    process.exitCode = 1;
  }
}
