import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalReleaseMigrationArtifact } from "../packages/features/release-rollout/src/domain/release-migration-transition.js";
import {
  authorizeCanonicalActivationCatalogPolicies,
  canonicalActivationCatalogPolicies,
  canonicalActivationCatalogPolicyDigests,
  canonicalActivationCatalogPolicyTrustRootReadiness,
  reviewedActivationCatalogPolicyDigests,
} from "../packages/features/release-rollout/src/domain/activation-catalog-policy-contract.js";
import { canonicalPrismaMigrationNames } from "./lib/canonical-prisma-migration-catalog.mjs";
import { assertActivationCatalogCapturePair } from "./lib/activation-catalog-capture-pair.mjs";
import {
  assertDisposableCaptureTarget,
  createRehearsalRunnerJobBinding,
  createActivationCatalogCaptureCheckpoint,
  cleanupCaptureOnlyRehearsalFixtures,
  cleanupDisposableRehearsalResources,
  captureOnlyRehearsalFixtureCleanupSql,
  assertDisposablePreReleaseAuthorityTopologySql,
  assertDisposableProviderScopeConcurrencyAuthoritySql,
  disposableProviderScopeConcurrencyAdversarialAclSql,
  disposablePg16SourceAuthorityRoleFoundationSql,
  disposablePg17CanonicalRoleBootstrapSetupSql,
  disposablePg17TargetRoleFoundationSql,
  disposableProviderScopeConcurrencyExerciseSql,
  disposableSqlConfiguration,
  disposableTargetPublicTableAclCanonicalizationSql,
  materializeCanonicalPreReleasePrisma,
  normalizeRehearsalDockerInvocation,
  resolveRehearsalCaptureOnlyConfiguration,
  resolvePreReleaseMigrationExclusions,
  safePostgresErrorClassification,
  safeRehearsalStageErrorCode,
  safeRehearsalStageErrorDiagnostic,
  safeReleaseAuthorityErrorClassification,
  summarizeErrorShape,
  summarizeAuthorityReadinessMismatch,
  rehearsalActivationCatalogPolicyAuthorization,
  rehearsalReadinessPolicy,
  routeRehearsalAfterReleaseMigration,
  runRehearsalReleaseMigration,
  validateRehearsalConfiguration,
  waitForRehearsalControlReady,
  waitForFinalPostgresServer,
} from "./rehearse-private-pg17-rollout.mjs";

const digest = "d".repeat(64);

function gitCustodyFixture() {
  const root = mkdtempSync(join(tmpdir(), "rr-catalog-git-custody-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.name", "iliya");
  git("config", "user.email", "iliyazelenkog@gmail.com");
  expect(git("var", "GIT_AUTHOR_IDENT")).toContain(
    "iliya <iliyazelenkog@gmail.com>",
  );
  expect(git("var", "GIT_COMMITTER_IDENT")).toContain(
    "iliya <iliyazelenkog@gmail.com>",
  );
  writeFileSync(join(root, "evidence.txt"), "base\n");
  git("add", "evidence.txt");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  writeFileSync(join(root, "evidence.txt"), "audited\n");
  git("commit", "-qam", "audited");
  const head = git("rev-parse", "HEAD");
  return { root, base, head, cleanup: () => rmSync(root, { recursive: true }) };
}

const migrationManifestIdentity = (
  migrationNames: readonly string[],
  checksumOverrides: Readonly<Record<string, string>> = {},
) => {
  const migrationsRoot = "packages/platform/db/prisma/migrations";
  const manifest = [...migrationNames]
    .sort()
    .map((migrationName) => {
      const checksum =
        checksumOverrides[migrationName] ??
        createHash("sha256")
          .update(
            readFileSync(join(migrationsRoot, migrationName, "migration.sql")),
          )
          .digest("hex");
      return `${migrationName}:${checksum}`;
    })
    .join(",");
  return `sha256:${createHash("sha256").update(manifest).digest("hex")}`;
};

// Historical checkout assertions keep the original119 source pin explicitly.
const historicalMigrationManifestIdentity = (names: readonly string[]) =>
  migrationManifestIdentity(names, {
    "000119_review_configuration_gateway_binding":
      "2c0dde1720111063059d5226c6011c15389b6877a6a1f924177a24a36aa81a70",
  });

describe("disposable dual-version rehearsal", () => {
  it("reports only allowlisted static rehearsal stage errors", () => {
    expect(
      safeRehearsalStageErrorCode(
        new Error("trusted_rollout_evidence_receipt_chain_invalid"),
      ),
    ).toBe("trusted_rollout_evidence_receipt_chain_invalid");
    expect(
      safeRehearsalStageErrorCode(
        new Error("release_migration_target_permit_invalid"),
      ),
    ).toBe("release_migration_target_permit_invalid");
    expect(
      safeRehearsalStageErrorCode(
        new Error("legacy_ambiguity_evidence_invalid"),
      ),
    ).toBe("legacy_ambiguity_evidence_invalid");
    expect(
      safeRehearsalStageErrorCode(
        new Error("database failed token=do-not-print"),
      ),
    ).toBeUndefined();
  });

  it("classifies only allowlisted nested release-authority errors", () => {
    expect(
      safeReleaseAuthorityErrorClassification({
        meta: {
          driverAdapterError: {
            cause: {
              originalMessage:
                "ERROR: release migration begin binding conflict",
            },
          },
        },
      }),
    ).toBe("release migration begin binding conflict");
    expect(
      safeReleaseAuthorityErrorClassification({
        message: "secret database error token=do-not-print",
      }),
    ).toBeUndefined();
    expect(
      safeReleaseAuthorityErrorClassification({
        message: "release_migration_target_receipt_conflict",
      }),
    ).toBe("release_migration_target_receipt_conflict");
    expect(
      safeReleaseAuthorityErrorClassification({
        originalCode: "P0001",
        originalMessage: "release migration source receipt digest invalid",
      }),
    ).toBe("release migration source receipt digest invalid");
    expect(
      safeReleaseAuthorityErrorClassification({
        originalCode: "P0001",
        originalMessage: "release migration token=do-not-print",
      }),
    ).toBeUndefined();
    expect(
      safeReleaseAuthorityErrorClassification({
        originalCode: "42501",
        originalMessage: "permission denied for schema release_authority",
      }),
    ).toBe("permission denied for schema release_authority");
    expect(
      safeReleaseAuthorityErrorClassification({
        originalCode: "42501",
        originalMessage: "permission denied for schema private_customer_data",
      }),
    ).toBeUndefined();
    expect(
      summarizeErrorShape({
        message: "not exposed",
        meta: { driverAdapterError: { cause: new Error("not exposed") } },
      }),
    ).toEqual([
      { path: "error", constructor: "Object", keys: ["message", "meta"] },
      {
        path: "error.meta",
        constructor: "Object",
        keys: ["driverAdapterError"],
      },
      {
        path: "error.meta.driverAdapterError",
        constructor: "Object",
        keys: ["cause"],
      },
      {
        path: "error.meta.driverAdapterError.cause",
        constructor: "Error",
        keys: ["message", "stack"],
      },
    ]);
  });

  it("selects safe release-migration diagnostics and redacts arbitrary errors", () => {
    expect(
      safeRehearsalStageErrorDiagnostic("run_release_migration", {
        meta: {
          driverAdapterError: {
            cause: {
              originalMessage:
                "ERROR: release migration begin binding conflict",
            },
          },
        },
      }),
    ).toBe("release migration begin binding conflict");

    const secret =
      "postgres://admin:do-not-print@private.example/db?token=do-not-print";
    const diagnostic = safeRehearsalStageErrorDiagnostic(
      "run_release_migration",
      new Error(`database failed at ${secret}`),
    );
    expect(diagnostic).toBe(
      '{"version":1,"code":"private_pg17_rehearsal_command_failed","phase":"rehearsal","exit":{"code":null,"signal":null},"metadata":{},"operatorHint":"Inspect the disposable rehearsal phase and local container state."}',
    );
    expect(diagnostic).not.toContain(secret);
    expect(diagnostic).not.toContain("do-not-print");
  });

  it.each([
    ["direct snake case", new Error("credential_supersecret123")],
    [
      "prefixed migration snake case",
      new Error("release_migration_password_hunter2"),
    ],
    [
      "nested snake case",
      {
        meta: { driverAdapterError: { message: "credential_supersecret123" } },
      },
    ],
    ["direct release text", new Error("release migration password hunter2")],
    [
      "nested P0001 release text",
      {
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: "P0001",
              originalMessage: "release migration password hunter2",
            },
          },
        },
      },
    ],
  ])("redacts adversarial %s diagnostics", (_case, error) => {
    const diagnostic = safeRehearsalStageErrorDiagnostic(
      "run_release_migration",
      error,
    );
    expect(diagnostic).toBe(
      '{"version":1,"code":"private_pg17_rehearsal_command_failed","phase":"rehearsal","exit":{"code":null,"signal":null},"metadata":{},"operatorHint":"Inspect the disposable rehearsal phase and local container state."}',
    );
    expect(diagnostic).not.toContain("credential_supersecret123");
    expect(diagnostic).not.toContain("release migration password hunter2");
    expect(diagnostic).not.toContain("release_migration_password_hunter2");
    expect(diagnostic).not.toContain("hunter2");
  });

  it("reports authority readiness drift without credential material", () => {
    expect(
      summarizeAuthorityReadinessMismatch({
        roleName: "reviewrouter_release_control",
        systemIdentifier: "123",
        databaseIdentity: {
          serverIdentity: "123",
          databaseIdentity: "456",
          databaseName: "review_router",
        },
        postgresMajor: 17,
        schemaVersion: 7,
        catalogVerifier: "sha256-catalog-v1",
        catalogFingerprint: "actual",
        expectedCatalogFingerprint: "expected",
        catalogExact: false,
        authorityAclExact: false,
        migrationManifest: [
          {
            migrationName: "000001_release_authority",
            byteVariant: "canonical",
          },
        ],
      }),
    ).toEqual({
      roleName: "reviewrouter_release_control",
      systemIdentifier: "123",
      databaseIdentity: {
        serverIdentity: "123",
        databaseIdentity: "456",
        databaseName: "review_router",
      },
      postgresMajor: 17,
      schemaVersion: 7,
      catalogVerifier: "sha256-catalog-v1",
      catalogFingerprintMatches: false,
      falseChecks: ["catalogExact", "authorityAclExact"],
      migrationManifest: [
        { migrationName: "000001_release_authority", byteVariant: "canonical" },
      ],
    });
  });

  it("classifies a denied catalog object without exposing surrounding stderr", () => {
    expect(
      safePostgresErrorClassification(
        "psql: ERROR: permission denied for table CodexOAuthSetupManifest\\nDETAIL: secret=value",
      ),
    ).toBe("permission denied for table CodexOAuthSetupManifest");
    expect(
      safePostgresErrorClassification(
        "psql: ERROR: permission denied for function internal_fn\\nCONTEXT: token=secret",
      ),
    ).toBe("permission denied for function internal_fn");
    expect(
      safePostgresErrorClassification(
        "psql: ERROR: public ownership convergence failed\nDETAIL: token=secret",
      ),
    ).toBe("public ownership convergence failed");
    expect(
      safePostgresErrorClassification(
        "psql: ERROR:  P0001: release migration executor runtime CONNECT gate mismatch\nDETAIL: token=secret",
      ),
    ).toBe("release migration executor runtime connect gate mismatch");
    expect(
      safePostgresErrorClassification(
        "psql: ERROR:  P0001: release migration V70-V73 live catalog digest mismatch: internal context redacted\nDETAIL: token=secret",
      ),
    ).toBe("release migration invariant rejected");
    expect(
      safePostgresErrorClassification(
        `psql: ERROR:  P0001: release migration target live completion mismatch:catalog_digest_observed\nDETAIL: expected=sha256:${"1".repeat(64)} observed=sha256:${"2".repeat(64)}\nCONTEXT: token=secret`,
      ),
    ).toBe(
      `release migration target live completion mismatch:catalog_digest_observed:expected=sha256:${"1".repeat(64)}:observed=sha256:${"2".repeat(64)}`,
    );
    expect(
      safePostgresErrorClassification(
        `psql: ERROR:  P0001: activation catalog policy mismatch\nDETAIL: sections=grants,roleReachability expected=sha256:${"3".repeat(64)} observed=sha256:${"4".repeat(64)}\nCONTEXT: token=secret`,
      ),
    ).toBe(
      `activation catalog policy mismatch:sections=grants,roleReachability:expected=sha256:${"3".repeat(64)}:observed=sha256:${"4".repeat(64)}`,
    );
    expect(
      safePostgresErrorClassification(
        "psql: ERROR:  P0001: codex_oauth_provider_identity_mismatch\nDETAIL: token=secret",
      ),
    ).toBe("postgres named invariant rejected");
    expect(
      safePostgresErrorClassification(
        'psql: ERROR:  42P01: relation "CodexOAuthSetupManifest" does not exist\nDETAIL: token=secret',
      ),
    ).toBe('relation "codexoauthsetupmanifest" does not exist');
    expect(
      safePostgresErrorClassification(
        'psql: ERROR:  0A000: unsupported operation near "secret"\nDETAIL: token=secret',
      ),
    ).toBe("postgres sqlstate 0A000");
  });

  it.each([
    [
      "direct named release invariant",
      "psql: ERROR: P0001: release_migration_password_hunter2",
    ],
    [
      "nested-looking named release invariant",
      "psql: ERROR: P0001: wrapper_release_migration_password_hunter2",
    ],
    [
      "direct named codex invariant",
      "psql: ERROR: P0001: codex_oauth_token_secret",
    ],
    [
      "nested-looking named codex invariant",
      "psql: ERROR: P0001: wrapper_codex_oauth_token_secret",
    ],
    [
      "arbitrary P0001 sentence",
      "psql: ERROR: P0001: release migration password hunter2",
    ],
    [
      "nested-looking arbitrary P0001 sentence",
      "psql: ERROR: P0001: wrapper release migration password hunter2",
    ],
  ])("does not publish attacker text from a %s", (_case, stderr) => {
    const classification = safePostgresErrorClassification(stderr);
    expect(classification).toBeDefined();
    expect(classification).not.toMatch(/password|hunter2|token|secret/u);
  });

  it("requires a strictly allowlisted activation catalog digest detail", () => {
    for (const detail of [
      `sections=grants,passwordHunter expected=sha256:${"3".repeat(64)} observed=sha256:${"4".repeat(64)}`,
      `sections=roleReachability,grants expected=sha256:${"3".repeat(64)} observed=sha256:${"4".repeat(64)}`,
      `sections=grants,grants expected=sha256:${"3".repeat(64)} observed=sha256:${"4".repeat(64)}`,
    ]) {
      const classification = safePostgresErrorClassification(
        `psql: ERROR: P0001: activation catalog policy mismatch\nDETAIL: ${detail}`,
      );
      expect(classification).toBe("postgres sqlstate P0001");
      expect(classification).not.toMatch(/password|hunter2|token|secret/u);
    }
  });
  it("requires explicit opt-in and immutable PG16.13/PG17 images", () => {
    expect(
      validateRehearsalConfiguration({
        REVIEW_ROUTER_PRIVATE_PG17_REHEARSAL: "1",
        REVIEW_ROUTER_REHEARSAL_PG16_IMAGE: `postgres:16.13-bookworm@sha256:${digest}`,
        REVIEW_ROUTER_REHEARSAL_PG17_IMAGE: `postgres:17.5-bookworm@sha256:${digest}`,
      }),
    ).toEqual({
      sourceImage: `postgres:16.13-bookworm@sha256:${digest}`,
      targetImage: `postgres:17.5-bookworm@sha256:${digest}`,
    });
    expect(() =>
      validateRehearsalConfiguration({
        REVIEW_ROUTER_PRIVATE_PG17_REHEARSAL: "1",
        REVIEW_ROUTER_REHEARSAL_PG16_IMAGE: "postgres:16",
        REVIEW_ROUTER_REHEARSAL_PG17_IMAGE: "postgres:17",
      }),
    ).toThrow("private_pg17_rehearsal_immutable_images_required");
  });
  it("cannot accidentally target external infrastructure", () => {
    expect(() => validateRehearsalConfiguration({})).toThrow(
      "private_pg17_rehearsal_explicit_opt_in_required",
    );
  });
  it("waits for the asynchronous control-plane attestation before mutation", async () => {
    const statuses = [503, 503, 200];
    const sleep = vi.fn().mockResolvedValue(undefined);

    await expect(
      waitForRehearsalControlReady(async () => statuses.shift() ?? 503, {
        maxAttempts: 3,
        intervalMilliseconds: 1,
        sleep,
      }),
    ).resolves.toBeUndefined();
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("bounds a control-plane attestation that never becomes ready", async () => {
    await expect(
      waitForRehearsalControlReady(async () => 503, {
        maxAttempts: 2,
        intervalMilliseconds: 1,
        sleep: vi.fn().mockResolvedValue(undefined),
      }),
    ).rejects.toThrow("private_pg17_rehearsal_control_readiness_timeout");
  });
  it("requires reviewed catalog authorization before rehearsal activation", () => {
    expect(rehearsalActivationCatalogPolicyAuthorization).toEqual(
      reviewedActivationCatalogPolicyDigests,
    );
    if (
      canonicalActivationCatalogPolicyTrustRootReadiness.status === "blocked"
    ) {
      expect(() =>
        authorizeCanonicalActivationCatalogPolicies(
          rehearsalActivationCatalogPolicyAuthorization,
        ),
      ).toThrow("activation_catalog_policy_digest_mismatch");
      expect(() =>
        authorizeCanonicalActivationCatalogPolicies(
          canonicalActivationCatalogPolicyDigests,
        ),
      ).toThrow(
        `activation_catalog_policy_trust_root_blocked:${canonicalActivationCatalogPolicyTrustRootReadiness.reason}`,
      );
    } else {
      expect(rehearsalActivationCatalogPolicyAuthorization).toEqual(
        canonicalActivationCatalogPolicyDigests,
      );
      expect(
        authorizeCanonicalActivationCatalogPolicies(
          rehearsalActivationCatalogPolicyAuthorization,
        ),
      ).toEqual(canonicalActivationCatalogPolicies);
    }
  });
  it("allows loaded disposable catalog observations without changing production timing", () => {
    expect(rehearsalReadinessPolicy).toEqual({
      poolWaitMilliseconds: 5_000,
      lockTimeoutMilliseconds: 5_000,
      statementTimeoutMilliseconds: 45_000,
      transactionTimeoutMilliseconds: 50_000,
      observationDeadlineMilliseconds: 60_000,
      leaseMilliseconds: 900_000,
      refreshAfterMilliseconds: 600_000,
    });
  });
  it("leaves bootstrap demotion exclusively to canonical role provisioning", () => {
    const setup = disposablePg17CanonicalRoleBootstrapSetupSql();

    expect(Object.keys(setup)).toEqual([
      "publicTableAclCanonicalization",
      "activationAuthorityProvisioning",
    ]);
    expect(setup).not.toHaveProperty("bootstrapDemotion");
  });
  it("keeps comment-token custody in the disposable runtime role contract", () => {
    expect(disposableSqlConfiguration().roles).toContainEqual({
      role: "comment-token-custody",
      username: "reviewrouter_comment_token_custody",
      password: "disposable-custody",
    });

    const foundation = disposablePg17TargetRoleFoundationSql();
    expect(foundation).toContain(
      "CREATE ROLE reviewrouter_comment_token_custody LOGIN PASSWORD 'disposable-custody'",
    );
    expect(foundation).toContain(
      "GRANT reviewrouter_comment_token_custody TO reviewrouter_role_bootstrap WITH ADMIN TRUE",
    );
    expect(foundation).toContain(
      "CREATE ROLE reviewrouter_release_schema_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS",
    );
  });
  it("models the published authority roles before source migrations", () => {
    const foundation = disposablePg16SourceAuthorityRoleFoundationSql();

    expect(
      foundation
        .match(/CREATE\s+ROLE\s+[^;]+;/gu)
        ?.map((statement) => statement.replace(/\s+/gu, " ")),
    ).toEqual([
      "CREATE ROLE reviewrouter_release_migration LOGIN PASSWORD 'disposable-release' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;",
      "CREATE ROLE reviewrouter_release_schema_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;",
    ]);
  });
  it("provisions the live authority pair before retained source migrations", () => {
    const authorityTopology = disposablePg16SourceAuthorityRoleFoundationSql();

    expect(authorityTopology).toContain(
      "CREATE ROLE reviewrouter_release_migration LOGIN",
    );
    expect(authorityTopology).toContain(
      "CREATE ROLE reviewrouter_release_schema_owner",
    );
    expect(authorityTopology).toContain(
      "NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS",
    );
    expect(authorityTopology).not.toContain("GRANT ");

    const source = readFileSync(
      new URL("./rehearse-private-pg17-rollout.mjs", import.meta.url),
      "utf8",
    );
    expect(
      source.indexOf(
        "sql(source, disposablePg16SourceAuthorityRoleFoundationSql())",
      ),
    ).toBeLessThan(source.indexOf("const sourceMigration = spawnSync("));

    const assertion = assertDisposablePreReleaseAuthorityTopologySql();
    expect(assertion).toContain(
      "ReviewProviderScopeConcurrencyControl_baseline_closed",
    );
    expect(assertion).toContain("rolname = 'reviewrouter_release_migration'");
    expect(assertion).toContain(
      "rolname = 'reviewrouter_release_schema_owner'",
    );
    expect(assertion).toContain("AND rolcanlogin AND rolinherit");
    expect(assertion).toContain("AND NOT rolcanlogin AND rolinherit");
    expect(assertion).toContain(
      "public.reviewrouter_provider_scope_concurrency_snapshot()",
    );
    expect(assertion).toContain(
      "IS DISTINCT FROM 'reviewrouter_release_schema_owner'",
    );
    expect(assertion).toContain(
      "private_pg17_rehearsal_source_authority_topology_drift",
    );
    expect(
      source.indexOf(
        "sql(source, assertDisposablePreReleaseAuthorityTopologySql())",
      ),
    ).toBeGreaterThan(source.indexOf("if (sourceMigration.status !== 0"));
    expect(
      source.indexOf(
        "sql(source, assertDisposablePreReleaseAuthorityTopologySql())",
      ),
    ).toBeLessThan(source.indexOf("const baselinePrincipalInventory"));
  });
  it("asserts and transactionally exercises the restored operator surface", () => {
    const assertion = assertDisposableProviderScopeConcurrencyAuthoritySql();
    expect(assertion).toContain("routine_count <> 5");
    expect(assertion).toContain("canonical_count <> 5");
    expect(assertion).toContain("explicit_execute_count <> 9");
    expect(assertion).toContain("owner_execute_count <> 5");
    expect(assertion).toContain("release_execute_count <> 4");
    expect(assertion).toContain("canonical_execute_count <> 9");
    expect(assertion).toContain(
      "owner.rolname = 'reviewrouter_release_schema_owner'",
    );
    expect(assertion).toContain("routine.prosecdef");
    expect(assertion).toContain(
      "routine.proconfig = ARRAY['search_path=pg_catalog, public']::text[]",
    );
    expect(assertion).toContain("'reviewrouter_activation_permit_installer'");
    expect(assertion).toContain("'reviewrouter_activation_receipt_reader'");
    expect(assertion).toContain("'reviewrouter_role_bootstrap'");
    expect(assertion).toContain("acl.grantor = routine.proowner");
    expect(assertion).toContain("AND NOT acl.is_grantable");
    expect(assertion).not.toContain("AND acl.is_grantable");
    expect(assertion).toContain(
      "private_pg17_rehearsal_provider_scope_concurrency_authority_failed",
    );

    const exercise = disposableProviderScopeConcurrencyExerciseSql();
    expect(exercise).toContain("\\set ON_ERROR_STOP on\nBEGIN;");
    expect(exercise).toContain(
      "reviewrouter_provider_scope_concurrency_status()",
    );
    expect(exercise).toContain(
      "reviewrouter_provider_scope_concurrency_activate()",
    );
    expect(exercise).toContain(
      "reviewrouter_provider_scope_concurrency_close_for_rollback()",
    );
    expect(exercise).toContain(
      "reviewrouter_provider_scope_concurrency_verify_rollback()",
    );
    expect(exercise.trimEnd().endsWith("ROLLBACK;")).toBe(true);

    const source = readFileSync(
      new URL("./rehearse-private-pg17-rollout.mjs", import.meta.url),
      "utf8",
    );
    const bootstrap = source.indexOf(
      "executeCanonicalRoleBootstrap(\n          facts.canonicalEnv",
    );
    const adversarialSetup = source.indexOf(
      "disposableProviderScopeConcurrencyAdversarialAclSql()",
      source.indexOf("bootstrapTargetRoles: async () =>"),
    );
    const exerciseCall = source.indexOf(
      '"exercise_provider_scope_concurrency_authority"',
    );
    const postBootstrapReadiness = source.indexOf(
      'assertTargetActivationReadiness("post_bootstrap", true)',
    );
    expect(adversarialSetup).toBeGreaterThan(
      source.indexOf("facts.assertCanonicalBootstrapPrivileged()"),
    );
    expect(adversarialSetup).toBeLessThan(bootstrap);
    expect(exerciseCall).toBeGreaterThan(bootstrap);
    expect(exerciseCall).toBeLessThan(postBootstrapReadiness);
    expect(
      source
        .slice(exerciseCall, postBootstrapReadiness)
        .match(/assertDisposableProviderScopeConcurrencyAuthoritySql\(\)/gu),
    ).toHaveLength(1);
    expect(
      source
        .slice(bootstrap, exerciseCall)
        .match(/assertDisposableProviderScopeConcurrencyAuthoritySql\(\)/gu),
    ).toHaveLength(1);

    const adversarial = disposableProviderScopeConcurrencyAdversarialAclSql();
    expect(adversarial).toContain(
      "TO reviewrouter_provider_administrator WITH GRANT OPTION",
    );
    expect(adversarial).toContain(
      "SET ROLE reviewrouter_provider_administrator",
    );
    expect(adversarial).toContain("TO reviewrouter_api;");
    expect(adversarial).toContain(
      "acl.grantor =\n             'reviewrouter_provider_administrator'::regrole",
    );
    expect(adversarial).toContain("AND acl.is_grantable");
    expect(adversarial).toContain("AND NOT acl.is_grantable");
    expect(adversarial).toContain(
      "private_pg17_rehearsal_adversarial_operator_acl_setup_failed",
    );
  });
  it("enables capture-only for exact opt-in 1 and an exact disposable identity", () => {
    const repository = gitCustodyFixture();
    try {
      const identity = "rr-disposable-production-shaped-capture";
      const captureBaseCommit = repository.base;
      const auditedHead = repository.head;
      expect(
        resolveRehearsalCaptureOnlyConfiguration(
          {
            REVIEW_ROUTER_PRIVATE_PG17_ACTIVATION_CATALOG_POLICY_CAPTURE_ONLY:
              "1",
            REVIEW_ROUTER_ACTIVATION_CATALOG_DISPOSABLE_DATABASE_IDENTITY:
              identity,
            REVIEW_ROUTER_ACTIVATION_CATALOG_CAPTURE_BASE_COMMIT:
              captureBaseCommit,
            REVIEW_ROUTER_ACTIVATION_CATALOG_AUDITED_HEAD: auditedHead,
          },
          repository.root,
        ),
      ).toEqual({
        disposableDatabaseIdentity: identity,
        captureBaseCommit,
        auditedHead,
      });
      for (const value of [undefined, "0", "true", "01"])
        expect(
          resolveRehearsalCaptureOnlyConfiguration(
            {
              REVIEW_ROUTER_PRIVATE_PG17_ACTIVATION_CATALOG_POLICY_CAPTURE_ONLY:
                value,
              REVIEW_ROUTER_ACTIVATION_CATALOG_DISPOSABLE_DATABASE_IDENTITY:
                identity,
              REVIEW_ROUTER_ACTIVATION_CATALOG_CAPTURE_BASE_COMMIT:
                captureBaseCommit,
              REVIEW_ROUTER_ACTIVATION_CATALOG_AUDITED_HEAD: auditedHead,
            },
            repository.root,
          ),
        ).toBeUndefined();
      expect(() =>
        resolveRehearsalCaptureOnlyConfiguration(
          {
            REVIEW_ROUTER_PRIVATE_PG17_ACTIVATION_CATALOG_POLICY_CAPTURE_ONLY:
              "1",
            REVIEW_ROUTER_ACTIVATION_CATALOG_DISPOSABLE_DATABASE_IDENTITY:
              "production",
            REVIEW_ROUTER_ACTIVATION_CATALOG_CAPTURE_BASE_COMMIT:
              captureBaseCommit,
            REVIEW_ROUTER_ACTIVATION_CATALOG_AUDITED_HEAD: auditedHead,
          },
          repository.root,
        ),
      ).toThrow(
        "activation_catalog_policy_candidate_disposable_identity_required",
      );
      expect(() =>
        resolveRehearsalCaptureOnlyConfiguration(
          {
            REVIEW_ROUTER_PRIVATE_PG17_ACTIVATION_CATALOG_POLICY_CAPTURE_ONLY:
              "1",
            REVIEW_ROUTER_ACTIVATION_CATALOG_DISPOSABLE_DATABASE_IDENTITY:
              identity,
            REVIEW_ROUTER_ACTIVATION_CATALOG_CAPTURE_BASE_COMMIT: auditedHead,
            REVIEW_ROUTER_ACTIVATION_CATALOG_AUDITED_HEAD: auditedHead,
          },
          repository.root,
        ),
      ).toThrow("activation_catalog_policy_git_review_range_invalid");
    } finally {
      repository.cleanup();
    }
  });
  it("rejects capture against a durable or source database target", () => {
    expect(() =>
      assertDisposableCaptureTarget({
        createdContainers: ["rr-source", "rr-authority"],
        sourceContainer: "rr-source",
        targetContainer: "durable-configured-database",
      }),
    ).toThrow(
      "activation_catalog_policy_candidate_disposable_attestation_required",
    );
    expect(() =>
      assertDisposableCaptureTarget({
        createdContainers: ["rr-source"],
        sourceContainer: "rr-source",
        targetContainer: "rr-source",
      }),
    ).toThrow(
      "activation_catalog_policy_candidate_disposable_attestation_required",
    );
    expect(
      assertDisposableCaptureTarget({
        createdContainers: ["rr-source", "rr-target"],
        sourceContainer: "rr-source",
        targetContainer: "rr-target",
      }),
    ).toBeUndefined();
  });
  it("binds an emitted candidate to the exact disposable capture checkpoint", () => {
    const artifact = {
      kind: "reviewrouter-activation-catalog-policy-artifact-candidate",
      version: 1,
      liveCatalogDigest: `sha256:${"c".repeat(64)}`,
      policies: {},
    };
    const candidate = {
      commitSha: "a".repeat(40),
      databaseIdentity: "127.0.0.1:5432/review_router",
      manifestIdentity: canonicalReleaseMigrationArtifact.postManifestIdentity,
      projectionSha256: `sha256:${"b".repeat(64)}`,
    };
    expect(
      createActivationCatalogCaptureCheckpoint({
        artifact,
        candidate,
        configuredDatabaseIdentity: candidate.databaseIdentity,
        disposableIdentity: "rr-disposable-candidate-test",
        systemIdentifier: "7612345678901234567",
        recoveryWitnessSha256: "d".repeat(64),
        captureBaseCommit: "9".repeat(40),
        auditedHead: candidate.commitSha,
      }),
    ).toEqual({
      kind: "reviewrouter-activation-catalog-policy-artifact-candidate",
      version: 2,
      policies: artifact.policies,
      capture: {
        commitSha: candidate.commitSha,
        postManifestIdentity: candidate.manifestIdentity,
        database: {
          disposableIdentity: "rr-disposable-candidate-test",
          configuredIdentity: candidate.databaseIdentity,
          systemIdentifier: "7612345678901234567",
          recoveryWitnessSha256: "d".repeat(64),
        },
        projection: {
          sha256: candidate.projectionSha256,
          observedDigest: artifact.liveCatalogDigest,
        },
        custody: {
          captureBaseCommit: "9".repeat(40),
          auditedHead: candidate.commitSha,
          evidenceSha256: expect.stringMatching(/^sha256:[a-f0-9]{64}$/u),
        },
      },
    });
    expect(artifact.liveCatalogDigest).not.toBe(
      canonicalReleaseMigrationArtifact.postCatalogDigest,
    );
    expect(() =>
      createActivationCatalogCaptureCheckpoint({
        artifact,
        candidate,
        configuredDatabaseIdentity: candidate.databaseIdentity,
        disposableIdentity: "production",
        systemIdentifier: "7612345678901234567",
        recoveryWitnessSha256: "d".repeat(64),
        captureBaseCommit: "9".repeat(40),
        auditedHead: candidate.commitSha,
      }),
    ).toThrow("activation_catalog_policy_capture_binding_invalid");
    expect(() =>
      createActivationCatalogCaptureCheckpoint({
        artifact,
        candidate,
        configuredDatabaseIdentity: "127.0.0.1:6432/cross_run_review_router",
        disposableIdentity: "rr-disposable-candidate-test",
        systemIdentifier: "7612345678901234567",
        recoveryWitnessSha256: "d".repeat(64),
        captureBaseCommit: "9".repeat(40),
        auditedHead: candidate.commitSha,
      }),
    ).toThrow("activation_catalog_policy_capture_binding_invalid");
    expect(() =>
      createActivationCatalogCaptureCheckpoint({
        artifact,
        candidate: undefined,
        configuredDatabaseIdentity: candidate.databaseIdentity,
        disposableIdentity: "rr-disposable-candidate-test",
        systemIdentifier: "7612345678901234567",
        recoveryWitnessSha256: "d".repeat(64),
        captureBaseCommit: "9".repeat(40),
        auditedHead: candidate.commitSha,
      }),
    ).toThrow("activation_catalog_policy_capture_binding_invalid");
    expect(() =>
      createActivationCatalogCaptureCheckpoint({
        artifact,
        candidate,
        configuredDatabaseIdentity: candidate.databaseIdentity,
        disposableIdentity: "rr-disposable-candidate-test",
        systemIdentifier: "7612345678901234567",
        recoveryWitnessSha256: "d".repeat(64),
        captureBaseCommit: "9".repeat(40),
        auditedHead: "e".repeat(40),
      }),
    ).toThrow("activation_catalog_policy_capture_binding_invalid");
  });
  it("stops the capture-only branch before target staging", async () => {
    const candidate = Object.freeze({ kind: "candidate", version: 1 });
    const captureCandidate = vi.fn(async () => candidate);
    const stageTargetServices = vi.fn();

    await expect(
      routeRehearsalAfterReleaseMigration({
        captureOnly: { disposableDatabaseIdentity: "rr-disposable-test" },
        captureCandidate,
        stageTargetServices,
      }),
    ).resolves.toEqual({ mode: "capture-only", candidate });
    expect(captureCandidate).toHaveBeenCalledOnce();
    expect(stageTargetServices).not.toHaveBeenCalled();
  });
  it("uses a narrow transactional and asserted capture-only fixture cleanup", () => {
    const sql = captureOnlyRehearsalFixtureCleanupSql();
    const objectCleanup = sql.indexOf(
      "DROP TABLE IF EXISTS public.rehearsal_items CASCADE",
    );
    const postCleanupAssertions = sql.indexOf("DO $capture_fixture_cleanup$");
    expect(sql.startsWith("\\set ON_ERROR_STOP on\n")).toBe(true);
    expect(sql).toContain("BEGIN;");
    expect(sql).toContain(
      "DROP TABLE IF EXISTS public.rehearsal_items CASCADE",
    );
    expect(sql).toContain("DROP SCHEMA IF EXISTS app_private CASCADE");
    expect(sql).toContain("to_regclass('public.rehearsal_items')");
    expect(sql).toContain("relation.relkind='S'");
    expect(sql).toContain("relation.relkind='i'");
    expect(sql).toContain("object_type.typname LIKE 'rehearsal_items%'");
    expect(sql).toContain("to_regnamespace('app_private')");
    expect(sql).toContain("to_regrole('rehearsal_writer')");
    expect(sql).toContain("capture-only rehearsal role unexpectedly present");
    expect(sql).toContain("capture-only rehearsal fixture cleanup incomplete");
    expect(sql).toContain("COMMIT;");
    expect(
      sql.indexOf("capture-only rehearsal role unexpectedly present"),
    ).toBeLessThan(objectCleanup);
    for (const assertion of [
      "to_regclass('public.rehearsal_items')",
      "relation.relkind='S'",
      "relation.relkind='i'",
      "object_type.typname LIKE 'rehearsal_items%'",
      "to_regnamespace('app_private')",
      "to_regrole('rehearsal_writer')",
    ])
      expect(sql.indexOf(assertion, postCleanupAssertions)).toBeGreaterThan(-1);
    expect(sql).not.toMatch(
      /(?:REVOKE[^;]*FROM|DROP ROLE)[^;]*rehearsal_writer/u,
    );
    expect(sql).not.toMatch(/DROP SCHEMA (?:public|reviewrouter_)/u);
  });
  it("delegates capture-only fixture cleanup to the attested disposable admin adapter", () => {
    const executeSql = vi.fn(() => "cleaned");

    expect(
      cleanupCaptureOnlyRehearsalFixtures({
        executeSql,
      }),
    ).toBe("cleaned");
    expect(executeSql).toHaveBeenCalledWith(
      captureOnlyRehearsalFixtureCleanupSql(),
    );

    const failure = new Error("must be owner of table rehearsal_items");
    expect(() =>
      cleanupCaptureOnlyRehearsalFixtures({
        executeSql: vi.fn(() => {
          throw failure;
        }),
      }),
    ).toThrow(failure);
  });
  it("runs capture-only through the authoritative migration use case without staging", async () => {
    const calls: string[] = [];
    const transition = Object.freeze({
      transitionSha256: `sha256:${"1".repeat(64)}`,
      migrationArtifactDigest: `sha256:${"2".repeat(64)}`,
      postManifestIdentity: `sha256:${"3".repeat(64)}`,
      postCatalogDigest: `sha256:${"4".repeat(64)}`,
    });
    const artifact = Object.freeze({
      kind: "reviewrouter-activation-catalog-policy-artifact-candidate",
      version: 1,
      liveCatalogDigest: transition.postCatalogDigest,
      policies: Object.freeze({}),
    });
    const candidate = createActivationCatalogCaptureCheckpoint({
      artifact,
      candidate: {
        commitSha: "a".repeat(40),
        databaseIdentity: "127.0.0.1:5432/review_router",
        manifestIdentity: transition.postManifestIdentity,
        projectionSha256: `sha256:${"5".repeat(64)}`,
      },
      configuredDatabaseIdentity: "127.0.0.1:5432/review_router",
      disposableIdentity: "rr-disposable-authoritative-test",
      systemIdentifier: "7612345678901234567",
      recoveryWitnessSha256: "6".repeat(64),
      captureBaseCommit: "9".repeat(40),
      auditedHead: "a".repeat(40),
    });
    const migratedRollout = Object.freeze({
      targetManifestPhase: "post_migration",
      migrationTransition: transition,
      receipts: [
        {
          step: "run_release_migration",
          ...transition,
          migrationChecksum: transition.postManifestIdentity,
        },
      ],
    });
    const runReleaseMigration = vi.fn(async () => {
      calls.push("rollout-use-case-cas");
      return migratedRollout;
    });
    const prepareCapture = vi.fn(async () => {
      calls.push("prepare-capture");
    });
    const captureCandidate = vi.fn(async () => {
      calls.push("capture-candidate");
      return candidate;
    });
    const stageTargetServices = vi.fn(async () => {
      calls.push("stage-target-services");
      return { phase: "staged" };
    });
    const runStage = vi.fn(async (name, operation) => {
      calls.push(`stage:${name}`);
      return operation();
    });

    await expect(
      runRehearsalReleaseMigration({
        captureOnly: { disposableDatabaseIdentity: "rr-disposable-test" },
        rollout: { phase: "pre-migration" },
        runStage,
        runReleaseMigration,
        prepareCapture,
        captureCandidate,
        stageTargetServices,
      }),
    ).resolves.toEqual({
      mode: "capture-only",
      candidate,
    });
    expect(calls).toEqual([
      "stage:prepare_activation_catalog_capture",
      "prepare-capture",
      "stage:run_release_migration",
      "rollout-use-case-cas",
      "stage:capture_activation_catalog_policy",
      "capture-candidate",
    ]);
    expect(prepareCapture).toHaveBeenCalledOnce();
    expect(runReleaseMigration).toHaveBeenCalledOnce();
    expect(stageTargetServices).not.toHaveBeenCalled();
  });
  it("captures after an exact disposable catalog-digest mismatch without staging or promotion", async () => {
    const candidate = createActivationCatalogCaptureCheckpoint({
      artifact: {
        kind: "reviewrouter-activation-catalog-policy-artifact-candidate",
        version: 1,
        liveCatalogDigest: `sha256:${"3".repeat(64)}`,
        policies: {},
      },
      candidate: {
        commitSha: "a".repeat(40),
        databaseIdentity: "127.0.0.1:5432/review_router",
        manifestIdentity: `sha256:${"1".repeat(64)}`,
        projectionSha256: `sha256:${"2".repeat(64)}`,
      },
      configuredDatabaseIdentity: "127.0.0.1:5432/review_router",
      disposableIdentity: "rr-disposable-sentinel-test",
      systemIdentifier: "7612345678901234567",
      recoveryWitnessSha256: "4".repeat(64),
      captureBaseCommit: "9".repeat(40),
      auditedHead: "a".repeat(40),
    });
    const captureCandidate = vi.fn(async () => candidate);
    const stageTargetServices = vi.fn();
    const prepareCapture = vi.fn();
    const runReleaseMigration = vi.fn(async () => {
      throw new Error("activation_catalog_policy_capture_ready");
    });

    await expect(
      runRehearsalReleaseMigration({
        captureOnly: { disposableDatabaseIdentity: "rr-disposable-test" },
        rollout: { phase: "pre-migration" },
        runStage: vi.fn(async (_name, operation) => operation()),
        runReleaseMigration,
        prepareCapture,
        captureCandidate,
        stageTargetServices,
      }),
    ).resolves.toEqual({ mode: "capture-only", candidate });
    expect(prepareCapture).toHaveBeenCalledOnce();
    expect(captureCandidate).toHaveBeenCalledOnce();
    expect(stageTargetServices).not.toHaveBeenCalled();
  });
  it("returns real-flow checkpoints accepted as an independent capture pair", async () => {
    const artifact = Object.freeze({
      kind: "reviewrouter-activation-catalog-policy-artifact-candidate",
      version: 1,
      liveCatalogDigest: `sha256:${"3".repeat(64)}`,
      policies: Object.freeze({
        preactivation: Object.freeze({}),
        activated: Object.freeze({}),
      }),
    });
    const produce = async (
      configuredDatabaseIdentity: string,
      disposableIdentity: string,
      systemIdentifier: string,
    ) => {
      const migrationCandidate = Object.freeze({
        commitSha: "a".repeat(40),
        databaseIdentity: configuredDatabaseIdentity,
        manifestIdentity: `sha256:${"1".repeat(64)}`,
        projectionSha256: `sha256:${"2".repeat(64)}`,
      });
      const result = await runRehearsalReleaseMigration({
        captureOnly: { disposableDatabaseIdentity: disposableIdentity },
        rollout: { phase: "pre-migration" },
        runStage: async (_name, operation) => operation(),
        prepareCapture: async () => undefined,
        runReleaseMigration: async () => {
          expect(migrationCandidate.databaseIdentity).toBe(
            configuredDatabaseIdentity,
          );
          throw new Error("activation_catalog_policy_capture_ready");
        },
        captureCandidate: async () =>
          createActivationCatalogCaptureCheckpoint({
            artifact,
            candidate: migrationCandidate,
            configuredDatabaseIdentity,
            disposableIdentity,
            systemIdentifier,
            recoveryWitnessSha256: "4".repeat(64),
            captureBaseCommit: "9".repeat(40),
            auditedHead: migrationCandidate.commitSha,
          }),
        stageTargetServices: vi.fn(),
      });
      return result.candidate;
    };

    const first = await produce(
      "127.0.0.1:5432/review_router",
      "rr-disposable-pair-first",
      "7612345678901234567",
    );
    const second = await produce(
      "127.0.0.1:6432/review_router",
      "rr-disposable-pair-second",
      "7612345678901234568",
    );
    expect(
      assertActivationCatalogCapturePair(
        { value: first, bytes: 1, sha256: "first" },
        { value: second, bytes: 1, sha256: "second" },
      ).selected,
    ).toBe(first);
    expect(first).toMatchObject({
      version: 2,
      capture: {
        commitSha: "a".repeat(40),
        postManifestIdentity: `sha256:${"1".repeat(64)}`,
        projection: {
          sha256: `sha256:${"2".repeat(64)}`,
          observedDigest: `sha256:${"3".repeat(64)}`,
        },
        database: {
          configuredIdentity: "127.0.0.1:5432/review_router",
          disposableIdentity: "rr-disposable-pair-first",
          systemIdentifier: "7612345678901234567",
          recoveryWitnessSha256: "4".repeat(64),
        },
      },
    });
  });
  it("fails closed before migration when capture attestation preparation fails", async () => {
    const failure = new Error("capture_attestation_preparation_failed");
    const runReleaseMigration = vi.fn();
    const captureCandidate = vi.fn();

    await expect(
      runRehearsalReleaseMigration({
        captureOnly: { disposableDatabaseIdentity: "rr-disposable-test" },
        rollout: { phase: "pre-migration" },
        runStage: vi.fn(async (_name, operation) => operation()),
        runReleaseMigration,
        prepareCapture: vi.fn(async () => {
          throw failure;
        }),
        captureCandidate,
        stageTargetServices: vi.fn(),
      }),
    ).rejects.toBe(failure);
    expect(runReleaseMigration).not.toHaveBeenCalled();
    expect(captureCandidate).not.toHaveBeenCalled();
  });
  it("keeps normal migration in the rollout use case and stages its result", async () => {
    const preMigrationRollout = Object.freeze({ phase: "pre-migration" });
    const transition = Object.freeze({
      transitionSha256: `sha256:${"1".repeat(64)}`,
      migrationArtifactDigest: `sha256:${"2".repeat(64)}`,
      postManifestIdentity: `sha256:${"3".repeat(64)}`,
      postCatalogDigest: `sha256:${"4".repeat(64)}`,
    });
    const migratedRollout = Object.freeze({
      phase: "migrated",
      targetManifestPhase: "post_migration",
      migrationTransition: transition,
      receipts: [
        {
          step: "run_release_migration",
          ...transition,
          migrationChecksum: transition.postManifestIdentity,
        },
      ],
    });
    const stagedRollout = Object.freeze({ phase: "staged" });
    const runReleaseMigration = vi.fn(async () => migratedRollout);
    const prepareCapture = vi.fn();
    const captureCandidate = vi.fn();
    const stageTargetServices = vi.fn(async () => stagedRollout);
    const runStage = vi.fn(async (_name, operation) => operation());

    await expect(
      runRehearsalReleaseMigration({
        captureOnly: undefined,
        rollout: preMigrationRollout,
        runStage,
        runReleaseMigration,
        prepareCapture,
        captureCandidate,
        stageTargetServices,
      }),
    ).resolves.toEqual({ mode: "rollout", rollout: stagedRollout });
    expect(runStage).toHaveBeenCalledWith(
      "run_release_migration",
      runReleaseMigration,
    );
    expect(runReleaseMigration).toHaveBeenCalledOnce();
    expect(prepareCapture).not.toHaveBeenCalled();
    expect(captureCandidate).not.toHaveBeenCalled();
    expect(stageTargetServices).toHaveBeenCalledWith(migratedRollout);
  });
  it("attempts every cleanup even when an earlier cleanup fails", async () => {
    const calls: string[] = [];
    const close = vi.fn(async () => {
      calls.push("control");
      throw new Error("close_failed");
    });
    const disconnect = vi.fn(async () => calls.push("database"));
    const docker = vi.fn((...args: string[]) => {
      calls.push(args.join(":"));
      if (args[0] === "rm") throw new Error("container_failed");
    });
    const removeDirectory = vi.fn(() => calls.push("directory"));

    await expect(
      cleanupDisposableRehearsalResources({
        releaseControl: { close },
        prismaClients: [{ $disconnect: disconnect }],
        createdContainers: ["source", "target"],
        networkCreated: true,
        network: "network",
        directory: "/tmp/disposable-rehearsal-test",
        docker,
        removeDirectory,
      }),
    ).rejects.toThrow("close_failed");
    expect(calls).toEqual([
      "control",
      "database",
      "rm:--force:target",
      "rm:--force:source",
      "network:rm:network",
      "directory",
    ]);
  });
  it("keeps an explicit fail-closed PG16 pre-release migration boundary", () => {
    const migrationNames = readdirSync(
      "packages/platform/db/prisma/migrations",
      { withFileTypes: true },
    )
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    // The new application-only Claude CHECK is excluded from the historical
    // signed checkout160 manifest, but included in the live source boundary.
    const currentMigrationNames = migrationNames.filter(
      (name) =>
        name !== "000157_claude_code_api_key_secret" &&
        name !== "000158_review_run_allocation_provider_quota" &&
        name !== "000159_producer_reviewer_plan_v2" &&
        name !== "000160_personal_credential_import_method" &&
        name !== "000161_github_authorization_revision" &&
        name !== "000161_native_connection_intent" &&
        name !== "000162_inventory_ruleset_revisions" &&
        name !== "000163_usage_retention_index" &&
        name !== "000164_ruleset_create_uncertainty" &&
        name !== "000165_attested_model_request_retry" &&
        name !== "000165_installation_sync_latest_index" &&
        name !== "000165_webhook_effect_fence" &&
        name !== "000166_repository_health_latest_index" &&
        name !== "000167_webhook_recovery_intent" &&
        name !== "000168_webhook_receipt_order_indexes" &&
        name !== "000169_central_identity_sessions" &&
        name !== "000169_review_resolution_repository_lock" &&
        name !== "000170_github_connection_consent" &&
        name !== "000170_installation_runtime_authority" &&
        name !== "000171_repository_webhook_mutation_authority" &&
        name !== "000172_central_identity_lifecycle_inbox" &&
        name !== "000173_review_scheduling_pause" &&
        name !== "000174_central_owner_adoption" &&
        name !== "000175_gitlab_inventory_apply" &&
        name !== "000176_gitlab_account_connection" &&
        name !== "000177_gitlab_setup_consent" &&
        name !== "000178_gitlab_publisher_rotation" &&
        name !== "000179_gitlab_protected_review_config" &&
        name !== "000180_gitlab_publisher_custody" &&
        name !== "000181_gitlab_review_target_branch" &&
        name !== "000182_gitlab_submission_receipt" &&
        name !== "000183_gitlab_webhook_create_fence" &&
        name !== "000184_gitlab_webhook_scope" &&
        name !== "000185_gitlab_automation_custody" &&
        name !== "000186_gitlab_inventory_rename" &&
        name !== "000187_gitlab_permission_suspension" &&
        name !== "000188_gitlab_runtime_image_receipt" &&
        name !== "000189_gitlab_publication_custody" &&
        name !== "000190_gitlab_activation_publisher" &&
        name !== "000191_gitlab_publisher_rotation_worker" &&
        name !== "000192_gitlab_webhook_readiness" &&
        name !== "000193_gitlab_managed_review_branch" &&
        name !== "000194_gitlab_publication_managed_branch" &&
        name !== "000195_gitlab_namespace_workspaces" &&
        name !== "000196_auth_session_renewal" &&
        name !== "000197_gitlab_managed_branch_update" &&
        name !== "000198_gitlab_revoked_publication_reconcile" &&
        name !== "000199_gitlab_instance_scope" &&
        name !== "000200_gitlab_instance_registry" &&
        name !== "000201_gitlab_worker_instances" &&
        name !== "000203_gitlab_managed_branch_runner_tag" &&
        name !== "000204_gitlab_automatic_app_registration" &&
        name !== "000205_gitlab_review_evidence" &&
        name !== "000208_gitlab_project_transfer_fence" &&
        name !== "000209_finding_pair_commitment" &&
        name !== "000210_finding_pair_hold" &&
        name !== "000211_finding_pair_hold_fence" &&
        name !== "000212_review_run_snapshot_v6" &&
        name !== "000213_review_run_gateway_v6_binding" &&
        name !== "000214_review_run_snapshot_v6_nonpair" &&
        name !== "000215_producer_finding_pair_profile" &&
        name !== "000216_review_run_snapshot_v6_pair_capability" &&
        name !== "000217_gitlab_workspace_avatar" &&
        name !== "000218_gateway_v3_forward_fence" &&
        name !== "000219_pair_route_attestation" &&
        name !== "000220_review_run_snapshot_v7" &&
        name !== "000221_review_run_gateway_v7_binding" &&
        name !== "000222_gitlab_historical_review_evidence" &&
        name !== "000223_gitlab_saved_observation_read" &&
        name !== "000224_related_target_producer_profile" &&
        name !== "000207_gitlab_repository_retirement" &&
        name !== "000206_gitlab_admitted_publication_pause",
    );
    expect(migrationNames).toHaveLength(233);
    const legacyMigrationNames = currentMigrationNames.filter(
      (name) =>
        name !== "000155_usage_member_report_index" &&
        name !== "000156_verified_thread_reply" &&
        name !== "000154_unified_model_dispatch" &&
        name !== "000152_review_run_gateway_allocations" &&
        name !== "000152_memory_automatic_source" &&
        name !== "000153_conversation_processing" &&
        name !== "000151_review_history" &&
        name !== "000150_skills_catalog_security" &&
        name !== "000149_api_key_repository_secret_profiles" &&
        name !== "000142_memory_knowledge_authority" &&
        name !== "000143_memory_maintenance_fence" &&
        name !== "000148_lifecycle_verification" &&
        name !== "000147_review_skills_mutation_identity" &&
        name !== "000146_drop_review_configuration_projection" &&
        name !== "000145_workspace_provider_profiles" &&
        name !== "000144_review_statistics" &&
        name !== "000136_review_skills" &&
        name !== "000137_review_skills_capture",
    );
    expect(currentMigrationNames).toHaveLength(161);
    expect(
      [...currentMigrationNames]
        .sort()
        .filter(
          (name) =>
            name === "000136_review_skills" ||
            name === "000137_review_skills_capture",
        ),
    ).toEqual(["000136_review_skills", "000137_review_skills_capture"]);
    const exclusions = resolvePreReleaseMigrationExclusions(migrationNames);
    const historicalCheckout = legacyMigrationNames.filter(
      (name) =>
        name !== "000125_hosted_codex_device_reconnect" &&
        name !== "000126_review_configuration_mimo_auth_kind" &&
        name !== "000127_owner_workspace_deletion" &&
        name !== "000128_account_admission_row_lock" &&
        name !== "000129_personal_run_snapshot_v2" &&
        name !== "000130_personal_canonical_operations" &&
        name !== "000131_personal_canonical_unentered_claim" &&
        name !== "000132_review_policy_schema_v3" &&
        name !== "000134_account_lifecycle" &&
        name !== "000134_review_provider_kind_v2_ocr" &&
        name !== "000136_provider_usage" &&
        name !== "000135_review_run_checkout_repository_lock" &&
        name !== "000136_review_skills" &&
        name !== "000137_review_skills_capture" &&
        name !== "000138_pr_description" &&
        name !== "000139_review_context_tools" &&
        name !== "000140_personal_oauth_method" &&
        name !== "000141_memory_search_projections" &&
        name !== "000142_optional_gateway_reasoning" &&
        name !== "000144_review_statistics" &&
        name !== "000143_workspace_draft_review_setting" &&
        name !== "000145_workspace_provider_profiles" &&
        name !== "000155_usage_member_report_index" &&
        name !== "000156_verified_thread_reply" &&
        name !== "000154_unified_model_dispatch" &&
        name !== "000152_review_run_gateway_allocations" &&
        name !== "000152_memory_automatic_source" &&
        name !== "000153_conversation_processing" &&
        name !== "000151_review_history" &&
        name !== "000150_skills_catalog_security" &&
        name !== "000149_api_key_repository_secret_profiles" &&
        name !== "000142_memory_knowledge_authority" &&
        name !== "000143_memory_maintenance_fence" &&
        name !== "000148_lifecycle_verification" &&
        name !== "000147_review_skills_mutation_identity" &&
        name !== "000146_drop_review_configuration_projection" &&
        name !== "000133_allow_first_time_scm_identity_bind",
    );
    const withoutProviderKey = historicalCheckout.filter(
      (name) => name !== "000110_provider_api_key_workspace_management",
    );
    const previousCheckout = withoutProviderKey.filter(
      (name) =>
        name !== "000117_provider_accounts" &&
        name !== "000118_workspace_binding_fences" &&
        name !== "000119_review_configuration_gateway_binding" &&
        name !== "000120_review_run_runtime_snapshot" &&
        name !== "000121_review_run_gateway_execution_binding" &&
        name !== "000122_review_configuration_operation_receipt" &&
        name !== "000123_personal_workspace_identity" &&
        name !== "000124_personal_account_operations",
    );
    expect(previousCheckout).toHaveLength(115);
    expect(migrationManifestIdentity(previousCheckout)).toBe(
      "sha256:30f68ffc62e0b46815bc007339d83aa7894b61b23f301c012b8990713cc0ad14",
    );
    expect(() =>
      resolvePreReleaseMigrationExclusions(previousCheckout),
    ).toThrow("private_pg17_rehearsal_migration_boundary_unclassified");
    expect(
      migrationManifestIdentity(
        withoutProviderKey.filter(
          (name) =>
            name !== "000118_workspace_binding_fences" &&
            name !== "000119_review_configuration_gateway_binding" &&
            name !== "000120_review_run_runtime_snapshot" &&
            name !== "000121_review_run_gateway_execution_binding" &&
            name !== "000122_review_configuration_operation_receipt" &&
            name !== "000123_personal_workspace_identity" &&
            name !== "000124_personal_account_operations",
        ),
      ),
    ).toBe(
      "sha256:c5c0618f105799d06d21424433cec4a59fc052e63f594c2aace0657ebb52d1dd",
    );
    expect(withoutProviderKey).toHaveLength(123);
    expect(historicalMigrationManifestIdentity(withoutProviderKey)).toBe(
      "sha256:f26da08b44ad6830f4486f93ed33979acda7b5669a8550601c34dbf9c0322443",
    );
    expect(
      migrationManifestIdentity(
        migrationNames.filter(
          (name) =>
            previousCheckout.includes(name) ||
            name === "000110_provider_api_key_workspace_management",
        ),
      ),
    ).toBe(
      "sha256:495a040aeb13c5fc43ea611546be10c9e5edcf519c67bc1f5e40d797f6c50538",
    );
    // Both published, independently reviewed manifests remain byte-exact.
    // Strip only the new reviewed tail before comparing the existing published
    // checkout manifests; managed/historical release-policy baselines stay fixed.
    expect(
      migrationManifestIdentity(
        currentMigrationNames.filter(
          (name) => name !== "000156_verified_thread_reply",
        ),
      ),
    ).toBe(
      "sha256:59f0189f4e0083528dbcdf75c05b509019f1f1ba74cec7df7a157f926198db54",
    );
    expect(
      migrationManifestIdentity(
        currentMigrationNames.filter(
          (name) =>
            name !== "000155_usage_member_report_index" &&
            name !== "000156_verified_thread_reply",
        ),
      ),
    ).toBe(
      "sha256:35d11ac132da5057b2ed6ff8a0eb82fcf0bd0c289975e7772deea55b1f14ad98",
    );
    expect(
      migrationManifestIdentity(
        currentMigrationNames.filter(
          (name) =>
            name !== "000155_usage_member_report_index" &&
            name !== "000156_verified_thread_reply" &&
            name !== "000154_unified_model_dispatch" &&
            name !== "000152_review_run_gateway_allocations" &&
            name !== "000152_memory_automatic_source" &&
            name !== "000153_conversation_processing",
        ),
      ),
    ).toBe(
      "sha256:3d7b45be5b1654757f1bf72626e6f3f7c9b1351bb82ce93819bca2e4a38b7dbf",
    );
    expect(
      migrationManifestIdentity(
        currentMigrationNames.filter(
          (name) =>
            name !== "000155_usage_member_report_index" &&
            name !== "000156_verified_thread_reply" &&
            name !== "000154_unified_model_dispatch" &&
            name !== "000152_review_run_gateway_allocations" &&
            name !== "000152_memory_automatic_source" &&
            name !== "000153_conversation_processing" &&
            name !== "000151_review_history" &&
            name !== "000150_skills_catalog_security",
        ),
      ),
    ).toBe(
      "sha256:5d42e163ba89faae7c49fa4fa9ff65bc2a8b87a6774b57a5f70c6a027e4331dd",
    );
    expect(
      migrationManifestIdentity(
        currentMigrationNames.filter(
          (name) =>
            name !== "000155_usage_member_report_index" &&
            name !== "000156_verified_thread_reply" &&
            name !== "000154_unified_model_dispatch" &&
            name !== "000152_review_run_gateway_allocations" &&
            name !== "000152_memory_automatic_source" &&
            name !== "000153_conversation_processing" &&
            name !== "000151_review_history" &&
            name !== "000142_memory_knowledge_authority" &&
            name !== "000143_memory_maintenance_fence",
        ),
      ),
    ).toBe(
      "sha256:91bb5e51bf53be19ac6244185b4423df2bd26e7e257dfa632293c4094032fa38",
    );
    expect(
      migrationManifestIdentity(
        currentMigrationNames.filter(
          (name) =>
            name !== "000155_usage_member_report_index" &&
            name !== "000156_verified_thread_reply" &&
            name !== "000154_unified_model_dispatch" &&
            name !== "000152_review_run_gateway_allocations" &&
            name !== "000152_memory_automatic_source" &&
            name !== "000153_conversation_processing" &&
            name !== "000151_review_history" &&
            name !== "000150_skills_catalog_security" &&
            name !== "000149_api_key_repository_secret_profiles" &&
            name !== "000142_memory_knowledge_authority" &&
            name !== "000143_memory_maintenance_fence",
        ),
      ),
    ).toBe(
      "sha256:ae1f73631c1ae9e359a22c421d7bb83751fd831f22ba77304be1d20d01878472",
    );
    expect(
      migrationManifestIdentity(
        currentMigrationNames.filter(
          (name) =>
            name !== "000155_usage_member_report_index" &&
            name !== "000156_verified_thread_reply" &&
            name !== "000154_unified_model_dispatch" &&
            name !== "000152_review_run_gateway_allocations" &&
            name !== "000152_memory_automatic_source" &&
            name !== "000153_conversation_processing" &&
            name !== "000151_review_history" &&
            name !== "000150_skills_catalog_security" &&
            name !== "000149_api_key_repository_secret_profiles" &&
            name !== "000142_memory_knowledge_authority" &&
            name !== "000143_memory_maintenance_fence" &&
            name !== "000148_lifecycle_verification",
        ),
      ),
    ).toBe(
      "sha256:597739d44aa5f10551930c1349bed5c1a634b868fd55f9738b32b33ac230e897",
    );
    expect(legacyMigrationNames).toHaveLength(143);
    expect(migrationManifestIdentity(legacyMigrationNames)).toBe(
      "sha256:4fe4b459218a0cc56c8638b6f6d5a33d08d09579205d612b72d2781a7a0962bf",
    );
    expect(historicalCheckout).toHaveLength(124);
    expect(historicalMigrationManifestIdentity(historicalCheckout)).toBe(
      "sha256:f9d5fc4e689c9373e0b1a56e8e41aa71af2d247bb55227ca4394b13a5d52b398",
    );
    expect(
      historicalMigrationManifestIdentity(
        withoutProviderKey.filter(
          (name) => name !== "000124_personal_account_operations",
        ),
      ),
    ).toBe(
      "sha256:5629630be035cbf1677692e840bc07c7292729bfb5bfc0c242f38179f3230df4",
    );
    expect(
      historicalMigrationManifestIdentity(
        withoutProviderKey.filter(
          (name) =>
            name !== "000122_review_configuration_operation_receipt" &&
            name !== "000123_personal_workspace_identity" &&
            name !== "000124_personal_account_operations",
        ),
      ),
    ).toBe(
      "sha256:5f01c4416620cf984ffa5fee8dbb26bcf171ae3a89ec4e4b8615e4c7c8461c64",
    );
    expect(
      historicalMigrationManifestIdentity(
        withoutProviderKey.filter(
          (name) =>
            name !== "000123_personal_workspace_identity" &&
            name !== "000124_personal_account_operations",
        ),
      ),
    ).toBe(
      "sha256:858537d185e32ef6258ddf674b5a201e6cc0c4e44fa948a18af23d6dd55905ec",
    );
    const receiptSql = readFileSync(
      "packages/platform/db/prisma/migrations/000122_review_configuration_operation_receipt/migration.sql",
    );
    expect(receiptSql).toHaveLength(997);
    expect(createHash("sha256").update(receiptSql).digest("hex")).toBe(
      "89f9f4eadeb88733adddb051bca5e50bdc86bbb06e45905d3bdf18eedbd1386e",
    );

    expect(exclusions).toEqual([
      "000060_codex_oauth_setup_serialization",
      "000061_codex_oauth_provider_mutation_fence",
      "000062_codex_oauth_remote_outcome_unknown",
      "000063_codex_oauth_setup_payload_claim",
      "000064_codex_oauth_versioned_secret_namespaces",
      "000065_codex_oauth_authority_acl_hardening",
      "000066_codex_oauth_rotating_cascade_authority",
      "000069_release_rollout_ledger",
      "000070_runtime_generation_witness_proof",
      "000071_transactional_service_transition",
      "000072_retire_superseded_codex_setup_claims",
      "000072_runtime_canary_challenge",
      "000073_codex_oauth_active_namespace_refresh",
      "000087_codex_oauth_v4_v5_workflow_reattestation",
      "000088_codex_oauth_reattestation_mutation_owner_fence",
      "000089_codex_oauth_v4_v5_staged_compatibility",
      "000089_workflow_provisioning_writer_quiescence",
      "000090_workflow_provisioning_attempt_authority",
      "000091_workflow_provisioning_artifact_and_inventory",
      "000096_hosted_pool_public_repository_eligibility",
      "000098_certified_fork_effect_archive",
      "000099_certified_fork_proof_facts",
      "000100_hosted_codex_device_login",
      "000101_sdk_growth_authority",
      "000102_sdk_growth_current_authority",
      "000103_sdk_growth_authority_custody",
      "000104_hosted_pool_request_scoped_failover",
      "000105_sdk_growth_publication_effect",
      "000106_sdk_growth_finalized_report_logical_identity",
      "000107_hosted_v4_relay_turn_contract",
      "000108_sdk_growth_verifier_assignment",
      "000109_sdk_growth_verifier_assignment_lock",
      "000110_historical_unknown_scope_barrier",
      "000110_provider_api_key_workspace_management",
      "000111_sdk_growth_source_binding",
      "000112_sdk_growth_operator_credential",
      "000113_sdk_growth_approval_ledger",
      "000114_sdk_growth_v3_tool_artifact",
      "000115_sdk_growth_v3_approved_manifest",
      "000116_hosted_codex_relay_admission_utc",
      "000117_provider_accounts",
      "000118_workspace_binding_fences",
      "000119_review_configuration_gateway_binding",
      "000120_review_run_runtime_snapshot",
      "000121_review_run_gateway_execution_binding",
      "000122_review_configuration_operation_receipt",
      "000123_personal_workspace_identity",
      "000124_personal_account_operations",
      "000125_hosted_codex_device_reconnect",
      "000126_review_configuration_mimo_auth_kind",
      "000127_owner_workspace_deletion",
      "000128_account_admission_row_lock",
      "000129_personal_run_snapshot_v2",
      "000130_personal_canonical_operations",
      "000131_personal_canonical_unentered_claim",
      "000132_review_policy_schema_v3",
      "000133_allow_first_time_scm_identity_bind",
      "000134_account_lifecycle",
      "000134_review_provider_kind_v2_ocr",
      "000135_review_run_checkout_repository_lock",
      "000136_provider_usage",
      "000136_review_skills",
      "000137_review_skills_capture",
      "000138_pr_description",
      "000139_review_context_tools",
      "000140_personal_oauth_method",
      "000141_memory_search_projections",
      "000142_memory_knowledge_authority",
      "000142_optional_gateway_reasoning",
      "000143_memory_maintenance_fence",
      "000143_workspace_draft_review_setting",
      "000144_review_statistics",
      "000145_workspace_provider_profiles",
      "000146_drop_review_configuration_projection",
      "000147_review_skills_mutation_identity",
      "000148_lifecycle_verification",
      "000149_api_key_repository_secret_profiles",
      "000154_unified_model_dispatch",
      "000155_usage_member_report_index",
      "000156_verified_thread_reply",
      "000157_claude_code_api_key_secret",
      "000158_review_run_allocation_provider_quota",
      "000159_producer_reviewer_plan_v2",
      "000160_personal_credential_import_method",
      "000161_github_authorization_revision",
      "000161_native_connection_intent",
      "000162_inventory_ruleset_revisions",
      "000163_usage_retention_index",
      "000164_ruleset_create_uncertainty",
      "000165_attested_model_request_retry",
      "000165_installation_sync_latest_index",
      "000165_webhook_effect_fence",
      "000166_repository_health_latest_index",
      "000167_webhook_recovery_intent",
      "000168_webhook_receipt_order_indexes",
      "000169_central_identity_sessions",
      "000169_review_resolution_repository_lock",
      "000170_github_connection_consent",
      "000170_installation_runtime_authority",
      "000171_repository_webhook_mutation_authority",
      "000172_central_identity_lifecycle_inbox",
      "000173_review_scheduling_pause",
      "000174_central_owner_adoption",
      "000175_gitlab_inventory_apply",
      "000176_gitlab_account_connection",
      "000177_gitlab_setup_consent",
      "000178_gitlab_publisher_rotation",
      "000179_gitlab_protected_review_config",
      "000180_gitlab_publisher_custody",
      "000181_gitlab_review_target_branch",
      "000182_gitlab_submission_receipt",
      "000183_gitlab_webhook_create_fence",
      "000184_gitlab_webhook_scope",
      "000185_gitlab_automation_custody",
      "000186_gitlab_inventory_rename",
      "000187_gitlab_permission_suspension",
      "000188_gitlab_runtime_image_receipt",
      "000189_gitlab_publication_custody",
      "000190_gitlab_activation_publisher",
      "000191_gitlab_publisher_rotation_worker",
      "000192_gitlab_webhook_readiness",
      "000193_gitlab_managed_review_branch",
      "000194_gitlab_publication_managed_branch",
      "000195_gitlab_namespace_workspaces",
      "000196_auth_session_renewal",
      "000197_gitlab_managed_branch_update",
      "000198_gitlab_revoked_publication_reconcile",
      "000199_gitlab_instance_scope",
      "000200_gitlab_instance_registry",
      "000201_gitlab_worker_instances",
      "000203_gitlab_managed_branch_runner_tag",
      "000204_gitlab_automatic_app_registration",
      "000205_gitlab_review_evidence",
      "000206_gitlab_admitted_publication_pause",
      "000207_gitlab_repository_retirement",
      "000208_gitlab_project_transfer_fence",
      "000209_finding_pair_commitment",
      "000210_finding_pair_hold",
      "000211_finding_pair_hold_fence",
      "000212_review_run_snapshot_v6",
      "000213_review_run_gateway_v6_binding",
      "000214_review_run_snapshot_v6_nonpair",
      "000215_producer_finding_pair_profile",
      "000216_review_run_snapshot_v6_pair_capability",
      "000217_gitlab_workspace_avatar",
      "000218_gateway_v3_forward_fence",
      "000219_pair_route_attestation",
      "000220_review_run_snapshot_v7",
      "000221_review_run_gateway_v7_binding",
      "000222_gitlab_historical_review_evidence",
      "000223_gitlab_saved_observation_read",
      "000224_related_target_producer_profile",
      "000150_skills_catalog_security",
      "000151_review_history",
      "000152_memory_automatic_source",
      "000152_review_run_gateway_allocations",
      "000153_conversation_processing",
    ]);
    expect(exclusions).not.toContain("000067_review_live_progress");
    expect(exclusions).not.toContain(
      "000068_validate_review_assignment_manifest",
    );
    expect(exclusions).not.toContain("000074_hosted_codex_account_pool");
    expect(exclusions).not.toContain(
      "000078_review_investigation_maintenance_checkpoint",
    );
    expect(exclusions).not.toContain("000079_hosted_codex_output_limits");
    expect(exclusions).not.toContain(
      "000079_remove_account_wide_provider_lane_serialization",
    );
    expect(exclusions).not.toContain("000080_hosted_codex_attempt_generation");
    expect(exclusions).not.toContain("000081_hosted_codex_runtime_gate");
    expect(exclusions).not.toContain(
      "000082_validate_hosted_codex_output_limits",
    );
    expect(exclusions).not.toContain(
      "000083_hosted_codex_comment_token_mint_protocol",
    );
    expect(exclusions).not.toContain("000084_harden_comment_token_custody");
    expect(exclusions).not.toContain("000085_comment_token_gate_lock_result");
    expect(exclusions).not.toContain(
      "000086_comment_token_custody_r18_remediation",
    );
    expect(
      migrationManifestIdentity(
        migrationNames.filter(
          (migrationName) => !exclusions.includes(migrationName),
        ),
      ),
    ).toBe(canonicalReleaseMigrationArtifact.preManifestIdentity);
    expect(
      migrationManifestIdentity(
        historicalCheckout.filter(
          (name) =>
            name !== "000098_certified_fork_effect_archive" &&
            name !== "000099_certified_fork_proof_facts" &&
            name !== "000100_hosted_codex_device_login" &&
            name !== "000101_sdk_growth_authority" &&
            name !== "000102_sdk_growth_current_authority" &&
            name !== "000103_sdk_growth_authority_custody" &&
            name !== "000104_hosted_pool_request_scoped_failover" &&
            name !== "000105_sdk_growth_publication_effect" &&
            name !== "000106_sdk_growth_finalized_report_logical_identity" &&
            name !== "000107_hosted_v4_relay_turn_contract" &&
            name !== "000108_sdk_growth_verifier_assignment" &&
            name !== "000109_sdk_growth_verifier_assignment_lock" &&
            name !== "000110_historical_unknown_scope_barrier" &&
            name !== "000110_provider_api_key_workspace_management" &&
            name !== "000111_sdk_growth_source_binding" &&
            name !== "000112_sdk_growth_operator_credential" &&
            name !== "000113_sdk_growth_approval_ledger" &&
            name !== "000114_sdk_growth_v3_tool_artifact" &&
            name !== "000115_sdk_growth_v3_approved_manifest" &&
            name !== "000116_hosted_codex_relay_admission_utc" &&
            name !== "000117_provider_accounts" &&
            name !== "000118_workspace_binding_fences" &&
            name !== "000119_review_configuration_gateway_binding" &&
            name !== "000120_review_run_runtime_snapshot" &&
            name !== "000121_review_run_gateway_execution_binding" &&
            name !== "000122_review_configuration_operation_receipt" &&
            name !== "000123_personal_workspace_identity" &&
            name !== "000124_personal_account_operations",
          "000102_sdk_growth_current_authority",
        ),
      ),
    ).toBe(canonicalReleaseMigrationArtifact.postManifestIdentity);
    // Historical95 checkout retains its exact immutable identity.
    expect(
      migrationManifestIdentity(
        historicalCheckout.filter(
          (name) =>
            name !== "000096_hosted_pool_public_repository_eligibility" &&
            name !== "000098_certified_fork_effect_archive" &&
            name !== "000099_certified_fork_proof_facts" &&
            name !== "000100_hosted_codex_device_login" &&
            name !== "000101_sdk_growth_authority" &&
            name !== "000102_sdk_growth_current_authority" &&
            name !== "000103_sdk_growth_authority_custody" &&
            name !== "000104_hosted_pool_request_scoped_failover" &&
            name !== "000105_sdk_growth_publication_effect" &&
            name !== "000106_sdk_growth_finalized_report_logical_identity" &&
            name !== "000107_hosted_v4_relay_turn_contract" &&
            name !== "000108_sdk_growth_verifier_assignment" &&
            name !== "000109_sdk_growth_verifier_assignment_lock" &&
            name !== "000110_historical_unknown_scope_barrier" &&
            name !== "000110_provider_api_key_workspace_management" &&
            name !== "000111_sdk_growth_source_binding" &&
            name !== "000112_sdk_growth_operator_credential" &&
            name !== "000113_sdk_growth_approval_ledger" &&
            name !== "000114_sdk_growth_v3_tool_artifact" &&
            name !== "000115_sdk_growth_v3_approved_manifest" &&
            name !== "000116_hosted_codex_relay_admission_utc" &&
            name !== "000117_provider_accounts" &&
            name !== "000118_workspace_binding_fences" &&
            name !== "000119_review_configuration_gateway_binding" &&
            name !== "000120_review_run_runtime_snapshot" &&
            name !== "000121_review_run_gateway_execution_binding" &&
            name !== "000122_review_configuration_operation_receipt" &&
            name !== "000123_personal_workspace_identity" &&
            name !== "000124_personal_account_operations",
          "000102_sdk_growth_current_authority",
        ),
      ),
    ).toBe(
      "sha256:6c62ac869a47211043f8fffdd7af105cb6bd677b65462033195d41e7d7aafa2e",
    );
    expect(() =>
      resolvePreReleaseMigrationExclusions([
        ...migrationNames,
        "000075_future_release_migration",
      ]),
    ).toThrow("private_pg17_rehearsal_migration_boundary_unclassified");
    expect(() =>
      resolvePreReleaseMigrationExclusions([
        ...migrationNames,
        "000097_future_review_migration",
      ]),
    ).toThrow("private_pg17_rehearsal_migration_boundary_unclassified");
  });
  it("rejects missing, duplicate, renamed, and arbitrary future boundary entries", () => {
    const names = readdirSync("packages/platform/db/prisma/migrations");
    const exactTail = "000121_review_run_gateway_execution_binding";
    const currentTail = "000156_verified_thread_reply";
    for (const candidate of [
      ...[
        "000169_central_identity_sessions",
        "000170_github_connection_consent",
        "000171_repository_webhook_mutation_authority",
        "000172_central_identity_lifecycle_inbox",
        "000173_review_scheduling_pause",
        "000174_central_owner_adoption",
        "000175_gitlab_inventory_apply",
        "000176_gitlab_account_connection",
        "000177_gitlab_setup_consent",
        "000178_gitlab_publisher_rotation",
        "000179_gitlab_protected_review_config",
        "000180_gitlab_publisher_custody",
        "000181_gitlab_review_target_branch",
        "000182_gitlab_submission_receipt",
        "000183_gitlab_webhook_create_fence",
        "000184_gitlab_webhook_scope",
        "000185_gitlab_automation_custody",
        "000186_gitlab_inventory_rename",
        "000187_gitlab_permission_suspension",
        "000188_gitlab_runtime_image_receipt",
        "000189_gitlab_publication_custody",
        "000190_gitlab_activation_publisher",
        "000191_gitlab_publisher_rotation_worker",
        "000192_gitlab_webhook_readiness",
        "000193_gitlab_managed_review_branch",
        "000194_gitlab_publication_managed_branch",
        "000195_gitlab_namespace_workspaces",
        "000196_auth_session_renewal",
        "000197_gitlab_managed_branch_update",
        "000198_gitlab_revoked_publication_reconcile",
        "000199_gitlab_instance_scope",
        "000200_gitlab_instance_registry",
        "000201_gitlab_worker_instances",
        "000203_gitlab_managed_branch_runner_tag",
        "000204_gitlab_automatic_app_registration",
        "000205_gitlab_review_evidence",
        "000206_gitlab_admitted_publication_pause",
        "000207_gitlab_repository_retirement",
        "000208_gitlab_project_transfer_fence",
        "000209_finding_pair_commitment",
        "000210_finding_pair_hold",
        "000211_finding_pair_hold_fence",
        "000212_review_run_snapshot_v6",
        "000213_review_run_gateway_v6_binding",
        "000214_review_run_snapshot_v6_nonpair",
        "000215_producer_finding_pair_profile",
        "000216_review_run_snapshot_v6_pair_capability",
        "000217_gitlab_workspace_avatar",
        "000218_gateway_v3_forward_fence",
        "000219_pair_route_attestation",
        "000220_review_run_snapshot_v7",
        "000221_review_run_gateway_v7_binding",
        "000222_gitlab_historical_review_evidence",
        "000223_gitlab_saved_observation_read",
        "000224_related_target_producer_profile",
      ].flatMap((migrationName) => [
        names.filter((name) => name !== migrationName),
        [...names, migrationName],
        names.map((name) =>
          name === migrationName
            ? `${migrationName.slice(0, 6)}_unknown`
            : name,
        ),
      ]),
      [...names, "000171_gitlab_identity_instance_expand"],
      [...names, "000173_gitlab_product_consent"],
      [...names, "000172_future_migration"],
      names.filter((name) => name !== currentTail),
      names.filter((name) => name !== "000154_unified_model_dispatch"),
      names.filter((name) => name !== "000153_conversation_processing"),
      names.filter((name) => name !== "000152_memory_automatic_source"),
      names.filter((name) => name !== "000152_review_run_gateway_allocations"),
      names.filter((name) => name !== "000151_review_history"),
      names.filter(
        (name) => name !== "000149_api_key_repository_secret_profiles",
      ),
      names.filter(
        (name) => name !== "000146_drop_review_configuration_projection",
      ),
      names.filter((name) => name !== "000145_workspace_provider_profiles"),
      names.filter((name) => name !== "000144_review_statistics"),
      names.filter((name) => name !== "000143_workspace_draft_review_setting"),
      names.filter((name) => name !== "000136_review_skills"),
      names.filter((name) => name !== "000137_review_skills_capture"),
      names.filter((name) => name !== "000142_optional_gateway_reasoning"),
      names.filter((name) => name !== "000140_personal_oauth_method"),
      names.filter(
        (name) => name !== "000135_review_run_checkout_repository_lock",
      ),
      names.filter((name) => name !== "000130_personal_canonical_operations"),
      names.filter((name) => name !== "000129_personal_run_snapshot_v2"),
      names.filter((name) => name !== "000127_owner_workspace_deletion"),
      [...names, currentTail],
      [...names, "000145_workspace_provider_profiles"],
      [...names, "000144_review_statistics"],
      [...names, "000143_workspace_draft_review_setting"],
      [...names, "000142_optional_gateway_reasoning"],
      [...names, "000140_personal_oauth_method"],
      names.map((name) => (name === currentTail ? "000146_relabelled" : name)),
      names.map((name) =>
        name === "000145_workspace_provider_profiles"
          ? "000145_relabelled"
          : name,
      ),
      names.map((name) =>
        name === "000144_review_statistics" ? "000144_relabelled" : name,
      ),
      names.map((name) =>
        name === "000143_workspace_draft_review_setting"
          ? "000143_relabelled"
          : name,
      ),
      names.map((name) =>
        name === "000142_optional_gateway_reasoning"
          ? "000142_relabelled"
          : name,
      ),
      names.map((name) =>
        name === "000140_personal_oauth_method" ? "000140_relabelled" : name,
      ),
      [...names, "000127_future_migration"],
      names.filter((name) => name !== "000125_hosted_codex_device_reconnect"),
      names.filter(
        (name) => name !== "000122_review_configuration_operation_receipt",
      ),
      [...names, "000122_review_configuration_operation_receipt"],
      names.filter((name) => name !== exactTail),
      names.filter(
        (name) => name !== "000119_review_configuration_gateway_binding",
      ),
      names.filter((name) => name !== "000117_provider_accounts"),
      names.filter(
        (name) => name !== "000116_hosted_codex_relay_admission_utc",
      ),
      [...names, "000116_hosted_codex_relay_admission_utc"],
      [...names, exactTail],
      names.map((name) => (name === exactTail ? "000108_unknown" : name)),
      [...names, "000109_future_migration"],
      [...names, "000111_future_migration"],
      names.map((name) =>
        name === "000110_historical_unknown_scope_barrier"
          ? "000110_relabelled"
          : name,
      ),
    ]) {
      expect(() => resolvePreReleaseMigrationExclusions(candidate)).toThrow(
        "private_pg17_rehearsal_migration_boundary_unclassified",
      );
    }
  });
  it.each([
    "000096_hosted_pool_public_repository_eligibility",
    "000098_certified_fork_effect_archive",
    "000099_certified_fork_proof_facts",
    "000100_hosted_codex_device_login",
    "000101_sdk_growth_authority",
    "000102_sdk_growth_current_authority",
    "000103_sdk_growth_authority_custody",
    "000104_hosted_pool_request_scoped_failover",
    "000105_sdk_growth_publication_effect",
    "000106_sdk_growth_finalized_report_logical_identity",
    "000107_hosted_v4_relay_turn_contract",
    "000108_sdk_growth_verifier_assignment",
    "000109_sdk_growth_verifier_assignment_lock",
    "000110_historical_unknown_scope_barrier",
    "000110_provider_api_key_workspace_management",
    "000111_sdk_growth_source_binding",
    "000112_sdk_growth_operator_credential",
    "000113_sdk_growth_approval_ledger",
    "000114_sdk_growth_v3_tool_artifact",
    "000115_sdk_growth_v3_approved_manifest",
    "000116_hosted_codex_relay_admission_utc",
    "000117_provider_accounts",
    "000118_workspace_binding_fences",
    "000119_review_configuration_gateway_binding",
    "000120_review_run_runtime_snapshot",
    "000121_review_run_gateway_execution_binding",
    "000122_review_configuration_operation_receipt",
    "000123_personal_workspace_identity",
    "000124_personal_account_operations",
    "000125_hosted_codex_device_reconnect",
    "000126_review_configuration_mimo_auth_kind",
    "000127_owner_workspace_deletion",
    "000128_account_admission_row_lock",
    "000129_personal_run_snapshot_v2",
    "000130_personal_canonical_operations",
    "000131_personal_canonical_unentered_claim",
    "000132_review_policy_schema_v3",
    "000133_allow_first_time_scm_identity_bind",
    "000134_account_lifecycle",
    "000134_review_provider_kind_v2_ocr",
    "000135_review_run_checkout_repository_lock",
    "000136_provider_usage",
    "000136_review_skills",
    "000137_review_skills_capture",
    "000138_pr_description",
    "000139_review_context_tools",
    "000140_personal_oauth_method",
    "000141_memory_search_projections",
    "000142_memory_knowledge_authority",
    "000143_memory_maintenance_fence",
    "000142_optional_gateway_reasoning",
    "000143_workspace_draft_review_setting",
    "000144_review_statistics",
    "000145_workspace_provider_profiles",
    "000146_drop_review_configuration_projection",
    "000147_review_skills_mutation_identity",
    "000148_lifecycle_verification",
    "000149_api_key_repository_secret_profiles",
    "000154_unified_model_dispatch",
    "000155_usage_member_report_index",
    "000150_skills_catalog_security",
    "000151_review_history",
    "000152_memory_automatic_source",
    "000152_review_run_gateway_allocations",
    "000153_conversation_processing",
    "000157_claude_code_api_key_secret",
    "000158_review_run_allocation_provider_quota",
    "000159_producer_reviewer_plan_v2",
    "000160_personal_credential_import_method",
    "000161_github_authorization_revision",
    "000161_native_connection_intent",
    "000162_inventory_ruleset_revisions",
    "000163_usage_retention_index",
    "000164_ruleset_create_uncertainty",
    "000165_attested_model_request_retry",
    "000165_installation_sync_latest_index",
    "000165_webhook_effect_fence",
    "000166_repository_health_latest_index",
    "000167_webhook_recovery_intent",
    "000168_webhook_receipt_order_indexes",
    "000169_central_identity_sessions",
    "000169_review_resolution_repository_lock",
    "000170_github_connection_consent",
    "000170_installation_runtime_authority",
    "000171_repository_webhook_mutation_authority",
    "000172_central_identity_lifecycle_inbox",
    "000173_review_scheduling_pause",
    "000174_central_owner_adoption",
    "000175_gitlab_inventory_apply",
    "000176_gitlab_account_connection",
    "000177_gitlab_setup_consent",
    "000178_gitlab_publisher_rotation",
    "000179_gitlab_protected_review_config",
    "000180_gitlab_publisher_custody",
    "000181_gitlab_review_target_branch",
    "000182_gitlab_submission_receipt",
    "000183_gitlab_webhook_create_fence",
    "000184_gitlab_webhook_scope",
    "000185_gitlab_automation_custody",
    "000186_gitlab_inventory_rename",
    "000187_gitlab_permission_suspension",
    "000188_gitlab_runtime_image_receipt",
    "000189_gitlab_publication_custody",
    "000190_gitlab_activation_publisher",
    "000191_gitlab_publisher_rotation_worker",
    "000192_gitlab_webhook_readiness",
    "000193_gitlab_managed_review_branch",
    "000194_gitlab_publication_managed_branch",
    "000195_gitlab_namespace_workspaces",
    "000196_auth_session_renewal",
    "000197_gitlab_managed_branch_update",
    "000198_gitlab_revoked_publication_reconcile",
    "000199_gitlab_instance_scope",
    "000200_gitlab_instance_registry",
    "000201_gitlab_worker_instances",
    "000203_gitlab_managed_branch_runner_tag",
    "000204_gitlab_automatic_app_registration",
    "000205_gitlab_review_evidence",
    "000206_gitlab_admitted_publication_pause",
    "000207_gitlab_repository_retirement",
    "000208_gitlab_project_transfer_fence",
    "000209_finding_pair_commitment",
    "000210_finding_pair_hold",
    "000211_finding_pair_hold_fence",
    "000212_review_run_snapshot_v6",
    "000213_review_run_gateway_v6_binding",
    "000214_review_run_snapshot_v6_nonpair",
    "000215_producer_finding_pair_profile",
    "000216_review_run_snapshot_v6_pair_capability",
    "000217_gitlab_workspace_avatar",
    "000218_gateway_v3_forward_fence",
    "000219_pair_route_attestation",
    "000220_review_run_snapshot_v7",
    "000221_review_run_gateway_v7_binding",
    "000222_gitlab_historical_review_evidence",
    "000223_gitlab_saved_observation_read",
    "000224_related_target_producer_profile",
  ])(
    "excludes %s only from the historical fixture and preserves current source bytes",
    (migration) => {
      const source = "packages/platform/db/prisma";
      const sourceSql = join(source, "migrations", migration, "migration.sql");
      const before = readFileSync(sourceSql);
      const root = mkdtempSync(join(tmpdir(), "rr-pre-release96-"));
      try {
        const destination = materializeCanonicalPreReleasePrisma(
          source,
          join(root, "prisma"),
        );
        const historical = readdirSync(join(destination, "migrations"));
        expect(historical).not.toContain(migration);
        expect(migrationManifestIdentity(historical)).toBe(
          canonicalReleaseMigrationArtifact.preManifestIdentity,
        );
        const current = readdirSync(join(source, "migrations"));
        expect(current).toContain(migration);
        expect(readFileSync(sourceSql)).toEqual(before);
        expect([...current].sort()).toEqual(canonicalPrismaMigrationNames);
        expect(canonicalPrismaMigrationNames).toContain(migration);
        expect(
          migrationManifestIdentity(
            current.filter(
              (name) =>
                name !== "000098_certified_fork_effect_archive" &&
                name !== "000099_certified_fork_proof_facts" &&
                name !== "000100_hosted_codex_device_login" &&
                name !== "000101_sdk_growth_authority" &&
                name !== "000102_sdk_growth_current_authority" &&
                name !== "000103_sdk_growth_authority_custody" &&
                name !== "000104_hosted_pool_request_scoped_failover" &&
                name !== "000105_sdk_growth_publication_effect" &&
                name !==
                  "000106_sdk_growth_finalized_report_logical_identity" &&
                name !== "000107_hosted_v4_relay_turn_contract" &&
                name !== "000108_sdk_growth_verifier_assignment" &&
                name !== "000109_sdk_growth_verifier_assignment_lock" &&
                name !== "000110_historical_unknown_scope_barrier" &&
                name !== "000110_provider_api_key_workspace_management" &&
                name !== "000111_sdk_growth_source_binding" &&
                name !== "000112_sdk_growth_operator_credential" &&
                name !== "000113_sdk_growth_approval_ledger" &&
                name !== "000114_sdk_growth_v3_tool_artifact" &&
                name !== "000115_sdk_growth_v3_approved_manifest" &&
                name !== "000116_hosted_codex_relay_admission_utc" &&
                name !== "000117_provider_accounts" &&
                name !== "000118_workspace_binding_fences" &&
                name !== "000119_review_configuration_gateway_binding" &&
                name !== "000120_review_run_runtime_snapshot" &&
                name !== "000121_review_run_gateway_execution_binding" &&
                name !== "000122_review_configuration_operation_receipt" &&
                name !== "000123_personal_workspace_identity" &&
                name !== "000124_personal_account_operations" &&
                name !== "000125_hosted_codex_device_reconnect" &&
                name !== "000126_review_configuration_mimo_auth_kind" &&
                name !== "000127_owner_workspace_deletion" &&
                name !== "000128_account_admission_row_lock" &&
                name !== "000129_personal_run_snapshot_v2" &&
                name !== "000130_personal_canonical_operations" &&
                name !== "000131_personal_canonical_unentered_claim" &&
                name !== "000132_review_policy_schema_v3" &&
                name !== "000134_account_lifecycle" &&
                name !== "000134_review_provider_kind_v2_ocr" &&
                name !== "000136_provider_usage" &&
                name !== "000135_review_run_checkout_repository_lock" &&
                name !== "000136_review_skills" &&
                name !== "000137_review_skills_capture" &&
                name !== "000138_pr_description" &&
                name !== "000139_review_context_tools" &&
                name !== "000140_personal_oauth_method" &&
                name !== "000141_memory_search_projections" &&
                name !== "000142_optional_gateway_reasoning" &&
                name !== "000144_review_statistics" &&
                name !== "000143_workspace_draft_review_setting" &&
                name !== "000145_workspace_provider_profiles" &&
                name !== "000157_claude_code_api_key_secret" &&
                name !== "000158_review_run_allocation_provider_quota" &&
                name !== "000159_producer_reviewer_plan_v2" &&
                name !== "000160_personal_credential_import_method" &&
                name !== "000161_github_authorization_revision" &&
                name !== "000161_native_connection_intent" &&
                name !== "000162_inventory_ruleset_revisions" &&
                name !== "000163_usage_retention_index" &&
                name !== "000164_ruleset_create_uncertainty" &&
                name !== "000165_attested_model_request_retry" &&
                name !== "000165_installation_sync_latest_index" &&
                name !== "000165_webhook_effect_fence" &&
                name !== "000166_repository_health_latest_index" &&
                name !== "000167_webhook_recovery_intent" &&
                name !== "000168_webhook_receipt_order_indexes" &&
                name !== "000169_central_identity_sessions" &&
                name !== "000169_review_resolution_repository_lock" &&
                name !== "000170_github_connection_consent" &&
                name !== "000170_installation_runtime_authority" &&
                name !== "000171_repository_webhook_mutation_authority" &&
                name !== "000172_central_identity_lifecycle_inbox" &&
                name !== "000173_review_scheduling_pause" &&
                name !== "000174_central_owner_adoption" &&
                name !== "000175_gitlab_inventory_apply" &&
                name !== "000176_gitlab_account_connection" &&
                name !== "000177_gitlab_setup_consent" &&
                name !== "000178_gitlab_publisher_rotation" &&
                name !== "000179_gitlab_protected_review_config" &&
                name !== "000180_gitlab_publisher_custody" &&
                name !== "000181_gitlab_review_target_branch" &&
                name !== "000182_gitlab_submission_receipt" &&
                name !== "000183_gitlab_webhook_create_fence" &&
                name !== "000184_gitlab_webhook_scope" &&
                name !== "000185_gitlab_automation_custody" &&
                name !== "000186_gitlab_inventory_rename" &&
                name !== "000187_gitlab_permission_suspension" &&
                name !== "000188_gitlab_runtime_image_receipt" &&
                name !== "000189_gitlab_publication_custody" &&
                name !== "000190_gitlab_activation_publisher" &&
                name !== "000191_gitlab_publisher_rotation_worker" &&
                name !== "000192_gitlab_webhook_readiness" &&
                name !== "000193_gitlab_managed_review_branch" &&
                name !== "000194_gitlab_publication_managed_branch" &&
                name !== "000195_gitlab_namespace_workspaces" &&
                name !== "000196_auth_session_renewal" &&
                name !== "000197_gitlab_managed_branch_update" &&
                name !== "000198_gitlab_revoked_publication_reconcile" &&
                name !== "000199_gitlab_instance_scope" &&
                name !== "000200_gitlab_instance_registry" &&
                name !== "000201_gitlab_worker_instances" &&
                name !== "000203_gitlab_managed_branch_runner_tag" &&
                name !== "000204_gitlab_automatic_app_registration" &&
                name !== "000205_gitlab_review_evidence" &&
                name !== "000208_gitlab_project_transfer_fence" &&
                name !== "000209_finding_pair_commitment" &&
                name !== "000210_finding_pair_hold" &&
                name !== "000211_finding_pair_hold_fence" &&
                name !== "000212_review_run_snapshot_v6" &&
                name !== "000213_review_run_gateway_v6_binding" &&
                name !== "000214_review_run_snapshot_v6_nonpair" &&
                name !== "000215_producer_finding_pair_profile" &&
                name !== "000216_review_run_snapshot_v6_pair_capability" &&
                name !== "000217_gitlab_workspace_avatar" &&
                name !== "000218_gateway_v3_forward_fence" &&
                name !== "000219_pair_route_attestation" &&
                name !== "000220_review_run_snapshot_v7" &&
                name !== "000221_review_run_gateway_v7_binding" &&
                name !== "000222_gitlab_historical_review_evidence" &&
                name !== "000223_gitlab_saved_observation_read" &&
                name !== "000224_related_target_producer_profile" &&
                name !== "000207_gitlab_repository_retirement" &&
                name !== "000206_gitlab_admitted_publication_pause" &&
                name !== "000155_usage_member_report_index" &&
                name !== "000156_verified_thread_reply" &&
                name !== "000154_unified_model_dispatch" &&
                name !== "000152_review_run_gateway_allocations" &&
                name !== "000152_memory_automatic_source" &&
                name !== "000153_conversation_processing" &&
                name !== "000151_review_history" &&
                name !== "000150_skills_catalog_security" &&
                name !== "000149_api_key_repository_secret_profiles" &&
                name !== "000142_memory_knowledge_authority" &&
                name !== "000143_memory_maintenance_fence" &&
                name !== "000148_lifecycle_verification" &&
                name !== "000147_review_skills_mutation_identity" &&
                name !== "000146_drop_review_configuration_projection" &&
                name !== "000133_allow_first_time_scm_identity_bind",
              "000102_sdk_growth_current_authority",
            ),
          ),
        ).toBe(
          "sha256:5faad7059a2f57055086dd1571e87706c261a486e8952334401f1d91cc41c97b",
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
  it("canonicalizes only the disposable PUBLIC table-read drift", () => {
    const sql = disposableTargetPublicTableAclCanonicalizationSql();

    expect(sql).toContain(
      "ALTER DEFAULT PRIVILEGES FOR ROLE reviewrouter_role_bootstrap IN SCHEMA public",
    );
    expect(sql).toContain("REVOKE SELECT ON TABLES FROM PUBLIC");
    expect(sql).toContain(
      "REVOKE SELECT ON ALL TABLES IN SCHEMA public FROM PUBLIC",
    );
    expect(sql).not.toContain("REVOKE ALL");
  });
  it("adds Docker exec interactive mode when psql reads SQL from stdin", () => {
    expect(
      normalizeRehearsalDockerInvocation(
        ["exec", "rr-pg17-disposable", "psql", "-U", "postgres"],
        "SELECT 1;\n",
      ),
    ).toEqual({
      args: [
        "exec",
        "--interactive",
        "rr-pg17-disposable",
        "psql",
        "-U",
        "postgres",
      ],
      input: "SELECT 1;\n",
    });
  });
  it.each(["-i", "--interactive"])(
    "does not duplicate an existing Docker exec %s flag",
    (interactiveFlag) => {
      expect(
        normalizeRehearsalDockerInvocation(
          [
            "exec",
            interactiveFlag,
            "rr-pg17-disposable",
            "psql",
            "-U",
            "postgres",
          ],
          "SELECT 1;\n",
        ).args,
      ).toEqual([
        "exec",
        interactiveFlag,
        "rr-pg17-disposable",
        "psql",
        "-U",
        "postgres",
      ]);
    },
  );
  it("moves psql command SQL to interactive stdin and keeps it out of argv", () => {
    const sql =
      "SELECT 'postgresql://postgres:secret-canary@127.0.0.1/reviewrouter';";
    const invocation = normalizeRehearsalDockerInvocation(
      ["exec", "rr-pg17-disposable", "psql", "-U", "postgres", "-Atqc", sql],
      undefined,
    );

    expect(invocation.args).toEqual([
      "exec",
      "--interactive",
      "rr-pg17-disposable",
      "psql",
      "-U",
      "postgres",
      "-Atq",
    ]);
    expect(invocation.args.join(" ")).not.toContain("SELECT");
    expect(invocation.args.join(" ")).not.toContain("secret-canary");
    expect(invocation.input).toBe(sql);
  });
  it("waits for the final PostgreSQL server over loopback TCP", () => {
    const calls: Array<{
      args: string[];
      options?: { input?: string; timeout?: number };
    }> = [];
    waitForFinalPostgresServer((args, options) => {
      calls.push({ args, options });
      return "1\n";
    }, "rr-pg17-disposable");

    expect(calls).toEqual([
      {
        args: [
          "exec",
          "rr-pg17-disposable",
          "psql",
          "--host",
          "127.0.0.1",
          "--username",
          "postgres",
          "--dbname",
          "review_router",
          "--no-psqlrc",
          "--tuples-only",
          "--no-align",
          "--quiet",
        ],
        options: { input: "SELECT 1;\n", timeout: 2_000 },
      },
    ]);
  });
  it("supports a provider-named PostgreSQL bootstrap administrator", () => {
    const calls: string[][] = [];
    waitForFinalPostgresServer(
      (args) => {
        calls.push(args);
        return "1\n";
      },
      "rr-pg17-disposable",
      { username: "reviewrouter_role_bootstrap" },
    );

    expect(calls[0]).toContain("reviewrouter_role_bootstrap");
    expect(calls[0]).not.toContain("postgres");
  });
  it("retries final-server readiness only up to the configured bound", () => {
    let probes = 0;
    let sleeps = 0;
    expect(() =>
      waitForFinalPostgresServer(
        (args) => {
          if (args.includes("psql")) {
            probes += 1;
            throw new Error("not ready");
          }
          sleeps += 1;
          return "";
        },
        "rr-pg17-disposable",
        { maxAttempts: 3 },
      ),
    ).toThrow("private_pg17_rehearsal_database_timeout");
    expect({ probes, sleeps }).toEqual({ probes: 3, sleeps: 2 });
  });
  it("keeps probe SQL and failed-command secrets out of argv and diagnostics", () => {
    const argv: string[][] = [];
    let diagnostic: Error | undefined;
    try {
      waitForFinalPostgresServer(
        (args) => {
          argv.push(args);
          if (args.includes("psql"))
            throw new Error(
              "SELECT 1; postgresql://postgres:secret-canary@127.0.0.1/reviewrouter",
            );
          return "";
        },
        "rr-pg17-disposable",
        { maxAttempts: 2 },
      );
    } catch (error) {
      diagnostic = error as Error;
    }

    expect(argv.flat().join(" ")).not.toContain("SELECT 1");
    expect(argv.flat().join(" ")).not.toContain("secret-canary");
    expect(diagnostic?.message).toBe("private_pg17_rehearsal_database_timeout");
    expect(diagnostic?.message).not.toContain("SELECT 1");
    expect(diagnostic?.message).not.toContain("secret-canary");
  });
  it("binds the persisted runner job to the authority-owned pre-dispatch time", () => {
    const providerCreationNotBefore = "2026-08-12T00:00:00.000Z";
    expect(
      createRehearsalRunnerJobBinding({
        identity: {
          baseServiceId: "srv-disposable",
          renderJobId: "job-role",
          cleanupCanary: "rr-cleanup:disposable-rehearsal:rr-role",
        },
        observation: { observedAt: "2026-08-12T00:00:01.000Z" },
        lifecycle: "role",
        provisioningIntentId: `rri-${"a".repeat(64)}`,
        providerCreationNotBefore,
      }),
    ).toEqual({
      rolloutId: "disposable-rehearsal",
      serviceId: "srv-disposable",
      jobId: "job-role",
      observedAt: "2026-08-12T00:00:01.000Z",
      providerCreationNotBefore,
      cleanupCanary: "rr-cleanup:disposable-rehearsal:rr-role",
      lifecycle: "role",
      provisioningIntentId: `rri-${"a".repeat(64)}`,
    });
  });
  it("routes rehearsal state through production use cases, SQL generators, and evidence verifier", () => {
    const source = readFileSync(
      "scripts/rehearse-private-pg17-rollout.mjs",
      "utf8",
    );
    const releaseMigrationSource = readFileSync(
      "scripts/run-codex-rotating-release-migration.mjs",
      "utf8",
    );
    for (const required of [
      "ReleaseRolloutUseCases",
      "TransactionalServiceCutover",
      "AuthenticatedRunnerLedgerAdapter",
      "HttpProviderAuthorityDecisionAdapter",
      "createReleaseControlApp",
      "rr-authority-pg17-",
      "releaseAuthorityMigrationBundle",
      "releaseAuthorityBootstrapCleanupSql",
      "releaseAuthorityBootstrapTerminalSql",
      "private_pg17_rehearsal_authority_terminal_state_unproven",
      "private_pg17_rehearsal_authority_migration_postcondition_unproven",
      '"reviewrouter_release_control",\n        `SELECT json_build_object(',
      "activationAuthorityProvisioningSql",
      "reviewrouter_activation_permit_installer",
      "reviewrouter_activation_receipt_reader",
      "targetReceiptReaderPrisma",
      "durableActivationReceipt",
      "trustedDatabaseIdentity",
      "authorityOwnerRoleName",
      "installerRoutineBodySha256",
      "readerRoutineBodySha256",
      "reviewrouter_provider_authority",
      "reviewrouter_migration_issuer",
      "reviewrouter_bootstrap_administrator",
      "NOSUPERUSER NOCREATEDB CREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 1",
      "GRANT pg_signal_backend TO reviewrouter_bootstrap_administrator",
      "reviewrouter_rehearsal_authority_bootstrap",
      "SET createrole_self_grant=''",
      "ALTER DATABASE review_router OWNER TO ${authorityBootstrapRole}",
      "releaseAuthorityProviderRootProbeSql",
      'rr_root_probe_${randomBytes(16).toString("hex")}',
      "releaseAuthorityBootstrapPreparationSql",
      "releaseAuthorityBootstrapProvisioningSql",
      "releaseAuthorityBootstrapRelinquishSql",
      "providerAuthorityPrisma",
      "Promise.allSettled",
      "private_pg17_rehearsal_authority_replay_unproven",
      "private_pg17_rehearsal_authority_conflict_unproven",
      "private_pg17_rehearsal_authority_outage_unproven",
      "private_pg17_rehearsal_authority_database_isolation_unproven",
      "renderSourceRecoveryManifestSha256",
      "targetServiceConfigurationSha256",
      "executeCanonicalRoleBootstrap",
      "executeCanonicalReleaseMigration",
      "executePrivateGenerationActivation",
      "roleProvisioningSql",
      "private_pg17_rehearsal_pgcrypto_acl_failed",
      "extension.extname = 'pgcrypto'",
      "'reviewrouter_activation_receipt_reader', routine.oid, 'EXECUTE'",
      "acl.grantee = 0",
      "runtimeGrantSql",
      "activationRoutineBodyTrustRoots",
      "assembleTrustedRolloutEvidence",
      "reconnectDenied",
      "beginCompensation",
      "assertPromotionAllowed",
      "REVIEW_ROUTER_DATABASE_URL_FILE",
      "createDatabaseCredentialBoundary",
      '"000069_release_rollout_ledger"',
      '"000070_runtime_generation_witness_proof"',
      '"000071_transactional_service_transition"',
      '"000072_runtime_canary_challenge"',
      "private_pg17_rehearsal_migration_boundary_unclassified",
      "private_pg17_rehearsal_command_failed",
      "sanitizedDiagnosticError",
      "redactedErrorChain",
    ])
      expect(source).toContain(required);
    expect(source).not.toContain(
      "SELECT count(*) FROM reviewrouter_activation.activation_receipt",
    );
    expect(source).toMatch(
      /const authorityProviderRoot[\s\S]+releaseAuthorityProviderRootProbeSql[\s\S]+releaseAuthorityBootstrapPreparationSql[\s\S]+releaseAuthorityBootstrapProvisioningSql[\s\S]+finally[\s\S]+releaseAuthorityBootstrapRelinquishSql[\s\S]+releaseAuthorityMigrationBundle[\s\S]+releaseAuthorityBootstrapCleanupSql[\s\S]+releaseAuthorityBootstrapTerminalSql/u,
    );
    expect(source).toContain("createdContainers: facts.createdContainers");
    expect(source).toContain("sourceContainer: source");
    expect(source).toMatch(
      /verifyProductionPathRehearsal\(\{[\s\S]*createdContainers,[\s\S]*captureOnly,/u,
    );
    const activationTrustRootContract =
      /export function activationRoutineBodyTrustRoots\(\) \{([\s\S]+?)\n\}/u.exec(
        releaseMigrationSource,
      )?.[1];
    expect(activationTrustRootContract).toBeDefined();
    expect(source).toContain(
      "const activationTrustRoots = activationRoutineBodyTrustRoots()",
    );
    expect(source).toContain("activationTrustRoots.installerRoutineBodySha256");
    expect(source).toContain("activationTrustRoots.readerRoutineBodySha256");
    expect(activationTrustRootContract).toContain(
      'digestBody("install_permit")',
    );
    expect(activationTrustRootContract).toContain('digestBody("activate")');
    expect(activationTrustRootContract).toContain('digestBody("read_receipt")');
    expect(releaseMigrationSource).toContain(
      "encode(pg_catalog.sha256(convert_to(installer.prosrc,'UTF8')),'hex')",
    );
    expect(releaseMigrationSource).toContain(
      "encode(pg_catalog.sha256(convert_to(reader.prosrc,'UTF8')),'hex')",
    );
    const installer = readFileSync(
      "scripts/install-release-authority-db.mjs",
      "utf8",
    );
    const canonicalMigrationList = readFileSync(
      "apps/api/src/release-authority/domain/readiness-contract.mjs",
      "utf8",
    );
    const legacyCatalogList = installer.slice(
      installer.indexOf("const legacyCatalogPaths"),
      installer.indexOf("const legacyCatalogChecksums"),
    );
    expect(
      canonicalMigrationList.indexOf("000001_release_authority"),
    ).toBeLessThan(
      canonicalMigrationList.indexOf("000002_external_effect_protocol"),
    );
    expect(canonicalMigrationList).toContain(
      "packages/platform/release-authority-db/migrations/${name}/migration.sql",
    );
    expect(
      canonicalMigrationList.match(/000001_release_authority/gu),
    ).toHaveLength(1);
    expect(
      canonicalMigrationList.match(/000002_external_effect_protocol/gu),
    ).toHaveLength(1);
    expect(
      legacyCatalogList.match(/000001_release_authority\/migration\.sql/gu),
    ).toHaveLength(1);
    expect(
      legacyCatalogList.match(
        /000002_external_effect_protocol\/migration\.sql/gu,
      ),
    ).toHaveLength(1);
    expect(
      canonicalMigrationList.indexOf("000002_external_effect_protocol"),
    ).toBeLessThan(
      canonicalMigrationList.indexOf("000002_transactional_service_transition"),
    );
    expect(
      canonicalMigrationList.match(/000002_transactional_service_transition/gu),
    ).toHaveLength(1);
    expect(
      canonicalMigrationList.indexOf("000003_partial_source_freeze"),
    ).toBeLessThan(
      canonicalMigrationList.indexOf("000005_late_runner_effects"),
    );
    expect(
      canonicalMigrationList.match(/000005_late_runner_effects/gu),
    ).toHaveLength(1);
    expect(
      canonicalMigrationList.indexOf("000005_late_runner_effects"),
    ).toBeLessThan(
      canonicalMigrationList.indexOf("000007_compensation_effect_fence"),
    );
    expect(
      canonicalMigrationList.match(/000007_compensation_effect_fence/gu),
    ).toHaveLength(1);
    expect(source).not.toContain(
      "GRANT SELECT ON reviewrouter_activation.activation_receipt TO reviewrouter_role_bootstrap",
    );
    expect(source).not.toContain("writersSuspended: true");
    expect(source).not.toContain(
      'command === "pnpm" && step === "deploy_migrations"',
    );
    expect(source).not.toContain("rehearsal_001");
    expect(source).not.toMatch(/"run",\s*"--env",\s*"POSTGRES_PASSWORD/u);
    expect(source).not.toContain("env: { ...process.env, DATABASE_URL:");
    expect(source).not.toContain("persistLedger");
    expect(source).not.toContain("RENDER_API_KEY");
    expect(source).not.toContain("GITHUB_TOKEN");
    expect(source).toContain("JSON.stringify(safe)");
  });
  it("executes the canonical effective-principal projection on PG16 and PG17", () => {
    const source = readFileSync(
      "scripts/rehearse-private-pg17-rollout.mjs",
      "utf8",
    );

    expect(source).toContain("sql(source, effectivePrincipalInventorySql)");
    expect(source).toContain("sql(target, effectivePrincipalInventorySql)");
    expect(source).toContain(
      "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO PUBLIC",
    );
    expect(source).toContain("default:postgres:r:public");
    expect(source).toContain(
      "private_pg17_rehearsal_pg16_default_acl_projection_failed",
    );
    expect(source).toContain(
      "private_pg17_rehearsal_pg17_default_acl_projection_failed",
    );
    expect(source).toContain(
      "private_pg17_rehearsal_target_principal_inventory_failed",
    );
    expect(source).toContain(
      "private_pg17_rehearsal_public_acl_drift_unproven",
    );
    expect(source).toContain(
      "private_pg17_rehearsal_public_acl_cleanup_failed",
    );
    expect(source).toContain(
      "deploymentRevision: canonicalEnv.REVIEW_ROUTER_RELEASE_COMMIT_SHA",
    );
    expect(source).toContain(
      "artifactDigest: canonicalEnv.REVIEW_ROUTER_RELEASE_IMAGE_DIGEST",
    );
    expect(source).not.toContain("closeBootstrapGuardRead");
    expect(source).toContain(
      "GRANT USAGE ON SCHEMA reviewrouter_activation TO reviewrouter_role_bootstrap",
    );
    expect(source).toContain("REVIEW_ROUTER_RUNTIME_SERVICE_ID: serviceId");
    expect(source).toContain(
      "REVIEW_ROUTER_RUNTIME_DEPLOYMENT_PROVENANCE: digest.slice(-64)",
    );
    expect(source).toContain("servicePostcondition: current.postcondition");
    expect(source).toContain("normalizedServicePostconditionSha256(");
    expect(source).toContain('const nonce = "a".repeat(48)');
    expect(source).toContain("expectedGeneration");
    expect(source).toContain("serviceFacts");
    expect(source).toContain("proowner=to_regrole('postgres')");
    expect(source).not.toContain("proowner='postgres'::regrole");
    expect(source).toContain(
      "POSTGRES_USER=reviewrouter_provider_administrator",
    );
    expect(source).not.toContain("POSTGRES_USER=reviewrouter_role_bootstrap");
    expect(source).toContain(
      "CREATE ROLE reviewrouter_role_bootstrap LOGIN PASSWORD 'disposable-bootstrap' SUPERUSER CREATEROLE",
    );
    expect(source).not.toContain(
      "GRANT CREATE ON DATABASE review_router TO reviewrouter_role_bootstrap",
    );
    expect(source).toContain("$remove_pg17_provider_memberships$");
    expect(source).toContain("'REVOKE %I FROM %I GRANTED BY CURRENT_ROLE'");
    expect(source).toContain("membership.member=provider_role.oid");
    expect(source).toContain("UPDATE pg_catalog.pg_authid");
    expect(
      source.indexOf("CREATE EXTENSION IF NOT EXISTS pgcrypto"),
    ).toBeLessThan(source.indexOf("UPDATE pg_catalog.pg_authid"));
    expect(source).toContain("$provider_extension_owners$");
    expect(source.indexOf("$provider_extension_owners$")).toBeLessThan(
      source.indexOf("UPDATE pg_catalog.pg_authid"),
    );
    expect(source).toContain("'providerAdministratorInert'");
    expect(source).toContain(
      "disposableProviderRoles.bootstrapSuperuser !== true",
    );
    expect(source).not.toContain("bootstrapDemotion");
    expect(source).not.toContain(
      'sql(target, "ALTER ROLE reviewrouter_role_bootstrap',
    );
    expect(source).toContain("rolcanlogin AND rolsuper AND NOT rolcreatedb");
    expect(source).toContain(
      "AND rolcreaterole AND NOT rolreplication AND NOT rolbypassrls",
    );
    expect(source).toContain(
      "rolcanlogin AND NOT rolsuper AND NOT rolcreatedb",
    );
    expect(source).toContain(
      "AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls",
    );
    expect(source).toContain(
      "private_pg17_rehearsal_bootstrap_privilege_failed",
    );
    expect(source).toContain(
      "private_pg17_rehearsal_bootstrap_demotion_failed",
    );
    const roleBootstrap = source.indexOf(
      "const result = executeCanonicalRoleBootstrap(",
    );
    const preProvisioningPrivilegeProof = source.lastIndexOf(
      "facts.assertCanonicalBootstrapPrivileged();",
      roleBootstrap,
    );
    const postProvisioningDemotionProof = source.indexOf(
      "facts.assertCanonicalBootstrapDemoted();",
      roleBootstrap,
    );
    const bootstrapStage = source.indexOf('runStage("bootstrap_target_roles"');
    const releaseMigrationStage = source.indexOf(
      "runRehearsalReleaseMigration({",
      bootstrapStage,
    );
    expect(preProvisioningPrivilegeProof).toBeGreaterThan(-1);
    expect(preProvisioningPrivilegeProof).toBeLessThan(roleBootstrap);
    expect(postProvisioningDemotionProof).toBeGreaterThan(roleBootstrap);
    expect(bootstrapStage).toBeGreaterThan(postProvisioningDemotionProof);
    expect(bootstrapStage).toBeLessThan(releaseMigrationStage);
    expect(source).toContain("rehearsal_canonical_step_failed:${step}");
    expect(source).toContain("safePostgresErrorClassification(result.stderr)");
    expect(source).toMatch(
      /const classification = safePostgresErrorClassification\(result\.stderr\);[\s\S]*?rehearsal_canonical_postgres_error:\$\{step\}:\$\{classification\}/u,
    );
    expect(source).toContain("rehearsal_control_stage_started:health_ready");
    expect(source).toContain("expectedDatabaseIdentity");
    expect(source.indexOf('runStage("quiesce_source"')).toBeLessThan(
      source.indexOf('runStage("capture_source_backup"'),
    );
    const sourceReceiptSeed = source.indexOf(
      "persistRehearsalSourceOwnedReceipt(sql, source, sourceLegacyAmbiguity)",
    );
    const physicalDump = source.indexOf('"pg_dump"', sourceReceiptSeed);
    expect(sourceReceiptSeed).toBeGreaterThan(-1);
    expect(physicalDump).toBeGreaterThan(sourceReceiptSeed);
    expect(source).toContain(
      "CREATE TRIGGER source_legacy_ambiguity_receipt_immutable_guard",
    );
    expect(source).toContain(
      "CREATE FUNCTION release_authority.source_receipt_canonical_json(value jsonb)",
    );
    expect(source).toContain(
      "sourceSystemIdentifier,\n      sourceLegacyAmbiguity,",
    );
    expect(
      source.match(/= rehearsalLegacyAmbiguityReceipt\(\{/gu),
    ).toHaveLength(1);
    expect(source).toContain(
      "useCases.runReleaseMigration(rollout, sourceLegacyAmbiguity)",
    );
    expect(source).toContain(
      "REVIEW_ROUTER_MIGRATION_PERMIT_SOURCE_LEGACY_AMBIGUITY_BASE64URL",
    );
    expect(source).toContain(
      "Buffer.from(JSON.stringify(permit.sourceLegacyAmbiguity))",
    );
    expect(source).toContain(
      "REVIEW_ROUTER_MIGRATION_PERMIT_ELIGIBILITY_CUTOFF",
    );
    expect(source).toContain(
      "private_pg17_rehearsal_source_legacy_ambiguity_missing",
    );
    expect(source).toContain(
      "rehearsal_control_health_not_ready:status=${status}",
    );
    expect(source).toContain("rehearsal_canonical_postgres_error:${step}");
    expect(source).toContain("rehearsal_canonical_step_started:${safeStep}");
    expect(source).toContain("rehearsal_canonical_step_completed:${safeStep}");
    expect(source).toContain(
      '"rehearsal_migration_substep_started:configuration\\n"',
    );
    expect(source).toContain(
      '"rehearsal_migration_substep_completed:configuration\\n"',
    );
    expect(source).toContain('"rehearsal_migration_substep_started:permit\\n"');
    expect(source).toContain(
      '"rehearsal_migration_substep_completed:permit\\n"',
    );
    expect(source).toContain(
      "rehearsal_stage_failed:${safeName}:${safeRehearsalStageErrorDiagnostic(safeName, error)}",
    );
    expect(source).toContain(
      "migrationManifestIdentity:\n              current.activationReceipt.postManifestIdentity",
    );
    expect(source).toContain(
      "rehearsal_migration_substep_started:canonical_migration",
    );
    expect(source).toContain(
      "rehearsal_migration_substep_completed:verify_migration_evidence",
    );
    expect(source).toContain(
      "targetRecoveryWitnessSha256: rollout.target.recoveryWitnessSha256",
    );
    expect(source).toContain(
      "migrationTransition: rollout.migrationTransition",
    );
    expect(source).toContain('"observe_migration_checksum"');
    expect(source).toContain(
      "private_pg17_rehearsal_provider_administrator_convergence_failed",
    );
    expect(
      source.indexOf("disposableTargetPublicTableAclCanonicalizationSql()"),
    ).toBeLessThan(source.indexOf("activationAuthorityProvisioningSql()"));
    expect(source).toContain("if (!targetPrincipalDecision.accepted)");
    expect(source).not.toContain("targetPrincipalDecision.allowed");
    expect(source).not.toContain("draftPolicyForDisposableRehearsal");
    expect(source).toMatch(
      /trustedActivationCatalogPolicies:\s+captureOnly\s+\? canonicalActivationCatalogPolicies\s+: authorizeCanonicalActivationCatalogPolicies/u,
    );
    expect(source).toContain(
      "const releaseCommitSha = facts.canonicalEnv.REVIEW_ROUTER_RELEASE_COMMIT_SHA",
    );
    expect(source).toContain("expectedCommitSha: releaseCommitSha");
    expect(source).toContain("commitSha: releaseCommitSha");
    expect(source).toContain("sourceCommitSha: releaseCommitSha");
    expect(source).toContain(
      "private_pg17_rehearsal_activation_catalog_policy_trust_root_blocked",
    );
    const releaseMigration = source.indexOf(
      "migratedRollout = await runStage(",
    );
    const capturePreparation = source.indexOf(
      '"prepare_activation_catalog_capture"',
    );
    const capture = source.indexOf(
      '"capture_activation_catalog_policy_candidate"',
    );
    const marker = source.indexOf(
      '"mark_disposable_activation_catalog_database"',
    );
    const fixtureCleanup = source.indexOf(
      "cleanupCaptureOnlyRehearsalFixtures({",
      releaseMigration,
    );
    expect(source).toContain("facts.sql(facts.targetContainer, statement)");
    expect(source).toContain(
      'if (captureOnly) sql(source, "DROP TABLE public.rehearsal_items CASCADE")',
    );
    expect(source).toContain(
      'sql(target, "DROP TABLE public.rehearsal_items CASCADE")',
    );
    expect(source).not.toContain(
      "ALTER TABLE rehearsal_items OWNER TO reviewrouter_role_bootstrap",
    );
    expect(source).toContain(
      `'reviewrouter_api','public."AuditEvent"','INSERT'`,
    );
    const stageTarget = source.indexOf(
      "useCases.stageTargetServices(migratedRollout)",
    );
    const activate = source.indexOf('runStage("activate_target_generation"');
    expect(releaseMigration).toBeGreaterThan(-1);
    expect(capturePreparation).toBeGreaterThan(-1);
    expect(capturePreparation).toBeLessThan(releaseMigration);
    expect(marker).toBeLessThan(fixtureCleanup);
    expect(fixtureCleanup).toBeLessThan(capture);
    expect(capture).toBeLessThan(stageTarget);
    expect(stageTarget).toBeLessThan(activate);
    expect(marker).toBeLessThan(capture);
    const fixtureCleanupBranch = source.slice(
      fixtureCleanup,
      source.indexOf("const stdout = canonicalRun(", fixtureCleanup),
    );
    expect(fixtureCleanupBranch).toContain(
      "facts.sql(facts.targetContainer, statement)",
    );
    expect(fixtureCleanupBranch).not.toContain(
      "REVIEW_ROUTER_ROLE_BOOTSTRAP_DATABASE_URL",
    );
    expect(fixtureCleanupBranch).not.toContain(
      "REVIEW_ROUTER_RELEASE_MIGRATION_DATABASE_URL",
    );
    const captureBranch = source.slice(marker, stageTarget);
    expect(captureBranch).toContain(
      "REVIEW_ROUTER_ROLE_BOOTSTRAP_DATABASE_URL",
    );
    expect(captureBranch).toContain(
      "REVIEW_ROUTER_RELEASE_MIGRATION_DATABASE_URL",
    );
    expect(captureBranch).toContain(
      "canonicalActivationCatalogPolicyCandidateSql",
    );
    expect(captureBranch).not.toContain("install_activation_permit");
    expect(captureBranch).not.toContain("executePrivateGenerationActivation");
    expect(
      source.match(
        /canonicalRun\(\s*"mark_disposable_activation_catalog_database"/gu,
      ),
    ).toHaveLength(1);
    expect(source).not.toContain("rehearsal_capture_debug_");
  });
});
