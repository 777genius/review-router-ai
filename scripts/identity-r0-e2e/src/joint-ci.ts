import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  sourceTree,
  verifyFiles,
  type ReviewedSource,
} from "./actual-web-source.ts";
import { jointBrowserCases, priorActualHostCaseCount } from "./joint-state.ts";
import { actualHostScope } from "./config.ts";

type Phase = (
  name: string,
  executable: string,
  args: readonly string[],
  directory: string,
  budgetMs?: number,
  environment?: NodeJS.ProcessEnv,
  privateOutput?: boolean,
) => Promise<string>;
type Sql = (
  name: string,
  container: string,
  statement: string,
) => Promise<string>;

export interface JointCiInput {
  readonly root: string;
  readonly fixture: string;
  readonly artifact: string;
  readonly temporary: string;
  readonly producerContainer: string;
  readonly consumerContainer: string;
  readonly consumerEnvironment: NodeJS.ProcessEnv;
  readonly consumerPnpm: string;
  readonly manifest: string;
  readonly manifestDigest: string;
  readonly browserExecutable: string;
  readonly phase: Phase;
  readonly sql: Sql;
  readonly snapshot: (
    directory: string,
    commit: string,
  ) => Promise<ReviewedSource>;
  readonly git: (directory: string, args: readonly string[]) => Promise<string>;
  readonly json: (path: string, value: unknown) => Promise<void>;
}

function required(name: string): string {
  const value = process.env[name];
  assert.ok(value !== undefined && value !== "");
  return value;
}
function record(value: unknown): Record<string, unknown> {
  assert.ok(
    value !== null && typeof value === "object" && !Array.isArray(value),
  );
  return value as Record<string, unknown>;
}
const databaseNamesSql =
  "SELECT coalesce(json_agg(datname ORDER BY datname),'[]'::json) FROM pg_database";
const basics = ["postgres", "template0", "template1"];

/** Reset only the three isolated databases after the preceding actual-host owners stop. */
async function resetForJoint(input: JointCiInput): Promise<void> {
  for (const [role, container, names] of [
    ["consumer", input.consumerContainer, ["review_router_identity_r0_test"]],
    [
      "producer",
      input.producerContainer,
      ["identity_test", "keycloak_identity_r0_test"],
    ],
  ] as const) {
    const before: unknown = JSON.parse(
      await input.sql("joint-" + role + "-before", container, databaseNamesSql),
    );
    assert.deepEqual(before, [...basics, ...names].sort());
    assert.equal(
      await input.sql(
        "joint-" + role + "-clients",
        container,
        "SELECT count(*) FROM pg_stat_activity WHERE datname IN (" +
          names.map((name) => "'" + name + "'").join(",") +
          ") AND pid<>pg_backend_pid()",
      ),
      "0",
    );
    for (const name of names) {
      await input.sql(
        "joint-drop-" + name.replaceAll("_", "-"),
        container,
        "DROP DATABASE " + name,
      );
      await input.sql(
        "joint-create-" + name.replaceAll("_", "-"),
        container,
        "CREATE DATABASE " + name,
      );
    }
  }
  await input.sql(
    "joint-gettok-database",
    input.producerContainer,
    "CREATE DATABASE gettok_identity_test",
  );
}

/**
 * Build GetTok with its own toolchain, then run the shared browser only after
 * the preceding real Web/worker result has passed. Full source and cleanup
 * remain required even when a native child or browser assertion fails.
 */
export async function runJointCi(
  input: JointCiInput,
): Promise<Record<string, unknown>> {
  const scope = actualHostScope(process.env.RR_R0_ACTUAL_HOST_SCOPE);
  const gettok = await realpath(resolve(required("GETTOK_NATIVE_REPOSITORY")));
  const revision = required("GETTOK_NATIVE_REVISION");
  assert.match(revision, /^[a-f0-9]{40}$/u);
  const node = await realpath(resolve(required("GETTOK_NATIVE_NODE")));
  const go = await realpath(resolve(required("GETTOK_NATIVE_GO")));
  const pnpm = await realpath(resolve(required("GETTOK_NATIVE_PNPM")));
  const environment: NodeJS.ProcessEnv = {
    ...input.consumerEnvironment,
    PATH: [
      dirname(node),
      dirname(pnpm),
      dirname(go),
      process.env.PATH ?? "",
    ].join(":"),
    GOTOOLCHAIN: "local",
    GOWORK: "off",
    GOMAXPROCS: "2",
    GOFLAGS: "-mod=readonly",
  };
  let source: ReviewedSource | undefined;
  let primary: { error: unknown } | undefined;
  let result: Record<string, unknown> | undefined;
  let sourcePassed = false;
  let databasePassed = false;
  try {
    source = await input.snapshot(gettok, revision);
    await input.json(
      join(input.artifact, "joint-gettok-source-before.json"),
      source,
    );
    assert.equal(
      (
        await input.phase(
          "joint-gettok-node-version",
          node,
          ["--version"],
          gettok,
          30_000,
          environment,
        )
      ).trim(),
      "v26.12.1",
    );
    assert.equal(
      (
        await input.phase(
          "joint-gettok-pnpm-version",
          pnpm,
          ["--version"],
          gettok,
          30_000,
          environment,
        )
      ).trim(),
      "12.9.1",
    );
    assert.equal(
      (
        await input.phase(
          "joint-gettok-go-version",
          go,
          ["version"],
          gettok,
          30_000,
          environment,
        )
      ).trim(),
      "go version go1.27.4 linux/amd64",
    );
    const frontend = record(
      JSON.parse(await readFile(join(gettok, "frontend/package.json"), "utf8")),
    );
    assert.equal(frontend.packageManager, "pnpm@12.9.1");
    assert.equal(record(frontend.devDependencies).typescript, "6.0.3");
    assert.equal(
      (await readFile(join(gettok, ".node-version"), "utf8")).trim(),
      "26.12.1",
    );
    await input.phase(
      "joint-gettok-frontend-install",
      pnpm,
      ["--dir", "frontend", "install", "--frozen-lockfile"],
      gettok,
      600_000,
      environment,
    );
    await input.phase(
      "joint-gettok-build-frontend",
      "make",
      ["build-frontend"],
      gettok,
      600_000,
      environment,
    );
    const embedded = join(gettok, "backend/internal/web/dist/index.html");
    assert.ok(
      (await lstat(embedded)).isFile() && (await readFile(embedded)).length > 0,
    );
    const binary = join(input.temporary, "gettok-joint.test");
    await input.phase(
      "joint-gettok-native-compile",
      go,
      [
        "test",
        "-tags=integration,native_identity,embed",
        "-c",
        "-o",
        binary,
        "./internal/app",
      ],
      join(gettok, "backend"),
      600_000,
      environment,
    );
    const bytes = await readFile(binary);
    assert.ok(bytes.length > 0);
    await verifyFiles(gettok, source.files);
    assert.equal(await input.git(gettok, ["status", "--porcelain"]), "");
    await resetForJoint(input);
    await input.phase(
      "joint-real-consumer-browser",
      input.consumerPnpm,
      [
        "exec",
        "node",
        "--import",
        "tsx",
        "src/joint-native.ts",
        input.manifest,
        input.manifestDigest,
      ],
      input.fixture,
      390_000,
      {
        ...input.consumerEnvironment,
        RR_R0_BROWSER_EXECUTABLE: input.browserExecutable,
        GETTOK_NATIVE_REPOSITORY: gettok,
        GETTOK_NATIVE_REVISION: revision,
        GETTOK_NATIVE_GO: go,
        GETTOK_JOINT_BINARY: binary,
        GETTOK_JOINT_BINARY_SHA256: createHash("sha256")
          .update(bytes)
          .digest("hex"),
        GETTOK_NATIVE_DATABASE_URL:
          "postgres://postgres:postgres@127.0.0.1:5432/gettok_identity_test?sslmode=disable",
      },
      true,
    );
    result = record(
      JSON.parse(
        await readFile(
          join(
            input.root,
            "tmp/identity-joint-browser/public/native-result.json",
          ),
          "utf8",
        ),
      ),
    );
    assert.equal(result.jointQualification, "passed");
    assert.equal(result.gettokCommit, revision);
    assert.deepEqual(result.requiredCases, jointBrowserCases);
    assert.deepEqual(result.completedCases, jointBrowserCases);
    assert.equal(result.actualHostScope, scope);
    assert.equal(
      result.previousActualHostCases,
      priorActualHostCaseCount(scope),
    );
    assert.equal(result.actualWebNodeEnvironment, "test");
    assert.equal(result.productionActivation, false);
    assert.equal(result.externalSocialBrokersQualified, false);
    assert.equal(result.failure, null);
    assert.deepEqual(result.nativeGetTokCase, {
      name: "TestCentralJointBrowserSSO",
      passed: true,
    });
  } catch (error) {
    primary = { error };
  } finally {
    try {
      assert.ok(source !== undefined);
      await verifyFiles(gettok, source.files);
      assert.equal(
        (await input.git(gettok, ["rev-parse", "HEAD"])).trim(),
        source.commit,
      );
      assert.equal(await input.git(gettok, ["status", "--porcelain"]), "");
      assert.equal(sourceTree(source.files), source.tree);
      await input.json(
        join(input.artifact, "joint-gettok-source-after.json"),
        source,
      );
      sourcePassed = true;
    } catch (error) {
      primary ??= { error };
    }
    try {
      const names: unknown = JSON.parse(
        await input.sql(
          "joint-after-database-census",
          input.producerContainer,
          databaseNamesSql,
        ),
      );
      // The actual Go owner must already have dropped its one random database.
      // A leftover database is evidence of failed cleanup, never a broad prefix drop.
      assert.deepEqual(
        names,
        [
          ...basics,
          "gettok_identity_test",
          "identity_test",
          "keycloak_identity_r0_test",
        ].sort(),
      );
      assert.equal(
        await input.sql(
          "joint-gettok-clients",
          input.producerContainer,
          "SELECT count(*) FROM pg_stat_activity WHERE datname='gettok_identity_test' AND pid<>pg_backend_pid()",
        ),
        "0",
      );
      databasePassed = true;
    } catch (error) {
      primary ??= { error };
    }
    try {
      await copyJointOutput(input, primary === undefined);
    } catch (error) {
      primary ??= { error };
    }
    await input.json(join(input.artifact, "joint-qualification.json"), {
      schemaVersion: 1,
      qualification:
        primary === undefined && sourcePassed && databasePassed
          ? "passed"
          : "failed",
      gettokCommit: revision,
      fullGetTokSourceCustody: sourcePassed,
      gettokOwnedDatabaseDisposed: databasePassed,
      runtime: result ?? null,
      toolchains: {
        reviewRouterNode: "26.11.1",
        gettokNode: "26.12.1",
        gettokPnpm: "12.9.1",
        gettokGo: "1.27.4",
      },
      actualHostScope: scope,
      priorActualHostCases: priorActualHostCaseCount(scope),
      jointCases: jointBrowserCases,
      browserOwner: "ReviewRouter playwright-core@1.64.1 Chromium; one context",
      actualRuntimeLogs: "private; omitted from artifact",
    });
  }
  if (primary !== undefined) throw primary.error;
  assert.ok(result !== undefined && sourcePassed && databasePassed);
  return result;
}

async function copyJointOutput(
  input: JointCiInput,
  passed: boolean,
): Promise<void> {
  const source = join(input.root, "tmp/identity-joint-browser/public");
  const names = new Set([
    "browser-result.json",
    "native-result.json",
    ...[
      "reviewrouter-admitted",
      "gettok-admitted",
      "reviewrouter-denied",
      "gettok-denied",
    ].map((name) => "screens/" + name + ".png"),
  ]);
  const files: { path: string; bytes: number; sha256: string }[] = [];
  try {
    for (const entry of await readdir(source, {
      recursive: true,
      withFileTypes: true,
    })) {
      const path = join(entry.parentPath, entry.name);
      const relative = path.slice(source.length + 1);
      assert.equal(await realpath(path), path);
      if (entry.isDirectory()) {
        assert.equal(relative, "screens");
        continue;
      }
      assert.ok(entry.isFile() && names.has(relative));
      const bytes = await readFile(path);
      assert.ok(bytes.length > 0 && bytes.length <= 8_388_608);
      if (relative.endsWith(".png")) {
        assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
        assert.equal(bytes.readUInt32BE(16), 1440);
      }
      const target = join(input.artifact, "joint", relative);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await copyFile(path, target);
      files.push({
        path: relative,
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
    }
  } catch (error) {
    if (
      !(
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT" &&
        !passed
      )
    )
      throw error;
  }
  if (passed)
    assert.deepEqual(files.map((file) => file.path).sort(), [...names].sort());
  await mkdir(join(input.artifact, "joint"), { recursive: true, mode: 0o700 });
  await input.json(join(input.artifact, "joint/manifest.json"), {
    schemaVersion: 1,
    kind: "joint-two-real-consumer-browser",
    files: files.sort((a, b) => a.path.localeCompare(b.path)),
    complete: passed,
  });
}
