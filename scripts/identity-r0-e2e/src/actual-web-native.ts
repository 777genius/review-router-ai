import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright-core";
import { actualHostScope, origin, required, identitySource } from "./config.ts";
import { command, ready, start, type OwnedProcess } from "./process.ts";
import { session, token, missingEmail } from "./browser.ts";
import {
  reviewActualWebSource,
  materializeActualWebSource,
  sourceTree,
  verifyFiles,
  type MaterializedWebSource,
  type SourceFile,
} from "./actual-web-source.ts";
import {
  verifyActualWebPrerequisites,
  processEnvironment,
} from "./actual-web-prerequisites.ts";
import { runNativeWebBaseline, sourceAfterNext } from "./actual-web-custody.ts";
import { prepareActualWebEnvironment } from "./actual-web-environment.ts";
import { actualWebCases, exerciseActualWeb } from "./actual-web-browser.ts";
import {
  actualWebAdoptionCases,
  exerciseActualWebAdoption,
} from "./actual-web-adoption-browser.ts";
import { exerciseSocialBrokers } from "./actual-web-social-browser.ts";
import {
  openActualWebContext,
  type ActualWebContext,
} from "./actual-web-context.ts";
import { loginThroughUi, readActualSession } from "./actual-web-protocol.ts";
import {
  ordinaryLifecycleCases,
  prepareOrdinaryLifecycleFixture,
  type OrdinaryLifecycleFixture,
  type OrdinaryLifecycleExerciseResult,
} from "./lifecycle-fixture.ts";
import {
  actualWebFailure,
  assertServerNetworkQuiet,
  readServerNetworkEvidence,
  sealActualWebArtifact,
} from "./actual-web-evidence.ts";
import { readOfflineCatalogReceipts } from "../../provider-setup-visual/identity-public-catalog-fixture.ts";

async function run(): Promise<void> {
  const scope = actualHostScope(process.env.RR_R0_ACTUAL_HOST_SCOPE);
  const fixture = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const root = resolve(fixture, "../..");
  assert.equal(process.argv.length, 4);
  const manifestPath = process.argv[2];
  const manifestDigest = process.argv[3];
  assert.ok(manifestPath !== undefined && manifestDigest !== undefined);
  const output = join(root, "tmp/identity-actual-web");
  await mkdir(output, { mode: 0o700 });
  const logs = join(output, "private");
  await mkdir(logs, { mode: 0o700 });
  const screens = join(output, "public/screens");
  await mkdir(screens, { recursive: true, mode: 0o700 });
  const signalOwner = new AbortController();
  const interrupt = (): void =>
    signalOwner.abort(new Error("actual_web_interrupted"));
  // Bound the owned Identity exercise; central session deadlines stay 20s.
  const timeout = setTimeout(interrupt, 1_200_000);
  timeout.unref();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  const signal = signalOwner.signal;
  const cleanups: { name: string; close(): Promise<void> }[] = [];
  const cleanup: {
    service: string;
    passed: boolean;
    failure?: ReturnType<typeof actualWebFailure>;
  }[] = [];
  const completed: string[] = [];
  let stage = "source-review";
  let failure: unknown;
  let browser: Browser | undefined;
  let web: OwnedProcess | undefined;
  let worker: OwnedProcess | undefined;
  let source: MaterializedWebSource | undefined;
  let finalFiles: readonly SourceFile[] | undefined;
  let baseline: Awaited<ReturnType<typeof runNativeWebBaseline>> | undefined;
  let environment:
    | Awaited<ReturnType<typeof prepareActualWebEnvironment>>
    | undefined;
  let lifecycle: OrdinaryLifecycleFixture | undefined;
  let webObservations:
    | Awaited<ReturnType<typeof exerciseActualWeb>>
    | undefined;
  let workerEvidence: OrdinaryLifecycleExerciseResult | undefined;
  let socialEvidence:
    | Awaited<ReturnType<typeof exerciseSocialBrokers>>
    | undefined;
  let workerBrowser: ReturnType<ActualWebContext["observations"]> | undefined;
  let runtimeLeaf: { bytes: number; sha256: string } | undefined;
  let serverNetwork: ReturnType<typeof readServerNetworkEvidence> | undefined;
  let catalogFixture: ReturnType<typeof readOfflineCatalogReceipts> | undefined;
  const previousPassword = process.env.RR_R0_USER_PASSWORD;
  const checkNetwork = (checkpoint: string): void => {
    if (environment === undefined) return;
    const previous = stage;
    stage = checkpoint;
    assertServerNetworkQuiet(environment.networkLog);
    stage = previous;
  };
  const complete = (name: string): void => {
    assert.ok(!completed.includes(name));
    checkNetwork("server-network-after-" + name);
    if (name === "actual-route-rsc-and-dashboard") {
      assert.ok(environment !== undefined);
      const receipts = readOfflineCatalogReceipts(
        environment.catalogFixtureLog,
      );
      assert.ok(receipts["models-dev"] > 0 && receipts.openrouter > 0);
    }
    completed.push(name);
    process.stdout.write(
      JSON.stringify({ actualHostCase: name, result: "passed" }) + "\n",
    );
  };
  try {
    const reviewed = await reviewActualWebSource(manifestPath, manifestDigest);
    const producer = resolve(required("RR_R0_IDENTITY_ROOT"));
    const keycloak = resolve(required("KEYCLOAK_HOME"));
    const javaHome = resolve(required("JAVA_HOME"));
    stage = "native-prerequisites";
    const versions = await verifyActualWebPrerequisites({
      root,
      fixture,
      producer,
      keycloak,
      javaHome,
      logs,
      signal,
    });
    stage = "auth-native-build";
    await command(
      "pnpm",
      ["--filter", "@reviewrouter/features-auth", "build"],
      root,
      join(logs, "auth-native-build.log"),
      processEnvironment(root),
      180_000,
      signal,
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
    assert.ok(runtimeLeaf.bytes > 0 && runtimeLeaf.bytes < 65_536);
    stage = "native-Web-baseline";
    baseline = await runNativeWebBaseline({
      reviewed,
      output: logs,
      logs,
      signal,
    });
    complete("native-Web-original-JWT-and-SCM-baseline");

    stage = "lifecycle-fixture";
    lifecycle = await prepareOrdinaryLifecycleFixture({
      root,
      producer,
      logs,
      signal,
    });
    const lifecycleOwner = lifecycle;
    cleanups.push({
      name: "lifecycle-fixture",
      close: () => lifecycleOwner.close(),
    });
    stage = "full-schema-and-authority";
    environment = await prepareActualWebEnvironment({
      reviewed,
      producer,
      keycloak,
      javaHome,
      logs,
      signal,
      lifecycle,
      authorityPostgresVersion: versions.authorityPostgresVersion,
      socialProfile: "github-gitlab-google",
      adoption: true,
    });
    const authorityOwner = environment;
    cleanups.push({
      name: "authority-environment",
      close: () => authorityOwner.close(),
    });
    process.env.RR_R0_USER_PASSWORD = environment.password;
    const webEnvironment = environment.environment;
    stage = "two-host-materialization";
    source = await materializeActualWebSource(reviewed);
    stage = "actual-Web-owning-build";
    await command(
      "pnpm",
      ["--filter", "@reviewrouter/web", "run", "build", "--webpack"],
      root,
      join(logs, "actual-web-build.log"),
      webEnvironment,
      600_000,
      signal,
    );
    finalFiles = await sourceAfterNext(root, source.materializedFiles);
    const launchWeb = (log: string) =>
      start(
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
        join(logs, log),
        webEnvironment,
        "next",
      );
    stage = "actual-Web-start";
    web = await launchWeb("actual-web.log");
    cleanups.push({
      name: "actual-Web-process",
      close: async () => {
        if (web !== undefined) {
          const current = web;
          web = undefined;
          await current.stop();
        }
      },
    });
    await ready(origin + "/api/auth/providers", web, signal);
    checkNetwork("server-network-ready");
    browser = await chromium.launch({
      executablePath: required("RR_R0_BROWSER_EXECUTABLE"),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
    });
    const browserOwner = browser;
    cleanups.push({ name: "Chromium", close: () => browserOwner.close() });
    stage = "actual-Web-cases";
    webObservations = await exerciseActualWeb({
      browser,
      database: environment.database,
      authorityDatabase: environment.authorityDatabase,
      screens,
      signal,
      complete,
      async restart() {
        assert.ok(web !== undefined && web.child.pid !== undefined);
        const prior = web;
        const pid = prior.child.pid;
        await prior.stop();
        web = undefined;
        cleanup.push({ service: "actual-Web-before-restart", passed: true });
        web = await launchWeb("actual-web-restarted.log");
        assert.notEqual(web.child.pid, pid);
        await ready(origin + "/api/auth/providers", web, signal, 10_000);
        checkNetwork("server-network-restart");
      },
    });
    assert.deepEqual(completed, [
      "native-Web-original-JWT-and-SCM-baseline",
      ...actualWebCases,
    ]);

    stage = "actual-worker-admission";
    const workerLog = join(logs, "actual-worker.log");
    const contextOwner = await openActualWebContext(browser);
    let workerFailure: { error: unknown } | undefined;
    try {
      const { page, callbackStatus } = await loginThroughUi(
        contextOwner.context,
        "existing-bound",
      );
      assert.equal(callbackStatus, 302);
      const cookie = await token(contextOwner.context);
      const original = await session(environment.database, cookie);
      missingEmail(
        await readActualSession(contextOwner.context),
        original.expires_at,
      );
      // Finish the genuine callback before worker intake can establish a pending
      // lifecycle floor. The original finite deadline is never extended.
      checkNetwork("server-network-worker-admission");
      stage = "actual-worker-start";
      worker = await start(
        process.execPath,
        [
          "--conditions=production",
          "--import",
          "tsx",
          "apps/worker/src/worker.ts",
        ],
        root,
        workerLog,
        { ...environment.environment, ...lifecycle.workerEnvironment },
      );
      const workerOwner = worker;
      cleanups.push({
        name: "actual-worker-process",
        close: () => workerOwner.stop(),
      });
      stage = "actual-worker-cases";
      workerEvidence = await lifecycle.exercise({
        worker,
        workerLog,
        database: environment.database,
        producerDatabase: required("RR_R0_IDENTITY_DATABASE_URL"),
        tokenDigest: original.token_digest,
        async assertWebDenied() {
          // RSC leaves the cookie intact: suspension and reactivation must both
          // deny the very same original opaque session.
          assert.equal(await token(contextOwner.context), cookie);
          await page.goto(origin + "/connections");
          await page
            .getByText("Sign in to manage your source connections.", {
              exact: true,
            })
            .waitFor();
          assert.equal(await token(contextOwner.context), cookie);
        },
      });
      assert.deepEqual(workerEvidence.cases, [...ordinaryLifecycleCases]);
      assert.equal(workerEvidence.originalSessionFactsUnchanged, true);
      for (const name of ordinaryLifecycleCases) complete(name);
      assert.deepEqual(await readActualSession(contextOwner.context), {});
    } catch (error) {
      workerFailure = { error };
    } finally {
      const closed = await Promise.allSettled([contextOwner.close()]);
      workerBrowser = contextOwner.observations();
      if (workerFailure === undefined) {
        const failed = closed.find((result) => result.status === "rejected");
        if (failed?.status === "rejected")
          workerFailure = { error: failed.reason };
      }
    }
    if (workerFailure !== undefined) throw workerFailure.error;
    environment.assertRunning();
    assert.ok(web !== undefined && worker !== undefined);
    for (const owner of [web, worker]) {
      assert.equal(owner.child.exitCode, null);
      assert.equal(owner.child.signalCode, null);
    }
    stage = "actual-Web-adoption-cases";
    assert.ok(environment.adoption !== undefined);
    webObservations.push(
      ...(await exerciseActualWebAdoption({
        browser,
        database: environment.database,
        screens,
        signal,
        native: environment.adoption,
        complete,
      })),
    );
    stage = "actual-social-broker-cases";
    socialEvidence = await exerciseSocialBrokers({
      browser,
      database: environment.database,
      screens,
      signal,
      social: environment.social,
    });
    checkNetwork("server-network-final");
    assert.deepEqual(completed, [
      "native-Web-original-JWT-and-SCM-baseline",
      ...actualWebCases,
      ...ordinaryLifecycleCases,
      ...actualWebAdoptionCases,
    ]);
  } catch (error) {
    failure = actualWebFailure(stage, error);
  } finally {
    for (const owner of [...cleanups].reverse()) {
      const result = await Promise.allSettled([owner.close()]);
      const outcome = result[0];
      assert.ok(outcome !== undefined);
      cleanup.push({
        service: owner.name,
        passed: outcome.status === "fulfilled",
        ...(outcome.status === "rejected"
          ? { failure: actualWebFailure("cleanup", outcome.reason) }
          : {}),
      });
      if (outcome.status === "rejected" && failure === undefined)
        failure = actualWebFailure("cleanup", outcome.reason);
    }
    if (environment !== undefined) {
      try {
        serverNetwork = readServerNetworkEvidence(environment.networkLog);
        catalogFixture = readOfflineCatalogReceipts(
          environment.catalogFixtureLog,
        );
        assertServerNetworkQuiet(environment.networkLog);
      } catch (error) {
        failure ??= actualWebFailure("server-network-shutdown", error);
      }
    }
    if (previousPassword === undefined) delete process.env.RR_R0_USER_PASSWORD;
    else process.env.RR_R0_USER_PASSWORD = previousPassword;
    clearTimeout(timeout);
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  }
  try {
    if (source !== undefined && finalFiles !== undefined) {
      await verifyFiles(root, finalFiles);
      assert.deepEqual(await sourceAfterNext(root, finalFiles), finalFiles);
      const leaf = await readFile(
        join(
          root,
          "packages/features/auth/dist/native/central-session-runtime.js",
        ),
      );
      assert.deepEqual(
        {
          bytes: leaf.length,
          sha256: createHash("sha256").update(leaf).digest("hex"),
        },
        runtimeLeaf,
      );
      await writeFile(
        join(output, "source-after.json"),
        JSON.stringify(
          {
            sourceTree: sourceTree(finalFiles),
            files: finalFiles,
          },
          null,
          2,
        ) + "\n",
        { flag: "wx", mode: 0o600 },
      );
    } else if (failure === undefined)
      throw new Error("actual_web_source_custody_incomplete");
  } catch (error) {
    failure ??= actualWebFailure("source-custody", error);
  }
  if (signal.aborted)
    failure ??= { stage: "interruption", errorClass: "Error" };
  const passed =
    failure === undefined &&
    cleanup.every((item) => item.passed) &&
    source !== undefined &&
    finalFiles !== undefined &&
    workerEvidence !== undefined &&
    socialEvidence !== undefined &&
    serverNetwork?.attempts === 0;
  await sealActualWebArtifact(output, {
    schemaVersion: 1,
    actualHost: passed ? "passed" : "failed",
    actualHostScope: scope,
    source:
      source === undefined
        ? null
        : {
            commit: source.manifest.commit,
            originalTree: source.manifest.tree,
            materializedTree: sourceTree(source.materializedFiles),
            observedTree:
              finalFiles === undefined ? null : sourceTree(finalFiles),
            fileCount: source.manifest.files.length,
            reviewedManifestSha256: source.manifestDigest,
          },
    identityCommit: identitySource,
    actualWebMode: "apps/web:webpack-build-and-start",
    actualWebNodeEnvironment: "test",
    nativeBaselineNodeEnvironment: "development",
    nativeBaselineMode: "apps/web:existing-webpack-development-fixture",
    nativeBaseline: baseline ?? null,
    runtimeLeaf: runtimeLeaf ?? null,
    migrations: environment?.migrations ?? null,
    requiredCases: [
      "native-Web-original-JWT-and-SCM-baseline",
      ...actualWebCases,
      ...ordinaryLifecycleCases,
      ...actualWebAdoptionCases,
    ],
    completedCases: completed,
    browserObservations: webObservations ?? null,
    socialBrokers: socialEvidence ?? null,
    worker: workerEvidence ?? null,
    gitlab: null,
    gitlabFixture: null,
    gitlabProductOAuthQualified: false,
    workerBrowser: workerBrowser ?? null,
    serverNetwork: serverNetwork ?? null,
    catalogFixture: catalogFixture ?? null,
    cleanup,
    authorityShutdown: environment?.shutdown ?? [],
    failure: failure ?? null,
    databaseDisposal: "outer-isolated-service-owner-must-verify",
    productionActivation: false,
    externalSocialBrokersQualified: false,
    visualInspection: "pending-actual-image-review",
  });
  if (!passed) throw new Error("actual_host_qualification_failed");
}

try {
  await run();
} catch {
  process.stderr.write('{"actualHost":"failed","rawErrorRetained":false}\n');
  process.exitCode = 1;
}
