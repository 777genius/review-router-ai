import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  readdir,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

const ownedFiles = [
  "actual-web-native.ts",
  "actual-web-source.ts",
  "actual-web-context.ts",
  "actual-web-protocol.ts",
  "actual-web-database.ts",
  "actual-web-consent.ts",
  "actual-web-faults.ts",
  "actual-web-browser.ts",
  "actual-web-prerequisites.ts",
  "actual-web-environment.ts",
  "actual-web-custody.ts",
  "actual-web-evidence.ts",
  "lifecycle-fixture.ts",
  "lifecycle-exercise.ts",
  "lifecycle-nats.ts",
  "lifecycle-authority.ts",
  "lifecycle-delivery.ts",
  "process.ts",
  "joint-browser.ts",
  "joint-native.ts",
  "joint-state.ts",
  "joint-consumer-fixture.ts",
  "joint-ci.ts",
] as const;

export function actualWebFailure(stage: string, error: unknown) {
  assert.match(stage, /^[a-zA-Z0-9-]{1,80}$/u);
  const errorClass =
    error instanceof Error &&
    [
      "Error",
      "TypeError",
      "RangeError",
      "AssertionError",
      "TimeoutError",
    ].includes(error.name)
      ? error.name
      : "Error";
  const frames: { file: string; line: number; column: number }[] = [];
  if (error instanceof Error) {
    for (const line of (error.stack ?? "")
      .slice(0, 16_384)
      .split("\n")
      .slice(1, 33)) {
      const match =
        /\/scripts\/identity-r0-e2e\/src\/([a-z-]+\.ts):([0-9]{1,7}):([0-9]{1,7})\)?$/u.exec(
          line,
        );
      if (
        !match?.[1] ||
        !match[2] ||
        !match[3] ||
        !ownedFiles.some((name) => name === match[1])
      )
        continue;
      const record = {
        file: match[1],
        line: Number(match[2]),
        column: Number(match[3]),
      };
      if (
        record.line < 1 ||
        record.column < 1 ||
        frames.some(
          (value) =>
            value.file === record.file &&
            value.line === record.line &&
            value.column === record.column,
        )
      )
        continue;
      frames.push(record);
      if (frames.length === 4) break;
    }
  }
  return { stage, errorClass, ...(frames.length ? { frames } : {}) };
}

const nativeNames = ["missing", "connected", "signout-error"].flatMap((state) =>
  [390, 900, 1440].flatMap((width) =>
    ["light", "dark"].map(
      (theme) => "screens/" + state + "-" + width + "-" + theme + ".png",
    ),
  ),
);
const centralNames = [
  "central-connections.png",
  "central-dashboard.png",
  "central-home.png",
  "restart-denied.png",
].map((name) => "screens/" + name);
const nativeJson = [
  "manifest.json",
  "browser-progress.json",
  "source-before.json",
  "source-after.json",
  "next-env.d.ts",
];

async function copyExisting(source: string, target: string): Promise<void> {
  try {
    const metadata = await lstat(source);
    assert.ok(
      metadata.isFile() &&
        !metadata.isSymbolicLink() &&
        metadata.size <= 8_388_608,
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return;
    throw error;
  }
  await copyFile(source, target);
}

/** Only fixed public reports and actual PNGs are copied; private process logs stay private. */
export async function sealActualWebArtifact(
  output: string,
  report: unknown,
): Promise<void> {
  const directory = join(output, "public");
  await mkdir(join(directory, "native/screens"), {
    recursive: true,
    mode: 0o700,
  });
  const baseline = join(output, "private/rr-r4-ui-native-baseline");
  for (const name of [...nativeJson, ...nativeNames])
    await copyExisting(join(baseline, name), join(directory, "native", name));
  for (const name of ["source-inputs.json", "source-after.json"])
    await copyExisting(join(output, name), join(directory, name));
  await writeFile(
    join(directory, "native-result.json"),
    JSON.stringify(report, null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  const allowed = new Set([
    "source-inputs.json",
    "source-after.json",
    "native-result.json",
    ...centralNames,
    ...nativeJson.map((name) => "native/" + name),
    ...nativeNames.map((name) => "native/" + name),
  ]);
  const files: { path: string; bytes: number; sha256: string }[] = [];
  const visit = async (relative: string): Promise<void> => {
    for (const name of await readdir(join(directory, relative))) {
      const path = relative ? relative + "/" + name : name;
      const metadata = await lstat(join(directory, path));
      assert.ok(!metadata.isSymbolicLink());
      if (metadata.isDirectory()) {
        assert.ok(["screens", "native", "native/screens"].includes(path));
        await visit(path);
      } else {
        assert.ok(
          metadata.isFile() && allowed.has(path) && metadata.size <= 8_388_608,
        );
        const bytes = await readFile(join(directory, path));
        if (path.endsWith(".png")) {
          assert.ok(bytes.length > 24);
          assert.equal(
            bytes.subarray(0, 8).toString("hex"),
            "89504e470d0a1a0a",
          );
        }
        files.push({
          path,
          bytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        });
      }
    }
  };
  await visit("");
  assert.ok(files.length > 0 && files.length <= allowed.size);
  files.sort((a, b) => a.path.localeCompare(b.path));
  await writeFile(
    join(directory, "manifest.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        kind: "actual-Web-and-worker-closed-output",
        files,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx", mode: 0o600 },
  );
}
