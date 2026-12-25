import { describe, expect, it } from "vitest";
import {
  partitionRenderSchemaHandoffCheckout,
  readRenderManagedCheckoutInventory,
} from "./render-schema-handoff-policy.mjs";
import { readRenderHistorical96CheckoutInventory } from "./render-historical96-checkout.mjs";

const keyName = "000110_provider_api_key_workspace_management";
const predecessor = "000109_sdk_growth_verifier_assignment_lock";
// Isolate the original key addition against the frozen pre-MiMO source catalog.
const originalHistory = readRenderManagedCheckoutInventory()
  .filter(
    (row) =>
      row.migrationName !== keyName &&
      row.migrationName !== "000126_review_configuration_mimo_auth_kind" &&
      row.migrationName !== "000127_owner_workspace_deletion" &&
      row.migrationName !== "000128_account_admission_row_lock" &&
      row.migrationName !== "000129_personal_run_snapshot_v2" &&
      row.migrationName !== "000130_personal_canonical_operations" &&
      row.migrationName !== "000131_personal_canonical_unentered_claim" &&
      row.migrationName !== "000132_review_policy_schema_v3" &&
      row.migrationName !== "000134_account_lifecycle" &&
      row.migrationName !== "000134_review_provider_kind_v2_ocr" &&
      row.migrationName !== "000136_provider_usage" &&
      row.migrationName !== "000135_review_run_checkout_repository_lock" &&
      row.migrationName !== "000136_review_skills" &&
      row.migrationName !== "000137_review_skills_capture" &&
      row.migrationName !== "000138_pr_description" &&
      row.migrationName !== "000139_review_context_tools" &&
      row.migrationName !== "000140_personal_oauth_method" &&
      row.migrationName !== "000141_memory_search_projections" &&
      row.migrationName !== "000142_optional_gateway_reasoning" &&
      row.migrationName !== "000144_review_statistics" &&
      row.migrationName !== "000143_workspace_draft_review_setting" &&
      row.migrationName !== "000145_workspace_provider_profiles" &&
      row.migrationName !== "000154_unified_model_dispatch" &&
      row.migrationName !== "000155_usage_member_report_index" &&
      row.migrationName !== "000156_verified_thread_reply" &&
      row.migrationName !== "000157_claude_code_api_key_secret" &&
      row.migrationName !== "000158_review_run_allocation_provider_quota" &&
      row.migrationName !== "000159_producer_reviewer_plan_v2" &&
      row.migrationName !== "000160_personal_credential_import_method" &&
      row.migrationName !== "000161_github_authorization_revision" &&
      row.migrationName !== "000161_native_connection_intent" &&
      row.migrationName !== "000162_inventory_ruleset_revisions" &&
      row.migrationName !== "000163_usage_retention_index" &&
      row.migrationName !== "000164_ruleset_create_uncertainty" &&
      row.migrationName !== "000165_attested_model_request_retry" &&
      row.migrationName !== "000165_installation_sync_latest_index" &&
      row.migrationName !== "000165_webhook_effect_fence" &&
      row.migrationName !== "000166_repository_health_latest_index" &&
      row.migrationName !== "000167_webhook_recovery_intent" &&
      row.migrationName !== "000168_webhook_receipt_order_indexes" &&
      row.migrationName !== "000169_central_identity_sessions" &&
      row.migrationName !== "000169_review_resolution_repository_lock" &&
      row.migrationName !== "000170_github_connection_consent" &&
      row.migrationName !== "000170_installation_runtime_authority" &&
      row.migrationName !== "000171_repository_webhook_mutation_authority" &&
      row.migrationName !== "000172_central_identity_lifecycle_inbox" &&
      row.migrationName !== "000173_review_scheduling_pause" &&
      row.migrationName !== "000174_central_owner_adoption" &&
      row.migrationName !== "000175_gitlab_inventory_apply" &&
      row.migrationName !== "000176_gitlab_account_connection" &&
      row.migrationName !== "000177_gitlab_setup_consent" &&
      row.migrationName !== "000178_gitlab_publisher_rotation" &&
      row.migrationName.slice(0, 6) <= "000178" &&
      row.migrationName !== "000152_review_run_gateway_allocations" &&
      row.migrationName !== "000152_memory_automatic_source" &&
      row.migrationName !== "000153_conversation_processing" &&
      row.migrationName !== "000151_review_history" &&
      row.migrationName !== "000150_skills_catalog_security" &&
      row.migrationName !== "000149_api_key_repository_secret_profiles" &&
      row.migrationName !== "000142_memory_knowledge_authority" &&
      row.migrationName !== "000143_memory_maintenance_fence" &&
      row.migrationName !== "000148_lifecycle_verification" &&
      row.migrationName !== "000147_review_skills_mutation_identity" &&
      row.migrationName !== "000146_drop_review_configuration_projection" &&
      row.migrationName !== "000133_allow_first_time_scm_identity_bind",
  )
  .map((row) =>
    row.migrationName === "000119_review_configuration_gateway_binding"
      ? {
          ...row,
          checksum:
            "2c0dde1720111063059d5226c6011c15389b6877a6a1f924177a24a36aa81a70",
        }
      : row,
  );
const key = {
  migrationName: keyName,
  checksum: "d69beaa182fd49ad231bb86b2af4b9d53af3c54cab3a12fa3ca910e7a4379208",
};
const withKey = (rows: typeof originalHistory) =>
  [...rows, key].sort((a, b) => a.migrationName.localeCompare(b.migrationName));

describe("provider key checkout admission preserves historical authority", () => {
  it("admits the exact key addition without enlarging managed92 or historical96", () => {
    const combined = withKey(originalHistory);
    expect(partitionRenderSchemaHandoffCheckout(combined)).toEqual(
      partitionRenderSchemaHandoffCheckout(originalHistory),
    );
    expect(partitionRenderSchemaHandoffCheckout(combined)).toHaveLength(92);
    expect(readRenderHistorical96CheckoutInventory()).toHaveLength(96);
    expect(combined).toHaveLength(originalHistory.length + 1);
  });

  it("also validates the exact predecessor checkout with the key addition", () => {
    const prefix = originalHistory.filter(
      (row) => row.migrationName <= predecessor,
    );
    expect(partitionRenderSchemaHandoffCheckout(withKey(prefix))).toEqual(
      partitionRenderSchemaHandoffCheckout(prefix),
    );
  });

  it.each([
    [
      "wrong key checksum",
      () =>
        withKey(originalHistory).map((row) =>
          row.migrationName === keyName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
    ],
    [
      "missing predecessor",
      () =>
        withKey(
          originalHistory.filter((row) => row.migrationName !== predecessor),
        ),
    ],
    ["duplicate key", () => withKey([...originalHistory, key])],
    [
      "changed original checksum",
      () =>
        withKey(
          originalHistory.map((row) =>
            row.migrationName === predecessor
              ? { ...row, checksum: "0".repeat(64) }
              : row,
          ),
        ),
    ],
    [
      "missing original middle migration",
      () =>
        withKey(
          originalHistory.filter(
            (row) =>
              row.migrationName !== "000108_sdk_growth_verifier_assignment",
          ),
        ),
    ],
    [
      "unknown future migration",
      () =>
        withKey([
          ...originalHistory,
          {
            migrationName: "000999_unreviewed_checkout",
            checksum: "0".repeat(64),
          },
        ]),
    ],
  ] as const)("rejects %s", (_label, rows) => {
    expect(() => partitionRenderSchemaHandoffCheckout(rows())).toThrow();
  });
});
