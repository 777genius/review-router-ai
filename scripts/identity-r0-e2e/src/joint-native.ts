import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  actualHostScope,
  identityOrigin,
  identitySource,
  issuer,
  origin,
  required,
} from "./config.ts";
import { command, ready, start, type OwnedProcess } from "./process.ts";
import {
  actualWebFailure,
  assertServerNetworkQuiet,
  readServerNetworkEvidence,
} from "./actual-web-evidence.ts";
import { readOfflineCatalogReceipts } from "../../provider-setup-visual/identity-public-catalog-fixture.ts";
import { prepareActualWebEnvironment } from "./actual-web-environment.ts";
import { sourceAfterNext } from "./actual-web-custody.ts";
import {
  reviewMaterializedActualWebSource,
  sourceTree,
  verifyFiles,
} from "./actual-web-source.ts";
import { prepareJointConsumerFixture } from "./joint-consumer-fixture.ts";
import {
  jointProvider,
  selectedJointCases,
  priorActualHostCaseCount,
} from "./joint-state.ts";

async function run(): Promise<void> {
  const scope = actualHostScope(process.env.RR_R0_ACTUAL_HOST_SCOPE);
  const providerMode = jointProvider(process.env.GETTOK_NATIVE_JOINT_PROVIDER);
  const jointBrowserCases = selectedJointCases(providerMode);
  assert.equal(process.version, "v26.11.1");
  assert.equal(process.argv.length, 4);
  const manifestPath = process.argv[2];
  const manifestDigest = process.argv[3];
  assert.ok(manifestPath !== undefined && manifestDigest !== undefined);
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const fixture = join(root, "scripts/identity-r0-e2e");
  const output = join(
    root,
    providerMode === "native"
      ? "tmp/identity-joint-browser"
      : "tmp/identity-joint-" + providerMode + "-browser",
  );
  const logs = join(output, "private");
  await mkdir(output, { mode: 0o700 });
  await mkdir(logs, { mode: 0o700 });
  await mkdir(join(output, "public"), { mode: 0o700 });
  const controller = new AbortController();
  const interrupt = (): void =>
    controller.abort(new Error("joint_host_interrupted"));
  const timer = setTimeout(interrupt, 360_000);
  timer.unref();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  const signal = controller.signal;
  const cleanups: { service: string; close(): Promise<void> }[] = [];
  const cleanup: { service: string; passed: boolean }[] = [];
  let stage = "review-completed-owner";
  let failure: ReturnType<typeof actualWebFailure> | undefined;
  let source:
    | Awaited<ReturnType<typeof reviewMaterializedActualWebSource>>
    | undefined;
  let observed: Awaited<ReturnType<typeof sourceAfterNext>> | undefined;
  let authority:
    | Awaited<ReturnType<typeof prepareActualWebEnvironment>>
    | undefined;
  let brokerResult:
    | Awaited<
        ReturnType<
          Awaited<ReturnType<typeof prepareJointConsumerFixture>>["inspect"]
        >
      >
    | undefined;
  let browserResult: Record<string, unknown> | undefined;
  let nativeCase: { name: string; passed: true } | undefined;
  let runtimeLeaf: { bytes: number; sha256: string } | undefined;
  let web: OwnedProcess | undefined;
  let serverNetwork: ReturnType<typeof readServerNetworkEvidence> | undefined;
  let catalogFixture: ReturnType<typeof readOfflineCatalogReceipts> | undefined;
  try {
    const previous: unknown = JSON.parse(
      await readFile(
        join(root, "tmp/identity-actual-web/public/native-result.json"),
        "utf8",
      ),
    );
    assert.ok(
      previous !== null &&
        typeof previous === "object" &&
        "actualHost" in previous &&
        previous.actualHost === "passed" &&
        "actualHostScope" in previous &&
        previous.actualHostScope === scope &&
        "gitlabProductOAuthQualified" in previous &&
        previous.gitlabProductOAuthQualified === false &&
        "completedCases" in previous &&
        Array.isArray(previous.completedCases) &&
        previous.completedCases.length === priorActualHostCaseCount(scope) &&
        "requiredCases" in previous &&
        Array.isArray(previous.requiredCases) &&
        previous.requiredCases.length === priorActualHostCaseCount(scope) &&
        "failure" in previous &&
        previous.failure === null &&
        "source" in previous &&
        "runtimeLeaf" in previous,
    );
    assert.deepEqual(previous.completedCases, previous.requiredCases);
    source = await reviewMaterializedActualWebSource(
      manifestPath,
      manifestDigest,
    );
    observed = await sourceAfterNext(root, source.materializedFiles);
    const priorSource = previous.source;
    assert.ok(
      priorSource !== null &&
        typeof priorSource === "object" &&
        "commit" in priorSource &&
        priorSource.commit === source.manifest.commit &&
        "observedTree" in priorSource &&
        priorSource.observedTree === sourceTree(observed),
    );
    const leaf = await readFile(
      join(
        root,
        "packages/features/auth/dist/native/central-session-runtime.js",
      ),
    );
    runtimeLeaf = {
      bytes: leaf.length,
      sha256: createHash("sha256").update(leaf).digest("hex"),
    };
    assert.deepEqual(runtimeLeaf, previous.runtimeLeaf);
    const producer = await realpath(resolve(required("RR_R0_IDENTITY_ROOT")));
    const keycloak = await realpath(resolve(required("KEYCLOAK_HOME")));
    const javaHome = await realpath(resolve(required("JAVA_HOME")));
    const runtime: unknown = JSON.parse(
      await readFile(join(producer, "deploy/keycloak/runtime.json"), "utf8"),
    );
    assert.ok(
      runtime !== null &&
        typeof runtime === "object" &&
        "postgresql" in runtime,
    );
    const postgres = runtime.postgresql;
    assert.ok(
      postgres !== null &&
        typeof postgres === "object" &&
        "versionNumber" in postgres &&
        Number.isSafeInteger(Number(postgres.versionNumber)),
    );
    stage = "joint-broker";
    const broker = await prepareJointConsumerFixture(producer, signal);
    cleanups.push({ service: "joint-broker", close: () => broker.close() });
    stage = "fresh-full-schema-and-two-clients";
    authority = await prepareActualWebEnvironment({
      reviewed: source,
      producer,
      keycloak,
      javaHome,
      logs,
      signal,
      authorityPostgresVersion: String(postgres.versionNumber),
      socialProfile: providerMode === "native" ? "none" : providerMode,
      lifecycle: broker,
      jointGetTok: {
        realmClients: broker.gettokRealmClients,
        identityClients: broker.gettokIdentityClients,
      },
    });
    const environment = authority;
    cleanups.push({
      service: "authority-environment",
      close: () => environment.close(),
    });
    stage = "same-built-real-web-start";
    web = await start(
      process.execPath,
      [
        "--import",
        join(
          root,
          "scripts/provider-setup-visual/identity-connections-network.ts",
        ),
        join(root, "node_modules/next/dist/bin/next"),
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        "18184",
      ],
      join(root, "apps/web"),
      join(logs, "joint-web.log"),
      environment.environment,
      "next",
    );
    const webOwner = web;
    cleanups.push({
      service: "actual-Web-process",
      close: () => webOwner.stop(),
    });
    await ready(origin + "/api/auth/providers", webOwner, signal);
    stage = "joint-server-network-ready";
    assertServerNetworkQuiet(environment.networkLog);
    stage = "actual-gettok-test-and-one-browser";
    const gettokRoot = await realpath(
      resolve(required("GETTOK_NATIVE_REPOSITORY")),
    );
    const binary = await realpath(resolve(required("GETTOK_JOINT_BINARY")));
    const go = await realpath(resolve(required("GETTOK_NATIVE_GO")));
    const binaryBytes = await readFile(binary);
    assert.ok((await lstat(binary)).isFile() && binaryBytes.length > 0);
    assert.equal(
      createHash("sha256").update(binaryBytes).digest("hex"),
      required("GETTOK_JOINT_BINARY_SHA256"),
    );
    const tsx: unknown = JSON.parse(
      await readFile(join(fixture, "node_modules/tsx/package.json"), "utf8"),
    );
    assert.ok(
      tsx !== null &&
        typeof tsx === "object" &&
        "version" in tsx &&
        tsx.version === "4.23.1",
    );
    const publicLoader = import.meta.resolve("tsx");
    assert.equal(new URL(publicLoader).protocol, "file:");
    const childEnvironment: NodeJS.ProcessEnv = {
      ...environment.environment,
      ...broker.workerEnvironment,
      ...broker.gettokEnvironment,
      RR_R0_IDENTITY_ROOT: producer,
      RR_R0_IDENTITY_DATABASE_URL: required("RR_R0_IDENTITY_DATABASE_URL"),
      RR_R0_USER_PASSWORD: environment.password,
      RR_R0_BROWSER_EXECUTABLE: required("RR_R0_BROWSER_EXECUTABLE"),
      RR_JOINT_OUTPUT: output,
      IDENTITY_TEST_ISSUER: issuer,
      GETTOK_NATIVE_IDENTITY_URL: identityOrigin,
      GETTOK_NATIVE_DATABASE_URL: required("GETTOK_NATIVE_DATABASE_URL"),
      GETTOK_NATIVE_JOINT_PROVIDER:
        providerMode === "native" ? "" : providerMode,
      GETTOK_NATIVE_JOINT_BROWSER_COMMAND: JSON.stringify([
        process.execPath,
        "--import",
        publicLoader,
        join(fixture, "src/joint-browser.ts"),
      ]),
      GOTOOLCHAIN: "local",
      GOWORK: "off",
      GOMAXPROCS: "2",
      GOFLAGS: "-mod=readonly",
    };
    const raw = await command(
      go,
      [
        "tool",
        "test2json",
        "-t",
        "-p",
        "gettok-joint",
        binary,
        "-test.v=test2json",
        "-test.run=^TestCentralJointBrowserSSO$",
        "-test.count=1",
        "-test.timeout=120s",
      ],
      join(gettokRoot, "backend"),
      join(logs, "gettok-joint-private.jsonl"),
      childEnvironment,
      135_000,
      signal,
    );
    const testEvents = raw
      .split("\n")
      .filter(Boolean)
      .map((line): Record<string, unknown> => {
        const value: unknown = JSON.parse(line);
        assert.ok(
          value !== null && typeof value === "object" && !Array.isArray(value),
        );
        return value as Record<string, unknown>;
      });
    assert.ok(testEvents.length > 0 && testEvents.length <= 256);
    assert.ok(
      testEvents.every(
        (entry) =>
          entry.Package === "gettok-joint" &&
          !["skip", "fail"].includes(String(entry.Action)),
      ),
    );
    assert.deepEqual(
      testEvents
        .filter((entry) => entry.Action === "run")
        .map((entry) => entry.Test),
      ["TestCentralJointBrowserSSO"],
    );
    assert.deepEqual(
      testEvents
        .filter((entry) => entry.Action === "pass" && entry.Test !== undefined)
        .map((entry) => entry.Test),
      ["TestCentralJointBrowserSSO"],
    );
    assert.equal(
      testEvents.filter(
        (entry) => entry.Action === "pass" && entry.Test === undefined,
      ).length,
      1,
    );
    assert.equal(
      testEvents.filter(
        (entry) =>
          typeof entry.Output === "string" &&
          entry.Output.trim().endsWith('{"nativeGetTokJointBrowser":"passed"}'),
      ).length,
      1,
    );
    nativeCase = { name: "TestCentralJointBrowserSSO", passed: true };
    const value: unknown = JSON.parse(
      await readFile(join(output, "public/browser-result.json"), "utf8"),
    );
    assert.ok(
      value !== null && typeof value === "object" && !Array.isArray(value),
    );
    browserResult = value as Record<string, unknown>;
    assert.equal(browserResult.jointBrowser, "passed");
    assert.deepEqual(browserResult.requiredCases, jointBrowserCases);
    assert.deepEqual(browserResult.completedCases, jointBrowserCases);
    assert.equal(browserResult.providerMode, providerMode);
    assert.equal(
      browserResult.credentialEntries,
      providerMode === "native" ? 1 : 0,
    );
    assert.equal(
      browserResult.brokerAuthentications,
      providerMode === "native" ? 0 : 1,
    );
    assert.equal(
      browserResult.brokerCallbacks,
      providerMode === "native" ? 0 : 1,
    );
    if (providerMode === "github") {
      const witness = environment.social.inspect().github;
      assert.ok(witness !== undefined);
      assert.deepEqual(witness, {
        authorizations: 1,
        tokens: 1,
        profiles: 1,
        emails: 1,
      });
    } else if (providerMode === "google") {
      const witness = environment.social.inspect().google;
      assert.ok(witness !== undefined);
      assert.equal(witness.authorizations, 1);
      assert.equal(witness.tokens, 1);
      assert.equal(witness.profiles, 1);
      assert.equal(witness.emails, 0);
      assert.ok(
        typeof witness.jwks === "number" &&
          Number.isSafeInteger(witness.jwks) &&
          witness.jwks >= 1,
      );
    }
    assert.equal(browserResult.oneBrowserContext, true);
    assert.equal(browserResult.failure, null);
    stage = "broker-drained";
    brokerResult = await broker.inspect();
    assert.equal(brokerResult.length, 2);
    for (const report of brokerResult) {
      assert.equal(report.pending, 0);
      assert.equal(report.ackPending, 0);
      assert.ok(report.deliveries >= 2);
    }
    stage = "joint-server-network-final";
    assertServerNetworkQuiet(environment.networkLog);
    environment.assertRunning();
    assert.equal(webOwner.child.exitCode, null);
    assert.equal(webOwner.child.signalCode, null);
  } catch (error) {
    failure = actualWebFailure(stage, error);
  } finally {
    for (const owner of [...cleanups].reverse()) {
      const results = await Promise.allSettled([owner.close()]);
      const outcome = results[0];
      cleanup.push({
        service: owner.service,
        passed: outcome?.status === "fulfilled",
      });
      if (outcome?.status === "rejected")
        failure ??= actualWebFailure("joint-cleanup", outcome.reason);
    }
    if (authority !== undefined) {
      try {
        serverNetwork = readServerNetworkEvidence(authority.networkLog);
        catalogFixture = readOfflineCatalogReceipts(
          authority.catalogFixtureLog,
        );
        assertServerNetworkQuiet(authority.networkLog);
      } catch (error) {
        failure ??= actualWebFailure("joint-server-network-shutdown", error);
      }
    }
    clearTimeout(timer);
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  }
  try {
    assert.ok(source !== undefined && observed !== undefined);
    await verifyFiles(root, observed);
    assert.deepEqual(
      await sourceAfterNext(root, source.materializedFiles),
      observed,
    );
  } catch (error) {
    failure ??= actualWebFailure("joint-source-custody", error);
  }
  if (signal.aborted)
    failure ??= { stage: "joint-interrupted", errorClass: "Error" };
  const passed =
    failure === undefined &&
    nativeCase !== undefined &&
    browserResult !== undefined &&
    brokerResult !== undefined &&
    cleanup.every((item) => item.passed) &&
    serverNetwork?.attempts === 0;
  await writeFile(
    join(output, "public/native-result.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        jointQualification: passed ? "passed" : "failed",
        consumerCommit: source?.manifest.commit ?? null,
        gettokCommit: required("GETTOK_NATIVE_REVISION"),
        identityCommit: identitySource,
        actualWebNodeEnvironment: "test",
        actualHostScope: scope,
        providerMode,
        socialBrokerWitnesses: authority?.social.inspect() ?? null,
        previousActualHostCases: priorActualHostCaseCount(scope),
        requiredCases: jointBrowserCases,
        completedCases: browserResult?.completedCases ?? [],
        nativeGetTokCase: nativeCase ?? null,
        broker: brokerResult ?? null,
        source:
          source === undefined || observed === undefined
            ? null
            : {
                originalTree: source.manifest.tree,
                observedTree: sourceTree(observed),
                fileCount: source.manifest.files.length,
                manifestSha256: source.manifestDigest,
              },
        runtimeLeaf: runtimeLeaf ?? null,
        migrations: authority?.migrations ?? null,
        cleanup,
        serverNetwork: serverNetwork ?? null,
        catalogFixture: catalogFixture ?? null,
        authorityShutdown: authority?.shutdown ?? [],
        failure: failure ?? null,
        publicArtifact: "fixed-json-and-four-PNGs-only",
        productionActivation: false,
        externalSocialBrokersQualified: false,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  assert.ok(passed, "joint_host_qualification_failed");
}

try {
  await run();
} catch {
  process.stderr.write('{"jointHost":"failed","rawErrorRetained":false}\n');
  process.exitCode = 1;
}
