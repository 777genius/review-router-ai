import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stripAtomicMigrationEnvelope } from "../run-codex-rotating-release-migration.mjs";
import {
  readRenderSchemaHandoffCatalog,
  readReviewedRenderManagedContract,
  renderSchemaHandoffCheckoutExtension,
  renderReviewSkillsCheckoutExtension,
} from "./render-schema-handoff-policy.mjs";
import {
  renderSchemaHandoffDependencySql,
  renderSchemaHandoffTransaction,
} from "./render-schema-handoff-transaction.mjs";

const catalog = readRenderSchemaHandoffCatalog();
const ledger = (count = 89) =>
  catalog.slice(0, count).map((r, i) => ({
    ...r,
    id: `00000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`,
    startedAt: "2026-08-01T00:00:00.000001Z",
    finishedAt: "2026-08-01T00:00:01.000001Z",
    rolledBackAt: null,
    appliedStepsCount: 1,
    logsPresent: false,
    hasLogs: false,
    logsDigest: null,
  }));
const input = () => ({
  ledger: ledger(),
  retainedBinding: {
    operationId: "12345678-abcd-abcd-abcd-123456789abc",
    implementationSha: "a".repeat(40),
    custodyDigest: `sha256:${"b".repeat(64)}`,
  },
  originalMembership: {
    role: "reviewrouter_release_schema_owner",
    member: "reviewrouter",
    grantor: "postgres",
    adminOption: true,
    inheritOption: false,
    setOption: false,
  },
});

describe("bounded managed89-to92 transaction construction", () => {
  it("keeps the reader-to-builder boundary at92 for checkout217 and excludes application-only migrations", () => {
    expect(readdirSync("packages/platform/db/prisma/migrations")).toHaveLength(
      217,
    );
    expect(catalog).toHaveLength(92);
    const sql = renderSchemaHandoffTransaction(input());
    expect(sql).toContain(
      "(SELECT count(*) FROM public._prisma_migrations)<>92",
    );
    expect(
      sql.match(/^INSERT INTO public\._prisma_migrations/gmu),
    ).toHaveLength(3);
    // The terminal ledger predicate pins every reviewed identity inline. The
    // shared builder encodes them as one jsonb_to_recordset literal instead of
    // a VALUES list; the requirement is unchanged - all 92 must be present.
    const terminal = sql.slice(sql.indexOf("jsonb_to_recordset("));
    expect(terminal).toContain('e("migrationName" text,checksum text)');
    for (const row of catalog)
      expect(terminal).toContain(
        `{"migrationName":"${row.migrationName}","checksum":"${row.checksum}"}`,
      );
    const extensions = [
      ...renderSchemaHandoffCheckoutExtension,
      ...renderReviewSkillsCheckoutExtension,
      {
        migrationName: "000096_hosted_pool_public_repository_eligibility",
        checksum: createHash("sha256")
          .update(
            readFileSync(
              "packages/platform/db/prisma/migrations/000096_hosted_pool_public_repository_eligibility/migration.sql",
            ),
          )
          .digest("hex"),
      },
      {
        migrationName: "000098_certified_fork_effect_archive",
        checksum: createHash("sha256")
          .update(
            readFileSync(
              "packages/platform/db/prisma/migrations/000098_certified_fork_effect_archive/migration.sql",
            ),
          )
          .digest("hex"),
      },
      {
        migrationName: "000099_certified_fork_proof_facts",
        checksum: createHash("sha256")
          .update(
            readFileSync(
              "packages/platform/db/prisma/migrations/000099_certified_fork_proof_facts/migration.sql",
            ),
          )
          .digest("hex"),
      },
      {
        migrationName: "000100_hosted_codex_device_login",
        checksum: createHash("sha256")
          .update(
            readFileSync(
              "packages/platform/db/prisma/migrations/000100_hosted_codex_device_login/migration.sql",
            ),
          )
          .digest("hex"),
      },
      {
        migrationName: "000101_sdk_growth_authority",
        checksum: createHash("sha256")
          .update(
            readFileSync(
              "packages/platform/db/prisma/migrations/000101_sdk_growth_authority/migration.sql",
            ),
          )
          .digest("hex"),
      },
      {
        migrationName: "000102_sdk_growth_current_authority",
        checksum: createHash("sha256")
          .update(
            readFileSync(
              "packages/platform/db/prisma/migrations/000102_sdk_growth_current_authority/migration.sql",
            ),
          )
          .digest("hex"),
      },
      {
        migrationName: "000103_sdk_growth_authority_custody",
        checksum: createHash("sha256")
          .update(
            readFileSync(
              "packages/platform/db/prisma/migrations/000103_sdk_growth_authority_custody/migration.sql",
            ),
          )
          .digest("hex"),
      },
      {
        migrationName: "000104_hosted_pool_request_scoped_failover",
        checksum: createHash("sha256")
          .update(
            readFileSync(
              "packages/platform/db/prisma/migrations/000104_hosted_pool_request_scoped_failover/migration.sql",
            ),
          )
          .digest("hex"),
      },
      {
        migrationName: "000105_sdk_growth_publication_effect",
        checksum: createHash("sha256")
          .update(
            readFileSync(
              "packages/platform/db/prisma/migrations/000105_sdk_growth_publication_effect/migration.sql",
            ),
          )
          .digest("hex"),
      },
      {
        migrationName: "000106_sdk_growth_finalized_report_logical_identity",
        checksum: createHash("sha256")
          .update(
            readFileSync(
              "packages/platform/db/prisma/migrations/000106_sdk_growth_finalized_report_logical_identity/migration.sql",
            ),
          )
          .digest("hex"),
      },
      {
        migrationName: "000107_hosted_v4_relay_turn_contract",
        checksum: createHash("sha256")
          .update(
            readFileSync(
              "packages/platform/db/prisma/migrations/000107_hosted_v4_relay_turn_contract/migration.sql",
            ),
          )
          .digest("hex"),
      },
      ...[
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
        "000150_skills_catalog_security",
        "000151_review_history",
        "000152_memory_automatic_source",
        "000152_review_run_gateway_allocations",
        "000153_conversation_processing",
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
      ].map((migrationName) => ({
        migrationName,
        checksum: createHash("sha256")
          .update(
            readFileSync(
              `packages/platform/db/prisma/migrations/${migrationName}/migration.sql`,
            ),
          )
          .digest("hex"),
      })),
    ];
    for (const row of extensions) {
      expect(sql).not.toContain(row.migrationName);
      expect(sql).not.toContain(row.checksum);
    }
    const extensionLedger = extensions.map(
      (row: { migrationName: string; checksum: string }, index: number) => ({
        ...ledger(1)[0]!,
        ...row,
        id: `00000000-0000-0000-0000-${String(93 + index).padStart(12, "0")}`,
      }),
    );
    for (let count = 1; count <= extensions.length; count++)
      expect(() =>
        renderSchemaHandoffTransaction({
          ...input(),
          ledger: [...ledger(92), ...extensionLedger.slice(0, count)],
        }),
      ).toThrow("managed_ledger_count");
  });

  it("keeps all three fixed migration bodies and ledger changes inside one uncommitted transaction", () => {
    const sql = renderSchemaHandoffTransaction(input());
    expect(sql.match(/^BEGIN;$/gmu)).toHaveLength(1);
    expect(sql.match(/^COMMIT;$/gmu)).toBeNull();
    expect(
      sql.match(/^INSERT INTO public\._prisma_migrations/gmu),
    ).toHaveLength(3);
    expect(sql.match(/^UPDATE public\._prisma_migrations/gmu)).toHaveLength(3);
    for (const r of catalog.slice(89)) {
      const source = readFileSync(
        `packages/platform/db/prisma/migrations/${r.migrationName}/migration.sql`,
        "utf8",
      );
      expect(sql).toContain(
        `SET LOCAL search_path = public, pg_temp;\n${stripAtomicMigrationEnvelope(source, r.migrationName)}\nSET LOCAL search_path = pg_catalog, public;`,
      );
    }
    expect(sql).toContain(
      'LOCK TABLE public."CodexOAuthSecretNamespace" IN SHARE ROW EXCLUSIVE MODE;',
    );
    expect(sql).toContain(
      "codex_oauth_v4_v5_compatibility_predecessor_evidence_missing",
    );
    expect(sql.indexOf("render_retained_guard_drift")).toBeLessThan(
      sql.indexOf("DROP TRIGGER reviewrouter_managed_retained_ledger_guard"),
    );
    expect(sql.indexOf("render_handoff_baseline_changed")).toBeLessThan(
      sql.indexOf("GRANT reviewrouter_release_schema_owner"),
    );
    expect(sql).toContain("GRANTED BY reviewrouter RESTRICT;");
    expect(sql).not.toMatch(/migrate resolve|REASSIGN OWNED|DROP OWNED/u);
  });

  it("only transfers the schema and namespace; dependency grants use explicit columns and grantor", () => {
    const sql = renderSchemaHandoffTransaction(input());
    expect(
      sql.match(
        /^ALTER (?:SCHEMA|TABLE).*OWNER TO reviewrouter_release_schema_owner;$/gmu,
      ),
    ).toEqual([
      "ALTER SCHEMA public OWNER TO reviewrouter_release_schema_owner;",
      'ALTER TABLE public."CodexOAuthSecretNamespace" OWNER TO reviewrouter_release_schema_owner;',
    ]);
    const grants = renderSchemaHandoffDependencySql.split("\n");
    expect(grants).toHaveLength(11);
    for (const grant of grants)
      expect(grant).toMatch(/GRANTED BY reviewrouter;$/u);
    expect(renderSchemaHandoffDependencySql).not.toMatch(
      /ALL|SELECT ON|UPDATE ON|DELETE|TRUNCATE|OWNED|WITH GRANT OPTION/u,
    );
    expect(grants.filter((g) => g.startsWith("GRANT UPDATE"))).toHaveLength(3);
    for (const grant of grants.filter((g) => g.startsWith("GRANT UPDATE")))
      expect(grant).toContain('UPDATE ("id")');
  });

  it.each([76, 88, 90, 91, 92])(
    "rejects a %i-row request instead of replaying a partial or committed handoff",
    (count) => {
      expect(() =>
        renderSchemaHandoffTransaction({ ...input(), ledger: ledger(count) }),
      ).toThrow();
    },
  );

  it.each([
    { finishedAt: null },
    { rolledBackAt: "2026-08-01T00:00:02.000001Z" },
    { hasLogs: true },
    { logsDigest: `sha256:${"c".repeat(64)}` },
    { appliedStepsCount: 0 },
    { unknown: true },
  ])(
    "keeps failed, logged and ambiguous history out of transaction construction %#",
    (change) => {
      const state = input();
      Object.assign(state.ledger[0]!, change);
      expect(() => renderSchemaHandoffTransaction(state)).toThrow(
        "managed_ledger_history",
      );
    },
  );

  it("binds the entire prior ledger and original grantor without using a fixture as approval", () => {
    const state = input();
    const plan = renderSchemaHandoffTransaction(state);
    state.ledger[0]!.id = "11111111-1111-1111-1111-111111111111";
    expect(renderSchemaHandoffTransaction(state)).not.toBe(plan);
    expect(() =>
      readReviewedRenderManagedContract("managed-schema-handoff"),
    ).toThrow("managed_independent_review_missing");
    state.originalMembership.grantor = "reviewrouter";
    expect(() => renderSchemaHandoffTransaction(state)).toThrow(
      "managed_original_membership",
    );
  });
});
