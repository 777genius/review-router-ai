import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright-core";
import { Pool } from "pg";
import { exerciseBrowser } from "./browser.ts";
import { exerciseClosure } from "./closure.ts";
import { exerciseLiveProofRestart } from "./live-proof-restart.ts";
import {
  clientId,
  consumerId,
  databaseUrl,
  identityOrigin,
  identitySource,
  incarnation,
  issuer,
  origin,
  policyId,
  required,
  terminalClientId,
} from "./config.ts";
import { command, ready, start, type OwnedProcess } from "./process.ts";
import { writeRealm } from "./realm.ts";
import { verifyReviewedSource } from "./source-custody.ts";

let stage = "configuration";
const diagnostics: {
  primaryStage?: string;
  primaryLocation?: string;
  shutdown: {
    service: string;
    runningBeforeStop: boolean;
    exitCode: number | null;
    signalCode: NodeJS.Signals | null;
    result: "passed" | "failed";
    location?: string;
  }[];
} = { shutdown: [] };

function sourceLocation(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  // Only an owned source location is retained, never the exception message,
  // assertion values, request URL, command arguments or protocol material.
  return error.stack
    ?.slice(0, 16_384)
    ?.split("\n")
    .slice(1, 33)
    .flatMap((line) => {
      const match =
        /^\s+at .+\/scripts\/identity-r0-e2e\/(src\/(?:adapter|admission|auth-options|browser|closure|closure-authority|closure-response-loss|config|live-proof|live-proof-restart|native|process|realm|source-custody|transaction)\.ts:\d{1,5}:\d{1,4})\)?$/u.exec(
          line,
        );
      return match?.[1] === undefined ? [] : [match[1]];
    })[0];
}

async function runNative(): Promise<void> {
  const fixture = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const root = resolve(fixture, "../..");
  const producer = resolve(required("RR_R0_IDENTITY_ROOT"));
  const keycloak = resolve(required("KEYCLOAK_HOME"));
  const javaHome = resolve(required("JAVA_HOME"));
  const outputs = join(root, "tmp/identity-r0");
  await mkdir(outputs, { recursive: true });
  const logs = await mkdtemp(join(outputs, "run-"));
  const interruption = new AbortController();
  const interrupt = (): void => {
    interruption.abort(new Error("R0 qualification interrupted"));
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);

  const pools = [
    new Pool({
      connectionString: databaseUrl(
        "RR_R0_DATABASE_URL",
        "review_router_identity_r0_test",
      ),
      max: 1,
      connectionTimeoutMillis: 2_000,
      query_timeout: 5_000,
    }),
    new Pool({
      connectionString: databaseUrl(
        "RR_R0_IDENTITY_DATABASE_URL",
        "identity_test",
      ),
      max: 1,
      connectionTimeoutMillis: 2_000,
      query_timeout: 5_000,
    }),
    new Pool({
      connectionString: databaseUrl(
        "RR_R0_KEYCLOAK_DATABASE_URL",
        "keycloak_identity_r0_test",
      ),
      max: 1,
      connectionTimeoutMillis: 2_000,
      query_timeout: 5_000,
    }),
  ] as const;
  const [database, identityDatabase] = pools;
  const processes: OwnedProcess[] = [];
  let browser: Browser | undefined;
  let realmPath: string | undefined;
  let completed: readonly string[] | undefined;
  const failures: unknown[] = [];
  let reviewedManifestSha256: string | undefined;

  try {
    stage = "source-provenance";
    reviewedManifestSha256 = await verifyReviewedSource(root);
    assert.equal(
      process.platform,
      "linux",
      "R0 native process ownership is Linux-only",
    );
    assert.equal(
      (
        await command(
          "git",
          ["rev-parse", "HEAD"],
          producer,
          join(logs, "head.log"),
        )
      ).trim(),
      identitySource,
    );
    assert.equal(
      (
        await command(
          "git",
          ["status", "--porcelain", "--untracked-files=no"],
          producer,
          join(logs, "status.log"),
        )
      ).trim(),
      "",
    );
    for (const [name, version] of [
      ["next-auth", "4.24.15"],
      ["next", "16.4.6"],
      ["typescript", "7.0.2"],
    ]) {
      assert.ok(name !== undefined && version !== undefined);
      const manifest: unknown = JSON.parse(
        await readFile(
          join(fixture, "node_modules", name, "package.json"),
          "utf8",
        ),
      );
      assert.ok(
        manifest !== null &&
          typeof manifest === "object" &&
          "version" in manifest,
      );
      assert.equal(manifest.version, version);
    }
    const provenance: unknown = JSON.parse(
      await readFile(join(outputs, "contracts-provenance.json"), "utf8"),
    );
    assert.ok(
      provenance !== null &&
        typeof provenance === "object" &&
        "identityCommit" in provenance &&
        "sha256" in provenance,
    );
    assert.equal(provenance.identityCommit, identitySource);
    assert.equal(
      provenance.sha256,
      createHash("sha256")
        .update(await readFile(join(outputs, "identity-contracts.tgz")))
        .digest("hex"),
    );
    for (const path of [
      "index.js",
      "features/protocol/contracts/consumer-status.js",
      "features/protocol/contracts/gen/identity/v1/identity_pb.js",
    ]) {
      assert.deepEqual(
        await readFile(
          join(
            fixture,
            "node_modules/@agent-teams/identity-contracts/dist",
            path,
          ),
        ),
        await readFile(join(producer, "packages/contracts/dist", path)),
        "The installed public candidate must match the actual native producer build",
      );
    }
    const runtime: unknown = JSON.parse(
      await readFile(join(producer, "deploy/keycloak/runtime.json"), "utf8"),
    );
    stage = "native-prerequisites";
    assert.ok(
      runtime !== null &&
        typeof runtime === "object" &&
        "keycloak" in runtime &&
        "java" in runtime &&
        "postgresql" in runtime,
    );
    assert.ok(
      runtime.keycloak !== null &&
        typeof runtime.keycloak === "object" &&
        "version" in runtime.keycloak,
    );
    assert.ok(
      runtime.java !== null &&
        typeof runtime.java === "object" &&
        "version" in runtime.java,
    );
    assert.ok(
      runtime.postgresql !== null &&
        typeof runtime.postgresql === "object" &&
        "versionNumber" in runtime.postgresql,
    );
    const java = await command(
      join(javaHome, "bin/java"),
      ["-version"],
      producer,
      join(logs, "java-version.log"),
    );
    assert.ok(java.includes(`version "${String(runtime.java.version)}"`));
    const kcVersion = await command(
      join(keycloak, "bin/kc.sh"),
      ["--version"],
      producer,
      join(logs, "keycloak-version.log"),
    );
    assert.ok(
      kcVersion.includes(`Keycloak ${String(runtime.keycloak.version)}`),
    );
    for (const [index, pool] of pools.entries()) {
      const version = await pool.query<{ server_version_num: string }>(
        "SHOW server_version_num",
      );
      // RR's existing disposable PG17 CI profile and the producer's PG18 profile
      // remain separate; one server version is not claimed to qualify the other.
      assert.equal(
        version.rows[0]?.server_version_num,
        index === 0 ? "170005" : String(runtime.postgresql.versionNumber),
      );
      const empty = await pool.query<{ count: number }>(
        "SELECT count(*)::int FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p','v','m','S')",
      );
      assert.equal(
        empty.rows[0]?.count,
        0,
        "R0 refuses nonempty databases; it never truncates them",
      );
    }
    stage = "isolated-schema";
    for (const path of [
      "packages/features/auth/src/tests/fixtures/central-session-base.sql",
      "packages/platform/db/prisma/migrations/000169_central_identity_sessions/migration.sql",
      "packages/platform/db/prisma/migrations/000172_central_identity_lifecycle_inbox/migration.sql",
      "packages/platform/db/prisma/migrations/000196_auth_session_renewal/migration.sql",
    ]) {
      await database.query(await readFile(join(root, path), "utf8"));
    }
    await database.query(
      await readFile(join(fixture, "src/schema.sql"), "utf8"),
    );
    await identityDatabase.query(
      await readFile(
        join(
          producer,
          "packages/identity/src/features/account/adapters/outbound/migrations/0001_accounts.sql",
        ),
        "utf8",
      ),
    );
    const imported = join(keycloak, "data/import");
    await mkdir(imported, { recursive: true });
    assert.deepEqual(
      await readdir(imported),
      [],
      "Keycloak must have its own fresh TEST import directory",
    );
    const clientSecret = randomBytes(32).toString("hex");
    const terminalSecret = randomBytes(32).toString("hex");
    const password = randomBytes(32).toString("hex");
    const createdRealmPath = join(imported, "identity-r0-test-realm.json");
    await writeRealm(
      producer,
      createdRealmPath,
      clientSecret,
      password,
      terminalSecret,
    );
    realmPath = createdRealmPath;
    const providerUrl = new URL(required("RR_R0_KEYCLOAK_DATABASE_URL"));
    const environment = {
      ...process.env,
      JAVA_HOME: javaHome,
      JAVA_OPTS:
        "-Xms64m -Xmx256m -XX:MaxMetaspaceSize=192m -XX:ReservedCodeCacheSize=48m -XX:+UseSerialGC",
      KC_DB: "postgres",
      KC_DB_URL: `jdbc:postgresql://${providerUrl.host}/keycloak_identity_r0_test`,
      KC_DB_USERNAME: decodeURIComponent(providerUrl.username),
      KC_DB_PASSWORD: decodeURIComponent(providerUrl.password),
      KC_HTTP_ENABLED: "true",
      KC_HTTP_HOST: "127.0.0.1",
      KC_HTTP_PORT: "18080",
      KC_HOSTNAME: new URL(issuer).origin,
      KC_CACHE: "local",
      RR_R0_CLIENT_SECRET: clientSecret,
      RR_R0_USER_PASSWORD: password,
      RR_R0_AUTH_SECRET: randomBytes(32).toString("hex"),
      NEXTAUTH_URL: origin,
      NEXTAUTH_URL_INTERNAL: origin,
    };
    // Only these generated TEST credentials are visible to this browser fixture.
    process.env.RR_R0_USER_PASSWORD = password;
    stage = "keycloak-start";
    await command(
      join(keycloak, "bin/kc.sh"),
      ["build", "--db=postgres"],
      keycloak,
      join(logs, "keycloak-build.log"),
      environment,
      180_000,
      interruption.signal,
    );
    const provider = await start(
      join(keycloak, "bin/kc.sh"),
      ["start", "--optimized", "--import-realm"],
      keycloak,
      join(logs, "keycloak.log"),
      environment,
      "keycloak",
    );
    processes.push(provider);
    await ready(
      `${issuer}/.well-known/openid-configuration`,
      provider,
      interruption.signal,
    );
    stage = "identity-start";
    const authority = await start(
      process.execPath,
      ["apps/server/dist/main.js"],
      producer,
      join(logs, "identity.log"),
      {
        ...environment,
        IDENTITY_TEST_MODE: "true",
        IDENTITY_DATABASE_URL: required("RR_R0_IDENTITY_DATABASE_URL"),
        IDENTITY_ISSUER: issuer,
        IDENTITY_HOST: "127.0.0.1",
        IDENTITY_PORT: "18183",
        IDENTITY_AUTHORITY_INCARNATION: incarnation,
        IDENTITY_CLIENTS_JSON: JSON.stringify([
          {
            kind: "human",
            clientId,
            consumerId,
            providerControlPolicyId: policyId,
            policyVersion: "1",
          },
          { kind: "terminal-workload", clientId: terminalClientId, consumerId },
        ]),
      },
    );
    processes.push(authority);
    await ready(
      `${identityOrigin}/health/ready`,
      authority,
      interruption.signal,
    );
    stage = "next-build";
    // Build before any admission: dev HMR discards route modules and their live
    // proof owner when another page compiles. The public production server keeps
    // that owner until the actual process restart exercised below.
    await command(
      process.execPath,
      ["node_modules/next/dist/bin/next", "build", "--webpack"],
      fixture,
      join(logs, "next-build.log"),
      environment,
      180_000,
      interruption.signal,
    );
    stage = "next-start";
    const launchWeb = (log: "next.log" | "next-restarted.log") =>
      start(
        process.execPath,
        [
          "node_modules/next/dist/bin/next",
          "start",
          "--hostname",
          "127.0.0.1",
          "--port",
          "18184",
        ],
        fixture,
        join(logs, log),
        environment,
        "next",
      );
    let web = await launchWeb("next.log");
    processes.push(web);
    await ready(`${origin}/api/auth/providers`, web, interruption.signal);
    browser = await chromium.launch({
      executablePath: required("RR_R0_BROWSER_EXECUTABLE"),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
    });
    stage = "browser-cases";
    interruption.signal.throwIfAborted();
    const executingBrowser = browser;
    const executing = (async () => {
      const originalCases = await exerciseBrowser(executingBrowser, database);
      stage = "live-proof-cases";
      const proofCases = await exerciseLiveProofRestart(
        executingBrowser,
        database,
        identityDatabase,
        async () => {
          assert.equal(processes.length, 3);
          assert.equal(processes[2], web);
          assert.equal(web.child.exitCode, null);
          assert.equal(web.child.signalCode, null);
          const previousPid = web.child.pid;
          assert.ok(previousPid !== undefined && previousPid > 0);
          // Reuse the existing actual process-group owner and identical env.
          // No clock injection or cache-reset endpoint stands in for a restart.
          await web.stop();
          assert.equal(processes.pop(), web);
          web = await launchWeb("next-restarted.log");
          processes.push(web);
          assert.ok(web.child.pid !== undefined && web.child.pid > 0);
          assert.notEqual(web.child.pid, previousPid);
          await ready(
            `${origin}/api/auth/providers`,
            web,
            interruption.signal,
            10_000,
          );
        },
      );
      stage = "closure-cases";
      const closureCases = await exerciseClosure(
        executingBrowser,
        database,
        identityDatabase,
        {
          producer,
          logs,
          secret: terminalSecret,
          signal: interruption.signal,
        },
      );
      return [...originalCases, ...proofCases, ...closureCases];
    })();
    try {
      completed = await Promise.race([
        executing,
        new Promise<never>((_resolve, reject) => {
          interruption.signal.addEventListener(
            "abort",
            () => {
              reject(new Error("R0 interrupted"));
            },
            { once: true },
          );
        }),
      ]);
    } finally {
      try {
        await browser.close();
        browser = undefined;
      } finally {
        // A failed close must still join a restart before the outer owner takes
        // its process snapshot. Every replacement is then present for cleanup.
        await executing.catch(() => undefined);
      }
    }
    assert.deepEqual(completed, [
      "nonce-rejected",
      "state-rejected",
      "pkce-downgrade-rejected",
      "atomic-callback-rollback",
      "missing-email-resolved",
      "existing-cookie-not-reauthenticated",
      "absolute-session-expiry",
      "failed-logout-not-acknowledged",
      "live-local-logout",
      "process-restart-lost-origin",
      "fresh-login-after-process-restart",
      "closure-lost-report-fenced",
      "closure-repair-reconciled",
      "closure-replay-stable",
      "closed-account-login-rejected",
    ]);
    for (const child of processes) {
      assert.equal(
        child.child.exitCode,
        null,
        "Every native service must survive the complete exercise",
      );
      assert.equal(child.child.signalCode, null);
    }
  } catch (error) {
    diagnostics.primaryStage = stage;
    const location = sourceLocation(error);
    if (location !== undefined) diagnostics.primaryLocation = location;
    failures.push(error);
  } finally {
    const cleanup: PromiseSettledResult<unknown>[] = await Promise.allSettled([
      browser?.close(),
    ]);
    for (const [index, child] of [...processes.entries()].reverse()) {
      const runningBeforeStop =
        child.child.exitCode === null && child.child.signalCode === null;
      const outcome = await Promise.allSettled([child.stop()]);
      cleanup.push(...outcome);
      const result = outcome[0];
      assert.ok(result !== undefined);
      const location =
        result.status === "rejected"
          ? sourceLocation(result.reason)
          : undefined;
      diagnostics.shutdown.push({
        service: ["keycloak", "identity", "next"][index] ?? "unknown",
        runningBeforeStop,
        exitCode: child.child.exitCode,
        signalCode: child.child.signalCode,
        result: result.status === "fulfilled" ? "passed" : "failed",
        ...(location === undefined ? {} : { location }),
      });
    }
    cleanup.push(
      ...(await Promise.allSettled(pools.map((pool) => pool.end()))),
    );
    if (realmPath !== undefined)
      cleanup.push(...(await Promise.allSettled([rm(realmPath)])));
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
    for (const item of cleanup) {
      if (item.status === "rejected") {
        stage = "native-cleanup";
        failures.push(item.reason);
      }
    }
  }
  interruption.signal.throwIfAborted();
  if (failures.length > 0)
    throw new AggregateError(
      failures,
      "R0 native qualification or cleanup failed",
    );
  stage = "source-custody";
  assert.equal(await verifyReviewedSource(root), reviewedManifestSha256);
  assert.ok(completed !== undefined);
  const result = {
    identityR0: "passed",
    identityCommit: identitySource,
    reviewedManifestSha256,
    nextAuth: "4.24.15",
    next: "16.4.6",
    rrPostgresql: "17.5",
    fixture: "actual-nextauth-keycloak-postgresql-connect-and-chromium",
    localPersistence: "reviewrouter-auth-prisma",
    cases: completed,
    upstreamBrokers: "not-qualified",
    productionPolicy: "not-selected",
  };
  await writeFile(
    join(outputs, "native-result.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  process.stdout.write(JSON.stringify(result) + "\n");
}

try {
  await runNative();
} catch {
  // Assertion values can contain original browser cookies. Publish only the
  // bounded stage and already completed case names, never an error object.
  process.stderr.write(
    JSON.stringify({ identityR0: "failed", stage, ...diagnostics }) + "\n",
  );
  process.exitCode = 1;
}
