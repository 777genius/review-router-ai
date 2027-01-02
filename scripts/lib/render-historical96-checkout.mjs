import { createHash } from "node:crypto";
import {
  partitionRenderSchemaHandoffCheckout,
  readRenderManagedCheckoutInventory,
} from "./render-schema-handoff-policy.mjs";

// Historical execution consumes exactly this manifest. Checkout-only additions
// remain subject to complete source admission before this boundary is applied.
const historical96Manifest =
  "sha256:5faad7059a2f57055086dd1571e87706c261a486e8952334401f1d91cc41c97b";
const gitLabApplicationTail = Object.freeze({
  189: "000179_gitlab_protected_review_config",
  190: "000180_gitlab_publisher_custody",
  191: "000181_gitlab_review_target_branch",
  192: "000182_gitlab_submission_receipt",
  193: "000183_gitlab_webhook_create_fence",
  194: "000184_gitlab_webhook_scope",
  195: "000185_gitlab_automation_custody",
  196: "000186_gitlab_inventory_rename",
  197: "000187_gitlab_permission_suspension",
  198: "000188_gitlab_runtime_image_receipt",
  199: "000189_gitlab_publication_custody",
  200: "000190_gitlab_activation_publisher",
  201: "000191_gitlab_publisher_rotation_worker",
  202: "000192_gitlab_webhook_readiness",
  203: "000193_gitlab_managed_review_branch",
  204: "000194_gitlab_publication_managed_branch",
  205: "000195_gitlab_namespace_workspaces",
  206: "000196_auth_session_renewal",
  207: "000197_gitlab_managed_branch_update",
  208: "000198_gitlab_revoked_publication_reconcile",
  209: "000199_gitlab_instance_scope",
  210: "000200_gitlab_instance_registry",
  211: "000201_gitlab_worker_instances",
  212: "000203_gitlab_managed_branch_runner_tag",
  213: "000204_gitlab_automatic_app_registration",
  214: "000205_gitlab_review_evidence",
  215: "000206_gitlab_admitted_publication_pause",
  216: "000207_gitlab_repository_retirement",
  217: "000208_gitlab_project_transfer_fence",
  218: "000209_finding_pair_commitment",
  219: "000210_finding_pair_hold",
  220: "000211_finding_pair_hold_fence",
  221: "000212_review_run_snapshot_v6",
  222: "000213_review_run_gateway_v6_binding",
  223: "000214_review_run_snapshot_v6_nonpair",
  224: "000215_producer_finding_pair_profile",
  225: "000216_review_run_snapshot_v6_pair_capability",
  226: "000217_gitlab_workspace_avatar",
  227: "000218_gateway_v3_forward_fence",
  228: "000219_pair_route_attestation",
  229: "000220_review_run_snapshot_v7",
  230: "000221_review_run_gateway_v7_binding",
  231: "000222_gitlab_historical_review_evidence",
  232: "000223_gitlab_saved_observation_read",
  233: "000224_related_target_producer_profile",
});
const checkoutOnlyMigrations = Object.freeze([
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
]);

/** @returns {ReadonlyArray<Readonly<{migrationName: string, checksum: string}>>} */
export function readRenderHistorical96CheckoutInventory() {
  const checkout = readRenderManagedCheckoutInventory();
  if (
    checkout.some(
      (row, index) =>
        index > 0 && row.migrationName <= checkout[index - 1].migrationName,
    )
  )
    throw new Error("render_historical96_checkout_rejected:order");
  if (
    ![
      96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110,
      111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125,
      126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140,
      141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155,
      156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 168, 169, 170, 171, 172,
      173, 174, 175, 176, 177, 178, 181,
    ].includes(
      checkout.filter(
        (row) =>
          row.migrationName !== "000110_provider_api_key_workspace_management",
      ).length,
    ) &&
    !(
      checkout.length === 183 &&
      checkout.at(-1)?.migrationName === "000173_review_scheduling_pause"
    ) &&
    !(
      checkout.length === 184 &&
      checkout.at(-1)?.migrationName === "000174_central_owner_adoption"
    ) &&
    !(
      checkout.length === 185 &&
      checkout.at(-1)?.migrationName === "000175_gitlab_inventory_apply"
    ) &&
    !(
      checkout.length === 186 &&
      checkout.at(-1)?.migrationName === "000176_gitlab_account_connection"
    ) &&
    !(
      checkout.length === 187 &&
      checkout.at(-1)?.migrationName === "000177_gitlab_setup_consent"
    ) &&
    !(
      checkout.length === 188 &&
      checkout.at(-1)?.migrationName === "000178_gitlab_publisher_rotation"
    ) &&
    // Each later GitLab application migration adds exactly one checkout row.
    !(
      checkout.length > 188 &&
      checkout.at(-1)?.migrationName === gitLabApplicationTail[checkout.length]
    )
  )
    throw new Error("render_historical96_checkout_rejected:count");
  // Only admit exactly checksum-bound checkout extensions after ruling out
  // malformed/oversized historical inventories. Preserve the count error contract.
  if (checkout.length >= 161) partitionRenderSchemaHandoffCheckout(checkout);
  const historical = checkout.filter(
    (row) => !checkoutOnlyMigrations.includes(row.migrationName),
  );
  const manifest = `sha256:${createHash("sha256")
    .update(
      historical.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
    )
    .digest("hex")}`;
  if (historical.length !== 96 || manifest !== historical96Manifest)
    throw new Error("render_historical96_checkout_rejected:manifest");
  return Object.freeze(historical);
}
