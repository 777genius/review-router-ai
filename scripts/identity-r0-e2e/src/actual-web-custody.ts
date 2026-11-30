import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { required } from "./config.ts";
import { command } from "./process.ts";
import { processEnvironment } from "./actual-web-prerequisites.ts";
import {
  verifyFiles,
  type ReviewedWebSource,
  type SourceFile,
} from "./actual-web-source.ts";

const execute = promisify(execFile);
const nextPath = "apps/web/next-env.d.ts";
const productionNext =
  '/// <reference types="next" />\n/// <reference types="next/image-types/global" />\nimport "./.next/types/routes.d.ts";\nimport "./.next/types/root-params.d.ts";\n\n// NOTE: This file should not be edited\n// see https://nextjs.org/docs/app/api-reference/config/typescript for more information.\n';
const developmentNext = productionNext.replaceAll(
  ".next/types/",
  ".next/dev/types/",
);

export async function sourceAfterNext(
  root: string,
  files: readonly SourceFile[],
): Promise<readonly SourceFile[]> {
  await verifyFiles(
    root,
    files.filter((file) => file.path !== nextPath),
  );
  const bytes = await readFile(join(root, nextPath));
  assert.ok([productionNext, developmentNext].includes(bytes.toString("utf8")));
  const generated: SourceFile = {
    path: nextPath,
    mode: "100644",
    bytes: bytes.length,
    gitBlobSha: createHash("sha1")
      .update("blob " + bytes.length + "\0")
      .update(bytes)
      .digest("hex"),
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const observed = files.map((file) =>
    file.path === nextPath ? generated : file,
  );
  assert.equal(observed.filter((file) => file.path === nextPath).length, 1);
  await verifyFiles(root, observed);
  assert.equal(
    (
      await execute(
        "git",
        ["ls-files", "--others", "--exclude-standard", "-z"],
        {
          cwd: root,
          encoding: "utf8",
          timeout: 10_000,
          maxBuffer: 4_194_304,
        },
      )
    ).stdout,
    "",
  );
  return observed;
}

/** Execute the existing real Web native-profile fixture before central selection. */
export async function runNativeWebBaseline(input: {
  readonly reviewed: ReviewedWebSource;
  readonly output: string;
  readonly logs: string;
  readonly signal: AbortSignal;
}) {
  const { root, manifest } = input.reviewed;
  await verifyFiles(root, manifest.files);
  const original = await readFile(join(root, nextPath));
  const directory = join(input.output, "rr-r4-ui-native-baseline");
  let primary: { error: unknown } | undefined;
  let result:
    | { sourceCommit: string; contexts: 6; screenshots: 18; textScale: 1 }
    | undefined;
  try {
    await command(
      "pnpm",
      [
        "exec",
        "tsx",
        "scripts/provider-setup-visual/identity-connections-run.ts",
      ],
      root,
      join(input.logs, "native-web-baseline.log"),
      {
        ...processEnvironment(root),
        IDENTITY_CONNECTIONS_UI_OUTPUT: directory,
        IDENTITY_CONNECTIONS_UI_SOURCE_SHA: manifest.commit,
        IDENTITY_CONNECTIONS_UI_POSTGRES_ADMIN_URL: required(
          "AUTH_TEST_POSTGRES_ADMIN_URL",
        ),
        IDENTITY_CONNECTIONS_UI_CHROMIUM: required("RR_R0_BROWSER_EXECUTABLE"),
      },
      600_000,
      input.signal,
    );
    const report: unknown = JSON.parse(
      await readFile(join(directory, "manifest.json"), "utf8"),
    );
    assert.ok(
      report !== null &&
        typeof report === "object" &&
        "automatedInteractionPassed" in report &&
        report.automatedInteractionPassed === true &&
        "sourceSha" in report &&
        report.sourceSha === manifest.commit &&
        "owningFullMigration" in report &&
        report.owningFullMigration === "passed" &&
        "cleanupFailures" in report &&
        "observed" in report,
    );
    assert.deepEqual(report.cleanupFailures, []);
    const observed = report.observed;
    assert.ok(
      observed !== null &&
        typeof observed === "object" &&
        "cases" in observed &&
        Array.isArray(observed.cases) &&
        "shots" in observed &&
        Array.isArray(observed.shots) &&
        "textScaleChecks" in observed &&
        observed.textScaleChecks === 1 &&
        "unexpectedExternalBrowserRequests" in observed &&
        observed.unexpectedExternalBrowserRequests === 0 &&
        "browserRuntimeErrors" in observed &&
        observed.browserRuntimeErrors === 0 &&
        "controlledHomePosterRequests" in observed &&
        observed.controlledHomePosterRequests === 6 &&
        "locallyFulfilledHomePosterRequests" in observed &&
        observed.locallyFulfilledHomePosterRequests === 6,
    );
    assert.equal(observed.cases.length, 6);
    assert.equal(observed.shots.length, 18);
    const expected = ["missing", "connected", "signout-error"].flatMap(
      (state) =>
        [390, 900, 1440].flatMap((width) =>
          ["light", "dark"].map(
            (theme) => state + "-" + width + "-" + theme + ".png",
          ),
        ),
    );
    const names: string[] = [];
    for (const shot of observed.shots) {
      assert.ok(
        shot !== null &&
          typeof shot === "object" &&
          "file" in shot &&
          typeof shot.file === "string",
      );
      const name = shot.file.startsWith("screens/")
        ? shot.file.slice(8)
        : shot.file;
      assert.ok(expected.includes(name) && !names.includes(name));
      names.push(name);
      const bytes = await readFile(join(directory, "screens", name));
      assert.ok(bytes.length > 24 && bytes.length <= 8_388_608);
      assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert.equal(bytes.readUInt32BE(16), Number(name.split("-").at(-2)));
    }
    assert.deepEqual(names.sort(), expected.sort());
    await sourceAfterNext(root, manifest.files);
    result = {
      sourceCommit: manifest.commit,
      contexts: 6,
      screenshots: 18,
      textScale: 1,
    };
  } catch (error) {
    primary = { error };
  } finally {
    // The next stage pins two construction changes; generated native baseline
    // declarations are restored to the exact reviewed original first.
    const restored = await Promise.allSettled([
      writeFile(join(root, nextPath), original),
    ]);
    const failed = restored.find((entry) => entry.status === "rejected");
    if (primary === undefined && failed?.status === "rejected")
      primary = { error: failed.reason };
  }
  if (primary !== undefined) throw primary.error;
  await verifyFiles(root, manifest.files);
  assert.ok(result !== undefined);
  return result;
}
