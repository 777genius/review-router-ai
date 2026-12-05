import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  actualHostConstructions,
  sourceTree,
  verifyFiles,
  type ReviewedSource,
  type SourceFile,
} from "./src/actual-web-source.ts";
import { sourceAfterNext } from "./src/actual-web-custody.ts";
import {
  capturePhase,
  type CapturedPhase,
} from "./src/actual-host-ci-process.ts";
import { runJointCi } from "./src/joint-ci.ts";
import { actualHostScope } from "./src/config.ts";
import { priorActualHostCaseCount } from "./src/joint-state.ts";
import { readActualWebReleaseRoleReceipt } from "./src/actual-web-prerequisites.ts";
import { disposableReleaseMigrationRoleCleanupSql } from "../self-hosted-e2e/disposable-release-role-fixture.mjs";

const scope = actualHostScope(process.env.RR_R0_ACTUAL_HOST_SCOPE);
const identityContractsIntegrity =
  "sha512-JGDFRrHW/DZCPQONogmpLXD3x/sw9vSCTFxRksBRUTIa6OA4kmBx6OK4hvIOoEwjyMlqH1LSd2qYtgomVMg3YA==";
const identityContractsArchiveSha256 =
  "8b0e129f6e72940930949031ddd85f00d8cc1284980b67031b748c597fcb421b";
const execute = promisify(execFile);
const root = await realpath(
  resolve(dirname(fileURLToPath(import.meta.url)), "../.."),
);
const fixture = join(root, "scripts/identity-r0-e2e");
const producer = await realpath(resolve(required("RR_R0_IDENTITY_ROOT")));
const artifact = join(required("RUNNER_TEMP"), "rr-actual-host-artifact");
const temporary = join(required("RUNNER_TEMP"), "rr-actual-host-private");
const releaseRoleReceipt = join(temporary, "disposable-release-role.json");
await mkdir(artifact, { mode: 0o700 });
await mkdir(temporary, { mode: 0o700 });
const consumerPnpm = required("RR_R0_CONSUMER_PNPM");
const producerPnpm = required("RR_R0_IDENTITY_PNPM");
const consumerEnvironment: NodeJS.ProcessEnv = {
  ...process.env,
  RR_R0_RELEASE_ROLE_RECEIPT: releaseRoleReceipt,
  AUTH_TEST_POSTGRES_ADMIN_URL:
    "postgres://postgres:postgres@127.0.0.1:5433/postgres",
  PATH: dirname(consumerPnpm) + ":" + (process.env.PATH ?? ""),
};
const producerEnvironment: NodeJS.ProcessEnv = {
  ...process.env,
  PATH: dirname(producerPnpm) + ":" + (process.env.PATH ?? ""),
};
const phases: CapturedPhase[] = [];
const databaseEvidence: unknown[] = [];
let stage = "source-custody";
let failure: { stage: string; errorClass: string } | null = null;
let reviewed: ReviewedSource | undefined;
let authority: ReviewedSource | undefined;
let nativeResult: Record<string, unknown> | undefined;
let identityContractsLink: string | undefined;
let identityContractsResolution:
  | { readonly source: string; readonly version: string; readonly integrity: string }
  | undefined;
let workerCompositionEvidence:
  | { readonly path: string; readonly bytes: number; readonly sha256: string }
  | undefined;
let lifecyclePostgres: Record<string, unknown> | undefined;
let jointResult: Record<string, unknown> | undefined;
let disposalEligible = false;
let sourcePassed = false;
let databasePassed = false;

function required(name: string): string {
  const value = process.env[name];
  assert.ok(value !== undefined && value !== "");
  return value;
}
function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
function blob(bytes: Uint8Array): string {
  return createHash("sha1")
    .update("blob " + bytes.length + "\0")
    .update(bytes)
    .digest("hex");
}
function record(value: unknown): Record<string, unknown> {
  assert.ok(
    value !== null && typeof value === "object" && !Array.isArray(value),
  );
  return value as Record<string, unknown>;
}
async function json(path: string, value: unknown): Promise<void> {
  const bytes = Buffer.from(JSON.stringify(value, null, 2) + "\n");
  assert.ok(bytes.length <= 8_388_608);
  await writeFile(path, bytes, { mode: 0o600 });
}
async function git(
  directory: string,
  args: readonly string[],
): Promise<string> {
  return (
    await execute("git", [...args], {
      cwd: directory,
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 8_388_608,
    })
  ).stdout;
}
async function snapshot(
  directory: string,
  commit: string,
): Promise<ReviewedSource> {
  assert.match(commit, /^[a-f0-9]{40}$/u);
  assert.equal((await git(directory, ["rev-parse", "HEAD"])).trim(), commit);
  assert.equal(await git(directory, ["status", "--porcelain"]), "");
  const files: SourceFile[] = [];
  for (const entry of (await git(directory, ["ls-tree", "-rz", "HEAD"]))
    .split("\0")
    .filter(Boolean)) {
    const match = /^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/u.exec(entry);
    assert.ok(match?.[1] && match[2] && match[3]);
    const bytes = await readFile(join(directory, match[3]));
    assert.equal(blob(bytes), match[2]);
    files.push({
      path: match[3],
      mode: match[1] === "100755" ? "100755" : "100644",
      gitBlobSha: match[2],
      sha256: sha256(bytes),
      bytes: bytes.length,
    });
  }
  const tree = (await git(directory, ["rev-parse", "HEAD^{tree}"])).trim();
  assert.equal(sourceTree(files), tree);
  await verifyFiles(directory, files);
  return { schemaVersion: 1, commit, tree, files };
}
async function phase(
  name: string,
  executable: string,
  args: readonly string[],
  directory: string,
  budgetMs = 180_000,
  environment: NodeJS.ProcessEnv = consumerEnvironment,
  privateOutput = false,
): Promise<string> {
  stage = name;
  const result = await capturePhase({
    name,
    executable,
    args,
    cwd: directory,
    budgetMs,
    environment,
    privateOutput,
  });
  phases.push(result.phase);
  await json(join(artifact, "native-phases.json"), { phases });
  assert.equal(result.phase.exitCode, 0);
  assert.equal(result.phase.signalCode, null);
  assert.ok(result.phase.captureComplete && result.phase.groupDrained);
  assert.ok(
    !result.phase.timedOut &&
      !result.phase.overflow &&
      !result.phase.forcedKill &&
      !result.phase.unexpectedDescendants,
  );
  return result.output;
}
async function sql(
  name: string,
  container: string,
  statement: string,
): Promise<string> {
  assert.match(container, /^[a-f0-9]{12,64}$/u);
  return (
    await phase(
      name,
      "docker",
      [
        "exec",
        container,
        "psql",
        "--no-psqlrc",
        "-U",
        "postgres",
        "-d",
        "postgres",
        "-v",
        "ON_ERROR_STOP=1",
        "-At",
        "-c",
        statement,
      ],
      root,
      30_000,
    )
  ).trim();
}
const consumerContainer = required("CONSUMER_POSTGRES_CONTAINER");
const producerContainer = required("PRODUCER_POSTGRES_CONTAINER");
const databaseNamesSql =
  "SELECT coalesce(json_agg(datname ORDER BY datname),'[]'::json) FROM pg_database";
const basicDatabases = ["postgres", "template0", "template1"];
const webCases = [
  "authorization-query-owned",
  "public-csrf-required",
  "authorization-form-cannot-override",
  "nonce-rejected",
  "state-rejected",
  "pkce-downgrade-rejected",
  "ordinary-unbound-refused",
  "callback-commit-failure-rolls-back",
  "explicit-new-local-owner",
  "actual-route-rsc-and-dashboard",
  "existing-bound-owner-retained",
  "callback-state-one-use",
  "local-denial-after-membership-wait",
  "adapter-session-read-failure-withholds-cookie",
  "adapter-delete-failure-withholds-cookie",
  "central-consent-and-real-logout",
  "original-session-expiry",
  "process-restart-loses-live-proof",
  "fresh-admission-after-restart",
];
const socialBrokerCases = [
  "github-explicit-new-owner-through-built-in-broker",
  "github-existing-bound-owner-retained-no-scm-grant",
  "gitlab-explicit-new-owner-through-built-in-broker",
  "gitlab-existing-bound-owner-retained-no-scm-grant",
  "google-explicit-new-owner-through-built-in-broker",
  "google-existing-bound-owner-retained-no-scm-grant",
];
const lifecycleCases = [
  "actual-worker-attached-status-ack",
  "lifecycle-apply-before-ack",
  "suspended-web-denied-before-original-deadline",
  "unacknowledged-commit-redelivered",
  "completed-replay-no-extra-status",
  "active-reconciliation-preserves-revocation",
  "reordered-delivery-preserves-floor",
];
const expectedCases = [
  "native-Web-original-JWT-and-SCM-baseline",
  ...webCases,
  ...lifecycleCases,
  "legacy-native-owner-proof",
  "legacy-owner-adopted-with-assets",
  "adopted-owner-returning-central-login",
];
assert.equal(expectedCases.length, priorActualHostCaseCount(scope));
assert.equal(new Set(expectedCases).size, priorActualHostCaseCount(scope));
const lifecyclePostgresPath =
  "packages/features/auth/src/tests/prisma-central-lifecycle-store.postgres.test.ts";
const lifecyclePostgresCases = [
  "ordinary central lifecycle persistence on PostgreSQL retains prebinding denial across a new store and requires status apply before first admission",
  "ordinary central lifecycle persistence on PostgreSQL does not let even a higher positive admission discharge a pending floor",
  "ordinary central lifecycle persistence on PostgreSQL requires the immutable configured consumer for admission and delivery reuse",
  "ordinary central lifecycle persistence on PostgreSQL idempotently replays the full event and rejects cross-account event-id reuse",
  "ordinary central lifecycle persistence on PostgreSQL accepts reordered recipient delivery without regressing its durable floor",
  "ordinary central lifecycle persistence on PostgreSQL rejects contradictory counters at one account revision without another receipt",
  "ordinary central lifecycle persistence on PostgreSQL rechecks a delayed status against the newer account floor",
  "ordinary central lifecycle persistence on PostgreSQL clears pending denial with compatible ACTIVE facts without renewing original session deadlines",
  "ordinary central lifecycle persistence on PostgreSQL never restores an old issued epoch or attachment after suspension and reactivation",
  "ordinary central lifecycle persistence on PostgreSQL ordinary CLOSED denies without fabricating or blocking the original terminal receipt",
  "ordinary central lifecycle persistence on PostgreSQL checks the original guard after an actual account lock wait despite mutated caller fields",
  "ordinary central lifecycle persistence on PostgreSQL expires the original status budget during a real PostgreSQL account lock wait",
  "ordinary central lifecycle persistence on PostgreSQL copies status scalars and cutoff dates before awaiting the account lock",
  "ordinary central lifecycle persistence on PostgreSQL rolls back status and local revocation if the final receipt update fails",
  "ordinary central lifecycle persistence on PostgreSQL enforces immutable receipt scope and a nondeleting monotonic floor in PostgreSQL",
];
try {
  assert.equal(process.version, "v26.11.1");
  assert.equal(process.platform, "linux");
  reviewed = await snapshot(root, required("SOURCE_REVISION"));
  authority = await snapshot(producer, required("PRODUCER_REVISION"));
  assert.equal(authority.commit, "6727046d621e409317a2a488fbe29d32684840a3");
  const listed = required("FIXTURE_PATHS").split("\n").filter(Boolean).sort();
  assert.equal(new Set(listed).size, listed.length);
  const fixturePrefixes = [
    "scripts/identity-r0-e2e/",
    "integrations/identity/",
  ];
  const productionSources = new Set([
    "pnpm-lock.yaml",
    "packages/features/auth/package.json",
    "packages/features/auth/tsconfig.json",
    "packages/features/auth/tsconfig.build.json",
    "packages/features/auth/src/central-session.ts",
    "packages/features/auth/src/tests/central-adoption.postgres.test.ts",
    "packages/features/auth/src/infrastructure/identity/closure.ts",
    "packages/features/auth/src/infrastructure/identity/configuration.ts",
    "packages/features/auth/src/infrastructure/identity/delivery.ts",
    "packages/features/auth/src/infrastructure/identity/http.ts",
    "packages/features/auth/src/infrastructure/identity/index.ts",
    "packages/features/auth/src/infrastructure/identity/lifecycle.ts",
    "packages/features/auth/src/infrastructure/identity/session.ts",
    "packages/features/auth/src/infrastructure/identity/wire.ts",
    "apps/web/next.config.ts",
    "apps/web/src/auth/central-production-composition.ts",
    "apps/web/src/auth/central-production-composition.test.ts",
    "apps/web/src/auth/central-adoption-browser.test.ts",
    "apps/web/src/auth/central-auth-deployment.ts",
    "apps/worker/src/worker-identity-production.ts",
    "apps/worker/src/worker-identity-production.test.ts",
    "apps/worker/src/worker-identity-deployment.ts",
    "apps/worker/src/worker-identity-central-deployment.ts",
  ]);
  const nativePaths = new Set([
    "scripts/identity-r0-e2e/pnpm-lock.yaml",
    "scripts/identity-r0-e2e/next-env.d.ts",
    "scripts/identity-r0-e2e/tsconfig.tsbuildinfo",
  ]);
  const fixtureListed = listed.filter((path) =>
    fixturePrefixes.some((prefix) => path.startsWith(prefix)),
  );
  assert.deepEqual(
    reviewed.files
      .filter(
        (file) =>
          fixturePrefixes.some((prefix) => file.path.startsWith(prefix)) &&
          !nativePaths.has(file.path),
      )
      .map((file) => file.path)
      .sort(),
    fixtureListed,
  );
  assert.deepEqual(
    listed.filter((path) => !fixtureListed.includes(path)).sort(),
    [...productionSources].sort(),
  );
  for (const path of productionSources)
    assert.ok(reviewed.files.some((file) => file.path === path), path);
  await json(join(artifact, "source-before.json"), {
    consumer: reviewed,
    producer: authority,
  });
  const manifest = join(temporary, "reviewed-full-source.json");
  await json(manifest, reviewed);
  const manifestDigest = sha256(await readFile(manifest));
  const consumerVersion = await phase(
    "consumer-pnpm-version",
    consumerPnpm,
    ["--version"],
    root,
    30_000,
  );
  assert.equal(consumerVersion.trim(), "11.28.7");
  assert.equal(
    (
      await phase(
        "producer-pnpm-version",
        producerPnpm,
        ["--version"],
        producer,
        30_000,
        producerEnvironment,
      )
    ).trim(),
    "11.20.0",
  );
  for (const name of [
    "SUBSCRIPTION_RUNTIME_DEPLOY_KEY_B64",
    "GIT_SSH_COMMAND",
    "GIT_SSH_VARIANT",
  ])
    assert.equal(process.env[name] ?? "", "");
  const initialConsumer: unknown = JSON.parse(
    await sql("consumer-before", consumerContainer, databaseNamesSql),
  );
  const initialProducer: unknown = JSON.parse(
    await sql("producer-before", producerContainer, databaseNamesSql),
  );
  assert.deepEqual(
    initialConsumer,
    [...basicDatabases, "review_router_identity_r0_test"].sort(),
  );
  assert.deepEqual(
    initialProducer,
    [...basicDatabases, "identity_test"].sort(),
  );
  databaseEvidence.push({
    phase: "before",
    consumer: initialConsumer,
    producer: initialProducer,
  });
  disposalEligible = true;
  assert.equal(
    await sql(
      "consumer-release-role-before",
      consumerContainer,
      "SELECT count(*) FROM pg_roles WHERE rolname IN " +
        "('reviewrouter_release_schema_owner','reviewrouter_release_migration')",
    ),
    "0",
  );
  await phase(
    "producer-install",
    producerPnpm,
    ["install", "--frozen-lockfile", "--ignore-scripts"],
    producer,
    600_000,
    producerEnvironment,
  );
  await phase(
    "producer-build-and-pack",
    process.execPath,
    ["scripts/identity-r0-e2e/prepare-contracts.ts"],
    root,
    900_000,
    producerEnvironment,
  );
  await phase(
    "native-compiler-install",
    consumerPnpm,
    ["install", "--ignore-workspace", "--frozen-lockfile", "--ignore-scripts"],
    join(root, "scripts/local-checks/native"),
  );
  await phase(
    "workspace-frozen-install",
    consumerPnpm,
    ["install", "--filter", "@reviewrouter/web...", "--filter", "@reviewrouter/worker...", "--frozen-lockfile", "--ignore-scripts"],
    root,
    900_000,
  );
  {
    const tarball = join(root, "tmp/identity-r0/identity-contracts.tgz");
    const tarballMetadata = await lstat(tarball);
    assert.ok(tarballMetadata.isFile() && !tarballMetadata.isSymbolicLink());
    const tarballBytes = await readFile(tarball);
    const actualIntegrity =
      "sha512-" + createHash("sha512").update(tarballBytes).digest("base64");
    assert.equal(sha256(tarballBytes), identityContractsArchiveSha256);
    assert.equal(actualIntegrity, identityContractsIntegrity);
    const consumerLock = await readFile(join(root, "pnpm-lock.yaml"), "utf8");
    assert.ok(consumerLock.includes("integrity: " + identityContractsIntegrity));
    const authPackage = record(
      JSON.parse(
        await readFile(join(root, "packages/features/auth/package.json"), "utf8"),
      ),
    );
    assert.equal(
      record(authPackage.optionalDependencies)["@agent-teams/identity-contracts"],
      "0.1.0",
    );
    const provenance = record(
      JSON.parse(
        await readFile(
          join(root, "tmp/identity-r0/contracts-provenance.json"),
          "utf8",
        ),
      ),
    );
    assert.deepEqual(Object.keys(provenance).sort(), [
      "identityCommit",
      "operation",
      "qualification",
      "sha256",
      "sourceInputs",
    ]);
    assert.equal(provenance.identityCommit, authority?.commit);
    assert.equal(provenance.sha256, identityContractsArchiveSha256);
    assert.equal(
      provenance.operation,
      "producer-declared-native-build-and-pnpm-pack",
    );
    assert.equal(
      provenance.qualification,
      "materialized-test-candidate-not-published-sdk",
    );
    assert.ok(Array.isArray(provenance.sourceInputs));
    const extracted = join(temporary, "identity-contracts-candidate");
    await mkdir(extracted, { recursive: true });
    await phase(
      "identity-contracts-candidate-extract",
      "tar",
      ["-xzf", tarball, "-C", extracted],
      root,
      30_000,
    );
    const candidatePackage = join(extracted, "package");
    const candidateManifest = record(
      JSON.parse(
        await readFile(join(candidatePackage, "package.json"), "utf8"),
      ),
    );
    assert.equal(candidateManifest.name, "@agent-teams/identity-contracts");
    assert.equal(candidateManifest.version, "0.1.0");
    // Install the exact verified candidate archive into an isolated package
    // root first. Node resolves dependencies from the package's real path, not
    // from the workspace symlink that points at it.
    const candidateInstall = join(temporary, "identity-contracts-install");
    await mkdir(candidateInstall, { recursive: true });
    await phase(
      "identity-contracts-candidate-install",
      "npm",
      [
        "install",
        "--prefix",
        candidateInstall,
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        tarball,
      ],
      root,
      180_000,
    );
    const installedPackage = join(
      candidateInstall,
      "node_modules/@agent-teams/identity-contracts",
    );
    const installedManifest = record(
      JSON.parse(
        await readFile(join(installedPackage, "package.json"), "utf8"),
      ),
    );
    assert.equal(installedManifest.name, "@agent-teams/identity-contracts");
    assert.equal(installedManifest.version, "0.1.0");
    const installedDependencies = record(installedManifest.dependencies);
    assert.equal(installedDependencies["@bufbuild/protobuf"], "2.17.0");
    const installedProtobuf = record(
      JSON.parse(
        await readFile(
          join(candidateInstall, "node_modules/@bufbuild/protobuf/package.json"),
          "utf8",
        ),
      ),
    );
    assert.equal(installedProtobuf.version, "2.17.0");
    const protobufIntegrity =
      "sha512-hcPkSz6D7MiTU/5VBBhK+kxaYDoOdQ6yJRFJ3kS8Nydp+VZXfg1vrpABKPNod8bXMufsVCmiUJVIKFzCzta4uw==";
    assert.ok(consumerLock.includes("integrity: " + protobufIntegrity));
    const candidateLock = record(
      JSON.parse(
        await readFile(join(candidateInstall, "package-lock.json"), "utf8"),
      ),
    );
    const candidateLockPackages = record(candidateLock.packages);
    const installedProtobufLock = record(
      candidateLockPackages["node_modules/@bufbuild/protobuf"],
    );
    assert.equal(installedProtobufLock.version, "2.17.0");
    assert.equal(installedProtobufLock.integrity, protobufIntegrity);
    const target = join(
      root,
      "packages/features/auth/node_modules/@agent-teams/identity-contracts",
    );
    // Always bind the workspace build to the exact source-built candidate
    // tarball and its installed dependency graph. A same-version registry
    // install is not accepted as byte identity.
    await rm(target, { recursive: true, force: true });
    await mkdir(dirname(target), { recursive: true });
    await symlink(installedPackage, target, "dir");
    assert.equal(await realpath(target), await realpath(installedPackage));
    identityContractsLink = target;
    identityContractsResolution = {
      source: "local-test-candidate-tarball",
      version: "0.1.0",
      integrity:
        identityContractsIntegrity,
    };
  }
  await phase(
    "accounts-reference-frozen-install",
    consumerPnpm,
    ["install", "--ignore-scripts", "--frozen-lockfile"],
    join(root, "scripts/accounts-reference-e2e"),
    600_000,
  );
  await phase(
    "subscription-runtime-prepare",
    consumerPnpm,
    ["subscription-runtime:prepare"],
    root,
    600_000,
  );
  await phase(
    "protocol-bootstrap",
    consumerPnpm,
    ["protocol:bootstrap"],
    root,
    180_000,
  );
  await phase(
    "prisma-native-engines",
    consumerPnpm,
    ["rebuild", "@prisma/engines", "prisma", "esbuild"],
    root,
  );
  await phase(
    "prisma-offline-generation",
    consumerPnpm,
    ["run", "db:generate:offline"],
    root,
  );
  // The production Webpack resolver selects workspace production exports.
  // Build the same dependency graph as the owning Turbo build, without
  // building the Web host before the reviewed TEST composition is selected.
  await phase(
    "web-production-dependencies-build",
    consumerPnpm,
    ["exec", "turbo", "run", "build", "--filter=@reviewrouter/web^..."],
    root,
    900_000,
  );
  // Compile the worker-owned composition after its auth adapter dependencies.
  // The actual worker harness later loads this exact dist module under Node's
  // production export condition while substituting only controlled peers.
  await phase(
    "worker-production-composition-build",
    consumerPnpm,
    ["exec", "turbo", "run", "build", "--filter=@reviewrouter/worker..."],
    root,
    900_000,
  );
  const workerComposition = join(
    root,
    "apps/worker/dist/worker-identity-production.js",
  );
  assert.ok((await lstat(workerComposition)).isFile());
  for (const path of [
    "packages/ui/dist/index.js",
    "packages/features/auth/dist/native/central-session-runtime.js",
    "packages/features/review-statistics/dist/index.js",
    "packages/features/review-history/dist/index.js",
    "packages/features/hosted-account-pool/dist/index.js",
  ])
    assert.ok((await lstat(join(root, path))).isFile());
  await phase(
    "public-dist-esm-imports",
    process.execPath,
    ["scripts/rewrite-dist-esm-imports.mjs"],
    root,
    60_000,
  );
  assert.ok((await lstat(workerComposition)).isFile());
  const workerCompositionBytes = await readFile(workerComposition);
  workerCompositionEvidence = {
    path: "apps/worker/dist/worker-identity-production.js",
    bytes: workerCompositionBytes.length,
    sha256: sha256(workerCompositionBytes),
  };
  await phase(
    "worker-production-composition-import",
    process.execPath,
    [
      "--conditions=production",
      "--input-type=module",
      "-e",
      "const m = await import('./apps/worker/dist/worker-identity-production.js'); if (typeof m.createProductionWorkerIdentityLifecycle !== 'function') throw new Error('compiled_worker_identity_factory_missing');",
    ],
    root,
    30_000,
  );
  await phase(
    "fixture-frozen-install",
    consumerPnpm,
    ["install", "--ignore-workspace", "--ignore-scripts", "--frozen-lockfile"],
    fixture,
    600_000,
  );
  await phase(
    "web-typegen",
    consumerPnpm,
    ["--filter", "@reviewrouter/web", "exec", "next", "typegen"],
    root,
  );
  const generatedBefore = await sourceAfterNext(root, reviewed.files);
  await json(join(artifact, "typegen-source.json"), {
    tree: sourceTree(generatedBefore),
    files: generatedBefore,
  });
  for (const [name, path] of [
    ["owning-tooling-strict-before", "tsconfig.tooling.json"],
    ["owning-web-strict-before", "apps/web/tsconfig.json"],
    ["owning-worker-strict-before", "apps/worker/tsconfig.json"],
  ]) {
    assert.ok(name !== undefined && path !== undefined);
    await phase(
      name,
      process.execPath,
      [
        "scripts/local-checks/compiler-cli.ts",
        "--native",
        "--noEmit",
        "-p",
        path,
      ],
      root,
    );
  }
  await phase("fixture-strict-before", consumerPnpm, ["run", "check"], fixture);
  await phase(
    "identity-integration-http",
    consumerPnpm,
    ["run", "test:integration"],
    fixture,
  );
  await runLifecyclePostgres();
  // next typegen is a separately observed native output; the runner starts from
  // the exact checked-in tree before it selects the two construction modules.
  await writeFile(
    join(root, "apps/web/next-env.d.ts"),
    await execute("git", ["show", "HEAD:apps/web/next-env.d.ts"], {
      cwd: root,
      encoding: "buffer",
    }).then((result) => result.stdout),
  );
  await verifyFiles(root, reviewed.files);
  await phase(
    "chromium-install",
    process.execPath,
    [
      "node_modules/playwright-core/cli.js",
      "install",
      "--with-deps",
      "chromium",
    ],
    fixture,
    600_000,
  );
  const executable = (
    await phase(
      "chromium-path",
      process.execPath,
      [
        "--input-type=module",
        "-e",
        "import { chromium } from 'playwright-core'; process.stdout.write(chromium.executablePath())",
      ],
      fixture,
      30_000,
    )
  ).trim();
  assert.equal(await realpath(executable), executable);
  assert.ok((await lstat(executable)).isFile());
  await sql(
    "keycloak-database",
    producerContainer,
    "CREATE DATABASE keycloak_identity_r0_test",
  );
  await phase(
    "actual-web-and-worker",
    consumerPnpm,
    ["run", "e2e:actual-web", manifest, manifestDigest],
    fixture,
    1_500_000,
    {
      ...consumerEnvironment,
      RR_R0_BROWSER_EXECUTABLE: executable,
      AUTH_TEST_POSTGRES_ADMIN_URL:
        "postgres://postgres:postgres@127.0.0.1:5433/postgres",
    },
    true,
  );
  nativeResult = record(
    JSON.parse(
      await readFile(
        join(root, "tmp/identity-actual-web/public/native-result.json"),
        "utf8",
      ),
    ),
  );
  assert.equal(nativeResult.actualHost, "passed");
  assert.equal(nativeResult.actualHostScope, scope);
  assert.deepEqual(nativeResult.requiredCases, expectedCases);
  assert.deepEqual(nativeResult.completedCases, expectedCases);
  assert.equal(nativeResult.actualWebNodeEnvironment, "test");
  assert.equal(nativeResult.nativeBaselineNodeEnvironment, "development");
  assert.equal(nativeResult.productionActivation, false);
  assert.equal(nativeResult.externalSocialBrokersQualified, false);
  assert.equal(nativeResult.failure, null);
  assert.equal(nativeResult.gitlab, null);
  assert.equal(nativeResult.gitlabFixture, null);
  assert.equal(nativeResult.gitlabProductOAuthQualified, false);
  const social = record(nativeResult.socialBrokers);
  assert.deepEqual(social.requiredCases, socialBrokerCases);
  assert.deepEqual(social.completedCases, socialBrokerCases);
  assert.equal(social.nativeKeycloakBrokers, true);
  assert.equal(social.externalProviderAcceptance, false);
  const witnesses = record(social.providerWitnesses);
  for (const alias of ["github", "gitlab", "google"]) {
    const witness = record(witnesses[alias]);
    assert.equal(witness.authorizations, 2);
    assert.equal(witness.tokens, 2);
    assert.equal(witness.profiles, 2);
    if (alias === "github") assert.equal(witness.emails, 2);
    if (alias === "google") {
      assert.equal(witness.emails, 0);
      assert.ok(
        typeof witness.jwks === "number" &&
          Number.isSafeInteger(witness.jwks) &&
          witness.jwks >= 1,
      );
    }
  }
  const worker = record(nativeResult.worker);
  assert.deepEqual(worker.cases, lifecycleCases);
  assert.deepEqual(worker.counts, {
    statusRequest: 3,
    ackWithheld: 1,
    ackConfirmed: 5,
    brokerDeliveryAttempts: 6,
  });
  assert.equal(worker.originalSessionFactsUnchanged, true);
  const workerBrowser = record(nativeResult.workerBrowser);
  assert.equal(workerBrowser.unexpectedExternalRequests, 0);
  assert.equal(workerBrowser.runtimeErrors, 0);
  assert.equal(
    workerBrowser.controlledPosterRequests,
    workerBrowser.fulfilledPosterRequests,
  );
  jointResult = await runJointCi({
    root,
    fixture,
    artifact,
    temporary,
    producerContainer,
    consumerContainer,
    consumerEnvironment,
    consumerPnpm,
    manifest,
    manifestDigest,
    browserExecutable: executable,
    phase,
    sql,
    snapshot,
    git,
    json,
  });
  await phase("fixture-strict-after", consumerPnpm, ["run", "check"], fixture);
  for (const [name, path] of [
    ["owning-tooling-strict-after", "tsconfig.tooling.json"],
    ["owning-web-strict-after", "apps/web/tsconfig.json"],
    ["owning-worker-strict-after", "apps/worker/tsconfig.json"],
  ]) {
    assert.ok(name !== undefined && path !== undefined);
    await phase(
      name,
      process.execPath,
      [
        "scripts/local-checks/compiler-cli.ts",
        "--native",
        "--noEmit",
        "-p",
        path,
      ],
      root,
    );
  }
} catch (error) {
  failure = {
    stage,
    errorClass:
      error instanceof Error && error.name === "AssertionError"
        ? "AssertionError"
        : "Error",
  };
} finally {
  try {
    assert.ok(reviewed !== undefined && authority !== undefined);
    const expected = reviewed.files.map((file) => {
      const construction = actualHostConstructions.find(
        (value) => value.path === file.path,
      );
      if (construction === undefined) return file;
      const bytes = Buffer.from(construction.source);
      return {
        ...file,
        gitBlobSha: blob(bytes),
        sha256: sha256(bytes),
        bytes: bytes.length,
      };
    });
    const constructionStates = await Promise.all(
      actualHostConstructions.map(async (construction) => {
        const bytes = await readFile(join(root, construction.path));
        const original = reviewed?.files.find(
          (file) => file.path === construction.path,
        );
        assert.ok(
          original !== undefined &&
            original.sha256 === construction.originalSha256,
        );
        const current = sha256(bytes);
        if (current === original.sha256) return "original";
        assert.equal(current, sha256(Buffer.from(construction.source)));
        return "selected";
      }),
    );
    assert.equal(new Set(constructionStates).size, 1);
    if (failure === null)
      assert.ok(constructionStates.every((value) => value === "selected"));
    const current = await sourceAfterNext(
      root,
      constructionStates[0] === "selected" ? expected : reviewed.files,
    );
    await verifyFiles(producer, authority.files);
    assert.equal(
      (await git(producer, ["rev-parse", "HEAD"])).trim(),
      authority.commit,
    );
    assert.equal(await git(producer, ["status", "--porcelain"]), "");
    await json(join(artifact, "source-after.json"), {
      consumer: {
        commit: reviewed.commit,
        tree: sourceTree(current),
        files: current,
      },
      producer: authority,
    });
    sourcePassed = true;
  } catch {
    failure ??= { stage: "source-custody-after", errorClass: "Error" };
  }
  try {
    assert.ok(disposalEligible);
    for (const [role, container, names] of [
      ["consumer", consumerContainer, ["review_router_identity_r0_test"]],
      [
        "producer",
        producerContainer,
        ["identity_test", "keycloak_identity_r0_test", "gettok_identity_test"],
      ],
    ] as const) {
      const before: unknown = JSON.parse(
        await sql(role + "-cleanup-census", container, databaseNamesSql),
      );
      assert.ok(
        Array.isArray(before) &&
          before.every(
            (name: unknown) =>
              typeof name === "string" &&
              [...basicDatabases, ...names].includes(name),
          ),
      );
      const clients = await sql(
        role + "-cleanup-clients",
        container,
        "SELECT count(*) FROM pg_stat_activity WHERE datname IN (" +
          names.map((name) => "'" + name + "'").join(",") +
          ") AND pid<>pg_backend_pid()",
      );
      assert.equal(clients, "0");
      for (const name of names)
        if (before.includes(name))
          await sql(
            role + "-drop-" + name.replaceAll("_", "-"),
            container,
            "DROP DATABASE " + name,
          );
      const after: unknown = JSON.parse(
        await sql(role + "-after", container, databaseNamesSql),
      );
      assert.deepEqual(after, basicDatabases);
      databaseEvidence.push({ phase: "disposed", role, before, after });
    }
    const releaseRole = await readActualWebReleaseRoleReceipt(
      releaseRoleReceipt,
      required("SOURCE_REVISION"),
    ).catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT")
        return undefined;
      throw error;
    });
    if (failure === null) assert.ok(releaseRole !== undefined);
    if (releaseRole !== undefined) {
      assert.equal(
        await sql(
          "consumer-release-owner-identity",
          consumerContainer,
          "SELECT oid::text FROM pg_roles " +
            "WHERE rolname='reviewrouter_release_schema_owner'",
        ),
        releaseRole.schemaOwnerOid,
      );
      await sql(
        "consumer-release-role-disposal",
        consumerContainer,
        disposableReleaseMigrationRoleCleanupSql(releaseRole.roleOid),
      );
      await rm(releaseRoleReceipt);
    }
    assert.equal(
      await sql(
        "consumer-release-role-after",
        consumerContainer,
        "SELECT count(*) FROM pg_roles " +
          "WHERE rolname='reviewrouter_release_migration'",
      ),
      "0",
    );
    databaseEvidence.push({
      phase: "release-role-disposed",
      receipt: releaseRole ?? null,
      passed: true,
    });
    databasePassed = true;
  } catch {
    failure ??= { stage: "database-disposal", errorClass: "Error" };
  }
  if (identityContractsLink !== undefined) {
    try {
      await rm(identityContractsLink, { force: true });
    } catch {
      failure ??= { stage: "identity-contracts-link-cleanup", errorClass: "Error" };
    }
  }
}
await json(join(artifact, "database-census.json"), {
  passed: databasePassed,
  observations: databaseEvidence,
});
await json(join(artifact, "native-results.json"), {
  schemaVersion: 1,
  qualification:
    failure === null &&
    sourcePassed &&
    databasePassed &&
    jointResult !== undefined
      ? "passed"
      : "failed",
  actualHostScope: scope,
  sourceCommit: reviewed?.commit ?? null,
  identityCommit: authority?.commit ?? null,
  run: {
    repository: required("GITHUB_REPOSITORY"),
    commit: required("GITHUB_SHA"),
    runId: required("GITHUB_RUN_ID"),
    attempt: required("GITHUB_RUN_ATTEMPT"),
  },
  fullSourceCustody: sourcePassed,
  databaseDisposal: databasePassed,
  requiredCases: expectedCases,
  actualHost: nativeResult ?? null,
  failure,
  ordinaryLifecyclePostgres: lifecyclePostgres ?? null,
  identityContractsResolution: identityContractsResolution ?? null,
  workerComposition: workerCompositionEvidence ?? null,
  gitlabProductPostgres: null,
  jointConsumers: jointResult ?? null,
  priorR3Qualification: "separate-needs-native-job",
  localMode:
    "NODE_ENV=test; real apps/web webpack build/start; existing native baseline development",
});
await copyRuntimeArtifact();
await seal();
if (
  failure !== null ||
  !sourcePassed ||
  !databasePassed ||
  jointResult === undefined
)
  process.exitCode = 1;

async function runLifecyclePostgres(): Promise<void> {
  const target = join(temporary, "ordinary-lifecycle-postgres-private.json");
  const source = reviewed?.files.find(
    (file) => file.path === lifecyclePostgresPath,
  );
  assert.ok(source !== undefined);
  const expectedDatabases = [
    ...basicDatabases,
    "review_router_identity_r0_test",
  ].sort();
  const before: unknown = JSON.parse(
    await sql("lifecycle-postgres-before", consumerContainer, databaseNamesSql),
  );
  assert.deepEqual(before, expectedDatabases);
  databaseEvidence.push({
    phase: "lifecycle-postgres-before",
    consumer: before,
  });
  const summary: Record<string, unknown> = {
    schemaVersion: 1,
    qualification: "not-qualified",
    path: lifecyclePostgresPath,
    sourceBlobSha: source.gitBlobSha,
    expectedCases: lifecyclePostgresCases,
    rawReport: null,
    reportCounts: null,
    cases: [],
    databaseRestored: false,
  };
  let operationFailure: unknown;
  try {
    await phase(
      "ordinary-lifecycle-postgres",
      consumerPnpm,
      [
        "exec",
        "vitest",
        "run",
        lifecyclePostgresPath,
        "--reporter=json",
        "--outputFile=" + target,
      ],
      root,
      180_000,
      {
        ...consumerEnvironment,
        AUTH_TEST_POSTGRES_ADMIN_URL:
          "postgres://postgres:postgres@127.0.0.1:5433/postgres",
      },
      true,
    );
  } catch (error) {
    operationFailure = error;
  }
  try {
    assert.equal(await realpath(target), target);
    const metadata = await lstat(target);
    assert.ok(
      metadata.isFile() && metadata.size > 0 && metadata.size <= 4_194_304,
    );
    const bytes = await readFile(target);
    assert.equal(bytes.length, metadata.size);
    summary.rawReport = { bytes: bytes.length, sha256: sha256(bytes) };
    const report = record(JSON.parse(bytes.toString("utf8")));
    assert.ok(
      Array.isArray(report.testResults) && report.testResults.length === 1,
    );
    const suite = record(report.testResults[0]);
    assert.ok(
      typeof suite.name === "string" &&
        resolve(suite.name) === join(root, lifecyclePostgresPath),
    );
    assert.ok(
      Array.isArray(suite.assertionResults) &&
        suite.assertionResults.length === lifecyclePostgresCases.length,
    );
    const statuses = new Map<string, string>();
    for (const item of suite.assertionResults) {
      const test = record(item);
      assert.ok(
        typeof test.fullName === "string" &&
          lifecyclePostgresCases.includes(test.fullName),
      );
      assert.ok(!statuses.has(test.fullName));
      assert.ok(
        typeof test.status === "string" &&
          ["passed", "failed", "skipped", "pending", "todo"].includes(
            test.status,
          ),
      );
      statuses.set(test.fullName, test.status);
    }
    assert.deepEqual(
      [...statuses.keys()].sort(),
      [...lifecyclePostgresCases].sort(),
    );
    summary.cases = lifecyclePostgresCases.map((name) => ({
      name,
      status: statuses.get(name),
    }));
    const counts = {
      total: report.numTotalTests,
      passed: report.numPassedTests,
      failed: report.numFailedTests,
      pending: report.numPendingTests,
      todo: report.numTodoTests ?? 0,
    };
    assert.ok(
      Object.values(counts).every(
        (count) =>
          typeof count === "number" &&
          Number.isSafeInteger(count) &&
          count >= 0 &&
          count <= 9_999_999,
      ),
    );
    summary.reportCounts = counts;
    assert.deepEqual(counts, {
      total: 15,
      passed: 15,
      failed: 0,
      pending: 0,
      todo: 0,
    });
    assert.equal(report.success, true);
    assert.equal(report.numFailedTestSuites, 0);
    assert.equal(suite.status, "passed");
    assert.ok([...statuses.values()].every((status) => status === "passed"));
  } catch (error) {
    operationFailure ??= error;
  }
  try {
    const after: unknown = JSON.parse(
      await sql(
        "lifecycle-postgres-after",
        consumerContainer,
        databaseNamesSql,
      ),
    );
    assert.deepEqual(after, before);
    databaseEvidence.push({
      phase: "lifecycle-postgres-after",
      consumer: after,
    });
    summary.databaseRestored = true;
  } catch (error) {
    operationFailure ??= error;
  }
  if (operationFailure === undefined) summary.qualification = "passed";
  lifecyclePostgres = summary;
  await json(join(artifact, "ordinary-lifecycle-postgres.json"), summary);
  if (operationFailure !== undefined) {
    stage = "ordinary-lifecycle-postgres";
    throw operationFailure;
  }
}

async function copyRuntimeArtifact(): Promise<void> {
  const source = join(root, "tmp/identity-actual-web/public");
  let manifest: Record<string, unknown>;
  try {
    manifest = record(
      JSON.parse(await readFile(join(source, "manifest.json"), "utf8")),
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return;
    throw error;
  }
  assert.equal(manifest.kind, "actual-Web-and-worker-closed-output");
  assert.ok(Array.isArray(manifest.files));
  const names = new Set([
    "source-inputs.json",
    "source-after.json",
    "native-result.json",
    ...[
      "central-connections",
      "central-dashboard",
      "central-home",
      "restart-denied",
      "adoption-native-proof",
      "adoption-connected",
      "social-signin-390-light",
      "social-signin-390-dark",
      "social-signin-1440-light",
      "social-signin-1440-dark",
    ].map((name) => "screens/" + name + ".png"),
    ...[
      "manifest.json",
      "browser-progress.json",
      "source-before.json",
      "source-after.json",
      "next-env.d.ts",
    ].map((name) => "native/" + name),
    ...["missing", "connected", "signout-error"].flatMap((state) =>
      [390, 900, 1440].flatMap((width) =>
        ["light", "dark"].map(
          (theme) =>
            "native/screens/" + state + "-" + width + "-" + theme + ".png",
        ),
      ),
    ),
  ]);
  const seen = new Set<string>();
  await mkdir(join(artifact, "runtime"), { mode: 0o700 });
  for (const entry of manifest.files) {
    const file = record(entry);
    assert.deepEqual(Object.keys(file).sort(), ["bytes", "path", "sha256"]);
    assert.ok(
      typeof file.path === "string" &&
        names.has(file.path) &&
        !seen.has(file.path),
    );
    seen.add(file.path);
    assert.ok(
      typeof file.bytes === "number" &&
        Number.isSafeInteger(file.bytes) &&
        file.bytes >= 0 &&
        file.bytes <= 8_388_608,
    );
    assert.ok(
      typeof file.sha256 === "string" && /^[a-f0-9]{64}$/u.test(file.sha256),
    );
    const input = join(source, file.path);
    assert.equal(await realpath(input), input);
    assert.ok((await lstat(input)).isFile());
    const bytes = await readFile(input);
    assert.equal(bytes.length, file.bytes);
    assert.equal(sha256(bytes), file.sha256);
    const target = join(artifact, "runtime", file.path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await copyFile(input, target);
  }
  if (failure === null) {
    for (const name of [
      "source-inputs.json",
      "source-after.json",
      "native-result.json",
      ...[...names].filter((value) => value.endsWith(".png")),
    ])
      assert.ok(seen.has(name));
  }
  await copyFile(
    join(source, "manifest.json"),
    join(artifact, "runtime/manifest.json"),
  );
}
async function seal(): Promise<void> {
  const files: { path: string; bytes: number; sha256: string }[] = [];
  const visit = async (relative: string): Promise<void> => {
    for (const name of await readdir(join(artifact, relative))) {
      const path = relative ? relative + "/" + name : name;
      const full = join(artifact, path);
      assert.equal(await realpath(full), full);
      const metadata = await lstat(full);
      if (metadata.isDirectory()) await visit(path);
      else {
        assert.ok(metadata.isFile() && metadata.size <= 8_388_608);
        const bytes = await readFile(full);
        files.push({ path, bytes: bytes.length, sha256: sha256(bytes) });
      }
    }
  };
  await visit("");
  files.sort((a, b) => a.path.localeCompare(b.path));
  await json(join(artifact, "manifest.json"), {
    schemaVersion: 1,
    kind: "actual-host-native-CI-closed-output",
    files,
    complete:
      failure === null &&
      sourcePassed &&
      databasePassed &&
      jointResult !== undefined,
  });
}
