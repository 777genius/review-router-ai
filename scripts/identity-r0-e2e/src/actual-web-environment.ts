import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";
import {
  clientId,
  consumerId,
  databaseUrl,
  identityOrigin,
  incarnation,
  issuer,
  origin,
  policyId,
  terminalClientId,
} from "./config.ts";
import { command, ready, start, type OwnedProcess } from "./process.ts";
import { writeRealm } from "./realm.ts";
import { actualWebEnvironmentStages } from "./actual-web-evidence.ts";
import { actualWebAppSlug, actualWebScmClient } from "./actual-web-consent.ts";
import {
  migrateActualWeb,
  processEnvironment,
} from "./actual-web-prerequisites.ts";
import type { ReviewedWebSource } from "./actual-web-source.ts";
import type { OrdinaryLifecycleFixture } from "./lifecycle-fixture.ts";
import {
  prepareActualWebBrokers,
  type SocialProfile,
} from "./actual-web-social-fixture.ts";
import {
  createConnectionOAuthFixture,
  connectionTestEnvironment,
} from "../../../packages/features/auth/src/tests/github-connection-oauth-fixture.ts";

export async function prepareActualWebEnvironment(input: {
  readonly reviewed: ReviewedWebSource;
  readonly producer: string;
  readonly keycloak: string;
  readonly javaHome: string;
  readonly logs: string;
  readonly signal: AbortSignal;
  readonly authorityPostgresVersion: string;
  readonly socialProfile?: SocialProfile;
  readonly adoption?: boolean;
  readonly lifecycle: Pick<
    OrdinaryLifecycleFixture,
    | "realmClient"
    | "identityClient"
    | "identityEnvironment"
    | "workerEnvironment"
  >;
  readonly jointGetTok?: {
    readonly realmClients: readonly Record<string, unknown>[];
    readonly identityClients: readonly Record<string, unknown>[];
  };
}) {
  const rrUrl = databaseUrl(
    "RR_R0_DATABASE_URL",
    "review_router_identity_r0_test",
  );
  const identityUrl = databaseUrl(
    "RR_R0_IDENTITY_DATABASE_URL",
    "identity_test",
  );
  const keycloakUrl = databaseUrl(
    "RR_R0_KEYCLOAK_DATABASE_URL",
    "keycloak_identity_r0_test",
  );
  const pools = [rrUrl, identityUrl, keycloakUrl].map(
    (connectionString) =>
      new Pool({
        connectionString,
        max: connectionString === rrUrl ? 4 : 1,
        application_name: "actual-web-observer",
        connectionTimeoutMillis: 2_000,
        query_timeout: 5_000,
      }),
  );
  const database = pools[0];
  const authorityDatabase = pools[1];
  assert.ok(database !== undefined && authorityDatabase !== undefined);
  const children: { name: "identity" | "keycloak"; owner: OwnedProcess }[] = [];
  const shutdown: { service: string; passed: boolean }[] = [];
  let realmPath: string | undefined;
  let social: Awaited<ReturnType<typeof prepareActualWebBrokers>> | undefined;
  let adoption:
    | Awaited<ReturnType<typeof createConnectionOAuthFixture>>
    | undefined;
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    const failures: unknown[] = [];
    for (const child of [...children].reverse()) {
      const result = await Promise.allSettled([child.owner.stop()]);
      const outcome = result[0];
      assert.ok(outcome !== undefined);
      shutdown.push({
        service: child.name,
        passed: outcome.status === "fulfilled",
      });
      if (outcome.status === "rejected") failures.push(outcome.reason);
    }
    if (social !== undefined) {
      const results = await Promise.allSettled([social.close()]);
      for (const result of results)
        if (result.status === "rejected") failures.push(result.reason);
    }
    if (adoption !== undefined) {
      const results = await Promise.allSettled([adoption.close()]);
      for (const result of results)
        if (result.status === "rejected") failures.push(result.reason);
    }
    for (const pool of pools) {
      const result = await Promise.allSettled([
        pool.query<{ remaining: number }>(
          "SELECT count(*)::int AS remaining FROM pg_stat_activity " +
            "WHERE datname=current_database() AND application_name<>'actual-web-observer'",
        ),
      ]);
      const outcome = result[0];
      if (outcome?.status === "fulfilled") {
        if (outcome.value.rows[0]?.remaining !== 0)
          failures.push(new Error("actual_web_database_clients_remain"));
      } else if (outcome?.status === "rejected") failures.push(outcome.reason);
    }
    const final = await Promise.allSettled([
      ...pools.map((pool) => pool.end()),
      ...(realmPath === undefined ? [] : [rm(realmPath)]),
    ]);
    failures.push(
      ...final.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      ),
    );
    if (failures.length)
      throw new AggregateError(
        failures,
        "actual_web_environment_cleanup_failed",
      );
  };
  let stage: (typeof actualWebEnvironmentStages)[number] = "database-preflight";
  try {
    for (const [index, pool] of pools.entries()) {
      const version = await pool.query<{ server_version_num: string }>(
        "SHOW server_version_num",
      );
      assert.equal(
        version.rows[0]?.server_version_num,
        index === 0 ? "170005" : input.authorityPostgresVersion,
      );
      const empty = await pool.query<{ count: number }>(
        "SELECT count(*)::int FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p','v','m','S')",
      );
      assert.equal(
        empty.rows[0]?.count,
        0,
        "actual_web_refuses_nonempty_database",
      );
    }
    const clientSecret = randomBytes(32).toString("hex");
    const terminalSecret = randomBytes(32).toString("hex");
    const password = randomBytes(32).toString("hex");
    const authSecret = randomBytes(32).toString("hex");
    const networkLog = join(input.logs, "server-network.jsonl");
    await writeFile(networkLog, "", { flag: "wx", mode: 0o600 });
    const catalogFixtureLog = join(input.logs, "public-catalog-fixture.log");
    await writeFile(catalogFixtureLog, "", { flag: "wx", mode: 0o600 });
    const environment: NodeJS.ProcessEnv = {
      ...processEnvironment(input.reviewed.root),
      NODE_ENV: "test",
      NODE_OPTIONS: "--max-old-space-size=2048",
      DATABASE_URL: rrUrl,
      RR_R0_DATABASE_URL: rrUrl,
      RR_R0_CLIENT_SECRET: clientSecret,
      RR_R5_STATUS_CLIENT_SECRET:
        input.lifecycle.workerEnvironment.RR_R5_STATUS_CLIENT_SECRET,
      RR_R5_TERMINAL_CLIENT_SECRET: terminalSecret,
      RR_R0_AUTH_SECRET: authSecret,
      AUTH_SECRET: authSecret,
      NEXTAUTH_SECRET: authSecret,
      AUTH_TRUST_HOST: "true",
      NEXTAUTH_URL: origin,
      NEXTAUTH_URL_INTERNAL: origin,
      REVIEW_ROUTER_WEB_URL: origin,
      REVIEW_ROUTER_PUBLIC_WEB_URL: origin,
      REVIEW_ROUTER_PUBLIC_API_URL: "http://127.0.0.1:4000",
      REVIEW_ROUTER_ENABLE_DASHBOARD_MUTATIONS: "1",
      REVIEW_ROUTER_DATABASE_RECOVERY_WITNESS:
        randomBytes(32).toString("base64url"),
      REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64url"),
      GITHUB_APP_SLUG: actualWebAppSlug,
      GITHUB_APP_CLIENT_ID: actualWebScmClient,
      GITHUB_APP_CLIENT_SECRET: randomBytes(32).toString("hex"),
      IDENTITY_CONNECTIONS_UI_NETWORK_LOG: networkLog,
      IDENTITY_CONNECTIONS_UI_CATALOG_FIXTURE_LOG: catalogFixtureLog,
    };
    stage = "consumer-migrations";
    const migrations = await migrateActualWeb({
      reviewed: input.reviewed,
      database,
      reuseReleaseRole: input.jointGetTok !== undefined,
      environment,
      log: join(input.logs, "migrations.log"),
      signal: input.signal,
    });
    stage = "authority-migrations";
    await authorityDatabase.query(
      await readFile(
        join(
          input.producer,
          "packages/identity/src/features/account/adapters/outbound/migrations/0001_accounts.sql",
        ),
        "utf8",
      ),
    );
    stage = "realm-materialization";
    const directory = join(input.keycloak, "data/import");
    await mkdir(directory, { recursive: true });
    assert.deepEqual(await readdir(directory), []);
    realmPath = join(directory, "identity-r0-test-realm.json");
    await writeRealm(
      input.producer,
      realmPath,
      clientSecret,
      password,
      terminalSecret,
    );
    const realm: unknown = JSON.parse(await readFile(realmPath, "utf8"));
    assert.ok(
      realm !== null &&
        typeof realm === "object" &&
        "clients" in realm &&
        Array.isArray(realm.clients),
    );
    const human: unknown = realm.clients.find(
      (value: unknown) =>
        value !== null &&
        typeof value === "object" &&
        "clientId" in value &&
        value.clientId === clientId,
    );
    assert.ok(
      human !== null && typeof human === "object" && "redirectUris" in human,
    );
    assert.deepEqual(human.redirectUris, [
      origin + "/api/auth/callback/keycloak",
    ]);
    human.redirectUris = [origin + "/api/auth/callback/identity"];
    assert.deepEqual(input.lifecycle.identityClient, {
      kind: "workload",
      clientId: "review-router-r5-workload",
      consumerId,
    });
    realm.clients.push(input.lifecycle.realmClient);
    if (input.jointGetTok !== undefined) {
      assert.deepEqual(
        input.jointGetTok.realmClients.map((value) => value.clientId),
        ["gettok-test-bff", "gettok-test-workload", "gettok-test-terminal"],
      );
      assert.deepEqual(
        input.jointGetTok.identityClients.map((value) => [
          value.kind,
          value.clientId,
          value.consumerId,
        ]),
        [
          ["human", "gettok-test-bff", "gettok"],
          ["workload", "gettok-test-workload", "gettok"],
          ["terminal-workload", "gettok-test-terminal", "gettok"],
        ],
      );
      realm.clients.push(...input.jointGetTok.realmClients);
    }
    social = await prepareActualWebBrokers(
      input.producer,
      input.socialProfile ?? "none",
      realm,
      input.jointGetTok !== undefined &&
        (input.socialProfile === "github" || input.socialProfile === "google")
        ? input.socialProfile
        : undefined,
    );
    environment.RR_R0_SOCIAL_PROFILE = social.profile;
    environment.RR_R0_GITHUB_FIXTURE_ORIGIN = social.browserOrigins.github;
    environment.RR_R0_GOOGLE_FIXTURE_ORIGIN = social.browserOrigins.google;
    if (input.adoption === true) {
      assert.equal(input.jointGetTok, undefined);
      assert.ok("users" in realm && Array.isArray(realm.users));
      realm.users.push({
        username: "fixture-adoption",
        enabled: true,
        email: "fixture-adoption@example.invalid",
        emailVerified: true,
        firstName: "Fixture",
        lastName: "Adoption",
        requiredActions: [],
        credentials: [{ type: "password", value: password, temporary: false }],
      });
      adoption = await createConnectionOAuthFixture({
        callbackUrl: origin + "/api/auth/callback/github",
      });
      adoption.setAccount(51021, "native-adoption-owner");
      environment.RR_R0_ADOPTION_ORIGIN = adoption.origin;
      environment.RR_R0_ADOPTION_CLIENT_ID = adoption.configuration.clientId;
      environment.RR_R0_ADOPTION_CLIENT_SECRET =
        connectionTestEnvironment.GITHUB_APP_CLIENT_SECRET;
    }
    await writeFile(realmPath, JSON.stringify(realm, null, 2) + "\n", {
      mode: 0o600,
    });
    const providerUrl = new URL(keycloakUrl);
    const keycloakEnvironment: NodeJS.ProcessEnv = {
      ...processEnvironment(input.reviewed.root),
      JAVA_HOME: input.javaHome,
      JAVA_OPTS:
        "-Xms64m -Xmx256m -XX:MaxMetaspaceSize=192m -XX:ReservedCodeCacheSize=48m -XX:+UseSerialGC",
      KC_DB: "postgres",
      KC_DB_URL:
        "jdbc:postgresql://" + providerUrl.host + "/keycloak_identity_r0_test",
      KC_DB_USERNAME: decodeURIComponent(providerUrl.username),
      KC_DB_PASSWORD: decodeURIComponent(providerUrl.password),
      KC_HTTP_ENABLED: "true",
      KC_HTTP_HOST: "127.0.0.1",
      KC_HTTP_PORT: "18080",
      KC_HOSTNAME: new URL(issuer).origin,
      KC_CACHE: "local",
      ...social.keycloakEnvironment,
    };
    stage = "keycloak-build";
    await command(
      join(input.keycloak, "bin/kc.sh"),
      ["build", "--db=postgres"],
      input.keycloak,
      join(input.logs, "keycloak-build.log"),
      keycloakEnvironment,
      180_000,
      input.signal,
    );
    stage = "keycloak-start";
    const provider = await start(
      join(input.keycloak, "bin/kc.sh"),
      ["start", "--optimized", "--import-realm"],
      input.keycloak,
      join(input.logs, "keycloak.log"),
      keycloakEnvironment,
      "keycloak",
    );
    children.push({ name: "keycloak", owner: provider });
    stage = "keycloak-readiness";
    await ready(
      issuer + "/.well-known/openid-configuration",
      provider,
      input.signal,
    );
    assert.deepEqual(Object.keys(input.lifecycle.identityEnvironment), [
      "IDENTITY_LIFECYCLE_RECIPIENTS_JSON",
    ]);
    stage = "identity-start";
    const authority = await start(
      process.execPath,
      ["apps/server/dist/main.js"],
      input.producer,
      join(input.logs, "identity.log"),
      {
        ...processEnvironment(input.reviewed.root),
        ...input.lifecycle.identityEnvironment,
        IDENTITY_TEST_MODE: "true",
        IDENTITY_DATABASE_URL: identityUrl,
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
          input.lifecycle.identityClient,
          ...(input.jointGetTok?.identityClients ?? []),
        ]),
      },
    );
    children.push({ name: "identity", owner: authority });
    stage = "identity-readiness";
    await ready(identityOrigin + "/health/ready", authority, input.signal);
    return {
      database,
      authorityDatabase,
      environment,
      migrations,
      networkLog,
      catalogFixtureLog,
      password,
      social,
      adoption,
      shutdown,
      close,
      assertRunning() {
        for (const child of children) {
          assert.equal(child.owner.child.exitCode, null);
          assert.equal(child.owner.child.signalCode, null);
        }
      },
    };
  } catch (error) {
    const primary = new Error("actual_web_environment_" + stage, {
      cause: error,
    });
    const cleanup = await Promise.allSettled([close()]);
    const failures = cleanup.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    throw failures.length
      ? new AggregateError(
          [primary, ...failures],
          "actual_web_environment_failed",
        )
      : primary;
  }
}
