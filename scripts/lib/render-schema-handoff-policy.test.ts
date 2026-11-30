import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertEmptyApplicableRenderDefaultAcl,
  assertRenderSchemaHandoffCatalog,
  assertRenderSchemaHandoffLedger,
  partitionRenderSchemaHandoffCheckout,
  readRenderManagedCheckoutInventory,
  readRenderSchemaHandoffCatalog,
  renderSchemaHandoffCheckoutExtension,
  renderReviewSkillsCheckoutExtension,
  renderMemoryKnowledgeCheckoutExtension,
  renderConversationalMemoryCheckoutExtension,
  renderSchemaHandoffMigrationContract as contract,
} from "./render-schema-handoff-policy.mjs";

import { canonicalPrismaMigrationNames as currentCanonicalPrismaMigrationNames } from "./canonical-prisma-migration-catalog.mjs";

// Existing immutable-history cases retain their exact source through 000124.
// Current checkout additions are exercised separately against real SQL.
const workspaceProviderProfilesMigrationName =
  "000145_workspace_provider_profiles";
const reviewSkillsMutationIdentityMigrationName =
  "000147_review_skills_mutation_identity";
const lifecycleVerificationMigrationName = "000148_lifecycle_verification";
const repositorySecretProfilesMigrationName =
  "000149_api_key_repository_secret_profiles";
const skillsCatalogMigrationName = "000150_skills_catalog_security";
const reviewHistoryMigrationName = "000151_review_history";
const unifiedModelDispatchMigrationName = "000154_unified_model_dispatch";
const usageMemberReportIndexName = "000155_usage_member_report_index";
const verifiedReplyMigrationName = "000156_verified_thread_reply";
const claudeApiKeyMigrationName = "000157_claude_code_api_key_secret";
const providerQuotaMigrationName =
  "000158_review_run_allocation_provider_quota";
const reviewerPlanV2MigrationName = "000159_producer_reviewer_plan_v2";
const credentialImportMigrationName =
  "000160_personal_credential_import_method";
const nativeConnectionMigrationName = "000161_native_connection_intent";
const reliabilityMigrationNames = [
  "000161_github_authorization_revision",
  "000162_inventory_ruleset_revisions",
  "000163_usage_retention_index",
  "000164_ruleset_create_uncertainty",
];
const nativeRetryMigrationName = "000165_attested_model_request_retry";
const readScalingMigrationNames = [
  "000165_installation_sync_latest_index",
  "000166_repository_health_latest_index",
];
const webhookDeliveryMigrationNames = [
  "000165_webhook_effect_fence",
  "000167_webhook_recovery_intent",
];
const webhookReceiptOrderMigrationName = "000168_webhook_receipt_order_indexes";
const applicationTailMigrationNames = [
  nativeRetryMigrationName,
  ...readScalingMigrationNames,
  ...webhookDeliveryMigrationNames,
  webhookReceiptOrderMigrationName,
].sort();
const resolutionLockMigrationName = "000169_review_resolution_repository_lock";
const installationAuthorityMigrationName =
  "000170_installation_runtime_authority";
const runtimeAuthorityMigrationNames = [
  resolutionLockMigrationName,
  installationAuthorityMigrationName,
];
const repositoryWebhookAuthorityMigrationName =
  "000171_repository_webhook_mutation_authority";
const gitlabInstanceExpansionName = "000171_gitlab_identity_instance_expand";
const centralLifecycleInboxName = "000172_central_identity_lifecycle_inbox";
const gitlabProductConsentName = "000173_gitlab_product_consent";
const readJoinedCheckout182Inventory = () =>
  readRenderManagedCheckoutInventory().filter(
    (row) =>
      row.migrationName !== gitlabProductConsentName &&
      row.migrationName !== repositoryWebhookAuthorityMigrationName,
  );
const readRepositoryWebhookCheckout183Inventory = () =>
  readRenderManagedCheckoutInventory().filter(
    (row) => row.migrationName !== gitlabProductConsentName,
  );
// Retain each previously reviewed fixture; full joined182 is exercised separately.
const readLifecycleCheckout180Inventory = () =>
  readJoinedCheckout182Inventory().filter(
    (row) => !runtimeAuthorityMigrationNames.includes(row.migrationName),
  );
const readNamespaceCheckout179Inventory = () =>
  readLifecycleCheckout180Inventory().filter(
    (row) => row.migrationName !== centralLifecycleInboxName,
  );
const readIdentityCheckout178Inventory = () =>
  readNamespaceCheckout179Inventory().filter(
    (row) => row.migrationName !== gitlabInstanceExpansionName,
  );
const identityCheckoutMigrationNames = [
  "000169_central_identity_sessions",
  "000170_github_connection_consent",
];
const readRuntimeAuthorityCheckoutInventory = () =>
  readJoinedCheckout182Inventory().filter(
    (row) =>
      !identityCheckoutMigrationNames.includes(row.migrationName) &&
      row.migrationName !== gitlabInstanceExpansionName &&
      row.migrationName !== centralLifecycleInboxName,
  );
const readRepositoryWebhookRuntimeCheckoutInventory = () =>
  readRepositoryWebhookCheckout183Inventory().filter(
    (row) =>
      !identityCheckoutMigrationNames.includes(row.migrationName) &&
      row.migrationName !== gitlabInstanceExpansionName &&
      row.migrationName !== centralLifecycleInboxName,
  );
const joinedCheckoutMigrationNames = [
  ...identityCheckoutMigrationNames,
  ...runtimeAuthorityMigrationNames,
  gitlabInstanceExpansionName,
  centralLifecycleInboxName,
].sort();
const readPreIdentityCheckoutInventory = () =>
  readIdentityCheckout178Inventory().filter(
    (row) => !identityCheckoutMigrationNames.includes(row.migrationName),
  );
const readHistoricalIdentityCheckoutInventory = () =>
  readIdentityCheckout178Inventory().filter(
    (row) =>
      row.migrationName !== nativeRetryMigrationName &&
      !readScalingMigrationNames.includes(row.migrationName),
  );
const readReliabilityCheckoutInventory = () =>
  readPreIdentityCheckoutInventory().filter(
    (row) => !applicationTailMigrationNames.includes(row.migrationName),
  );
const readPreIndexCheckoutInventory = () =>
  readReliabilityCheckoutInventory().filter(
    (row) =>
      row.migrationName !== usageMemberReportIndexName &&
      row.migrationName !== claudeApiKeyMigrationName &&
      row.migrationName !== providerQuotaMigrationName &&
      row.migrationName !== reviewerPlanV2MigrationName &&
      row.migrationName !== credentialImportMigrationName &&
      row.migrationName !== nativeConnectionMigrationName &&
      !reliabilityMigrationNames.includes(row.migrationName) &&
      row.migrationName !== verifiedReplyMigrationName,
  );
const withoutUnifiedDispatch = <T extends { migrationName: string }>(
  rows: readonly T[],
) =>
  rows.filter((row) => row.migrationName !== unifiedModelDispatchMigrationName);
const gatewayAllocationsMigrationName = "000152_review_run_gateway_allocations";
const withoutGatewayAllocations = <T extends { migrationName: string }>(
  rows: readonly T[],
) =>
  rows.filter((row) => row.migrationName !== gatewayAllocationsMigrationName);
const withoutConversationalMemory = <T extends { migrationName: string }>(
  rows: readonly T[],
) =>
  rows.filter(
    (row) =>
      !renderConversationalMemoryCheckoutExtension.some(
        (extension) => extension.migrationName === row.migrationName,
      ),
  );
const readReviewHistoryCheckoutInventory = () =>
  withoutGatewayAllocations(
    withoutConversationalMemory(
      withoutUnifiedDispatch(readPreIndexCheckoutInventory()),
    ),
  );
const withoutReviewHistory = <T extends { migrationName: string }>(
  rows: readonly T[],
) => rows.filter((row) => row.migrationName !== reviewHistoryMigrationName);
const withoutSkillsCatalog = <T extends { migrationName: string }>(
  rows: readonly T[],
) => rows.filter((row) => row.migrationName !== skillsCatalogMigrationName);
const withoutMemoryKnowledge = <T extends { migrationName: string }>(
  rows: readonly T[],
) =>
  rows.filter(
    (row) =>
      !renderMemoryKnowledgeCheckoutExtension.some(
        (extension) => extension.migrationName === row.migrationName,
      ),
  );
const readRepositorySecretProfilesCheckoutInventory = () =>
  withoutMemoryKnowledge(
    withoutSkillsCatalog(
      withoutReviewHistory(readReviewHistoryCheckoutInventory()),
    ),
  );
const readLifecycleVerificationCheckoutInventory = () =>
  readRepositorySecretProfilesCheckoutInventory().filter(
    (row) => row.migrationName !== repositorySecretProfilesMigrationName,
  );
const readReviewSkillsMutationIdentityCheckoutInventory = () =>
  readLifecycleVerificationCheckoutInventory().filter(
    (row) => row.migrationName !== lifecycleVerificationMigrationName,
  );
const readReviewConfigurationProjectionCheckoutInventory = () =>
  readReviewSkillsMutationIdentityCheckoutInventory().filter(
    (row) => row.migrationName !== reviewSkillsMutationIdentityMigrationName,
  );
const reviewConfigurationProjectionMigrationName =
  "000146_drop_review_configuration_projection";
const readWorkspaceProviderProfilesCheckoutInventory = () =>
  readReviewConfigurationProjectionCheckoutInventory().filter(
    (row) => row.migrationName !== reviewConfigurationProjectionMigrationName,
  );
const readStatisticsCheckoutInventory = () =>
  readWorkspaceProviderProfilesCheckoutInventory().filter(
    (row) => row.migrationName !== workspaceProviderProfilesMigrationName,
  );
const statisticsMigrationName = "000144_review_statistics";
const readStatisticsPriorCheckoutInventory = () =>
  readStatisticsCheckoutInventory().filter(
    (row) => row.migrationName !== statisticsMigrationName,
  );
const policyMigrationName = "000132_review_policy_schema_v3";
const identityBindMigrationName = "000133_allow_first_time_scm_identity_bind";
const accountLifecycleMigrationName = "000134_account_lifecycle";
const ocrProviderMigrationName = "000134_review_provider_kind_v2_ocr";
const checkoutLockMigrationName = "000135_review_run_checkout_repository_lock";
const withoutReviewSkills = <T extends { migrationName: string }>(
  rows: readonly T[],
) =>
  rows.filter(
    (row) =>
      !renderReviewSkillsCheckoutExtension.some(
        (skill) => row.migrationName === skill.migrationName,
      ),
  );
const usageMigrationName = "000136_provider_usage";
const prDescriptionMigrationName = "000138_pr_description";
const contextToolsMigrationName = "000139_review_context_tools";
const oauthMethodMigrationName = "000140_personal_oauth_method";
const optionalReasoningMigrationName = "000142_optional_gateway_reasoning";
const workspaceDraftReviewMigrationName =
  "000143_workspace_draft_review_setting";
const readOptionalReasoningCheckoutInventory = () =>
  withoutReviewSkills(readStatisticsPriorCheckoutInventory()).filter(
    (row) => row.migrationName !== workspaceDraftReviewMigrationName,
  );
const readMemoryProjectionCheckoutInventory = () =>
  readOptionalReasoningCheckoutInventory().filter(
    (row) => row.migrationName !== optionalReasoningMigrationName,
  );
const memoryProjectionMigrationName = "000141_memory_search_projections";
const readOauthMethodCheckoutInventory = () =>
  readMemoryProjectionCheckoutInventory().filter(
    (row) => row.migrationName !== memoryProjectionMigrationName,
  );
const readPriorFullCheckoutInventory = () =>
  readOauthMethodCheckoutInventory().filter(
    (row) => row.migrationName !== oauthMethodMigrationName,
  );
const readDescriptionCheckoutInventory = () =>
  readPriorFullCheckoutInventory().filter(
    (row) => row.migrationName !== contextToolsMigrationName,
  );
const readPreviousCheckoutInventory = () =>
  readDescriptionCheckoutInventory().filter(
    (row) =>
      row.migrationName !== prDescriptionMigrationName &&
      row.migrationName !== usageMigrationName,
  );
const readPublishedCheckoutInventory = () =>
  readPreviousCheckoutInventory().filter(
    (row) =>
      row.migrationName !== accountLifecycleMigrationName &&
      row.migrationName !== identityBindMigrationName &&
      row.migrationName !== ocrProviderMigrationName &&
      row.migrationName !== checkoutLockMigrationName,
  );
const providerKeyMigrationName = "000110_provider_api_key_workspace_management";
const reconnectMigrationName = "000125_hosted_codex_device_reconnect";
const mimoAuthMigrationName = "000126_review_configuration_mimo_auth_kind";
const accountAdmissionMigrationName = "000128_account_admission_row_lock";
const unenteredClaimMigrationName = "000131_personal_canonical_unentered_claim";
const personalCanonicalMigrationName = "000130_personal_canonical_operations";
const personalSnapshotMigrationName = "000129_personal_run_snapshot_v2";
const ownerDeletionMigrationName = "000127_owner_workspace_deletion";
const historicalMigration119Checksum =
  "2c0dde1720111063059d5226c6011c15389b6877a6a1f924177a24a36aa81a70";
const correctedMigration119Sql = readFileSync(
  new URL(
    "../../packages/platform/db/prisma/migrations/000119_review_configuration_gateway_binding/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
const historicalMigration119Sql = correctedMigration119Sql.replaceAll(
  `    OR ("providerKind" = 'codex-mimo' AND "providerAuthMode" = 'mimo_token_plan_api_key')\n`,
  "",
);
const canonicalPrismaMigrationNames =
  currentCanonicalPrismaMigrationNames.filter(
    (name) =>
      name !== claudeApiKeyMigrationName &&
      name !== providerQuotaMigrationName &&
      name !== reviewerPlanV2MigrationName &&
      name !== credentialImportMigrationName &&
      name !== nativeConnectionMigrationName &&
      !reliabilityMigrationNames.includes(name) &&
      !applicationTailMigrationNames.includes(name) &&
      !identityCheckoutMigrationNames.includes(name) &&
      name !== gitlabInstanceExpansionName &&
      name !== repositoryWebhookAuthorityMigrationName &&
      name !== centralLifecycleInboxName &&
      name !== gitlabProductConsentName &&
      !runtimeAuthorityMigrationNames.includes(name) &&
      name !== usageMemberReportIndexName &&
      name !== verifiedReplyMigrationName &&
      name !== gatewayAllocationsMigrationName &&
      !renderConversationalMemoryCheckoutExtension.some(
        (row) => row.migrationName === name,
      ) &&
      name !== reviewHistoryMigrationName &&
      name !== skillsCatalogMigrationName &&
      !renderMemoryKnowledgeCheckoutExtension.some(
        (row) => row.migrationName === name,
      ) &&
      !renderReviewSkillsCheckoutExtension.some(
        (row) => row.migrationName === name,
      ) &&
      name !== repositorySecretProfilesMigrationName &&
      name !== lifecycleVerificationMigrationName &&
      name !== reviewSkillsMutationIdentityMigrationName &&
      name !== reviewConfigurationProjectionMigrationName &&
      name !== workspaceProviderProfilesMigrationName &&
      name !== workspaceDraftReviewMigrationName &&
      name !== optionalReasoningMigrationName &&
      name !== statisticsMigrationName &&
      name !== memoryProjectionMigrationName &&
      name !== oauthMethodMigrationName &&
      name !== usageMigrationName &&
      name !== contextToolsMigrationName &&
      name !== prDescriptionMigrationName &&
      name !== accountLifecycleMigrationName &&
      name !== checkoutLockMigrationName &&
      name !== ocrProviderMigrationName &&
      name !== identityBindMigrationName &&
      name !== policyMigrationName &&
      name !== providerKeyMigrationName &&
      name !== reconnectMigrationName &&
      name !== mimoAuthMigrationName &&
      name !== accountAdmissionMigrationName &&
      name !== ownerDeletionMigrationName &&
      name !== personalSnapshotMigrationName &&
      name !== personalCanonicalMigrationName &&
      name !== unenteredClaimMigrationName,
  );

// Node 24 can require these ESM files directly. This keeps copied fixtures
// outside Vitest's source transform while preserving synchronous read calls.
const requireFixtureModule = createRequire(import.meta.url);

type CatalogRow = { migrationName: string; checksum: string };
const catalog: readonly CatalogRow[] = readRenderSchemaHandoffCatalog();
const extension: readonly CatalogRow[] = renderSchemaHandoffCheckoutExtension;
const expanded = [...catalog, ...extension];
const migration96 = {
  migrationName: "000096_hosted_pool_public_repository_eligibility",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000096_hosted_pool_public_repository_eligibility/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout96 = [...expanded, migration96];
const migration098 = {
  migrationName: "000098_certified_fork_effect_archive",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000098_certified_fork_effect_archive/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout97 = [...checkout96, migration098];

const migration099 = {
  migrationName: "000099_certified_fork_proof_facts",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000099_certified_fork_proof_facts/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout98 = [...checkout97, migration099];
const migration100 = {
  migrationName: "000100_hosted_codex_device_login",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000100_hosted_codex_device_login/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout99 = [...checkout98, migration100];

const migration101 = {
  migrationName: "000101_sdk_growth_authority",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000101_sdk_growth_authority/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout100 = [...checkout99, migration101];

const migration102 = {
  migrationName: "000102_sdk_growth_current_authority",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000102_sdk_growth_current_authority/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout101 = [...checkout100, migration102];
const migration103 = {
  migrationName: "000103_sdk_growth_authority_custody",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000103_sdk_growth_authority_custody/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout102 = [...checkout101, migration103];
const migration104 = {
  migrationName: "000104_hosted_pool_request_scoped_failover",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000104_hosted_pool_request_scoped_failover/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout103 = [...checkout102, migration104];
const migration105 = {
  migrationName: "000105_sdk_growth_publication_effect",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000105_sdk_growth_publication_effect/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout104 = [...checkout103, migration105];
const migration106 = {
  migrationName: "000106_sdk_growth_finalized_report_logical_identity",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000106_sdk_growth_finalized_report_logical_identity/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout105 = [...checkout104, migration106];
const migration107 = {
  migrationName: "000107_hosted_v4_relay_turn_contract",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000107_hosted_v4_relay_turn_contract/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout106 = [...checkout105, migration107];
const migration108 = {
  migrationName: "000108_sdk_growth_verifier_assignment",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000108_sdk_growth_verifier_assignment/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout107 = [...checkout106, migration108];
const migration109 = {
  migrationName: "000109_sdk_growth_verifier_assignment_lock",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000109_sdk_growth_verifier_assignment_lock/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout108 = [...checkout107, migration109];
const migration110 = {
  migrationName: "000110_historical_unknown_scope_barrier",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000110_historical_unknown_scope_barrier/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout109 = [...checkout108, migration110];
const migration111 = {
  migrationName: "000111_sdk_growth_source_binding",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000111_sdk_growth_source_binding/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout110 = [...checkout109, migration111];
const migration112 = {
  migrationName: "000112_sdk_growth_operator_credential",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000112_sdk_growth_operator_credential/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout111 = [...checkout110, migration112];
const migration113 = {
  migrationName: "000113_sdk_growth_approval_ledger",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000113_sdk_growth_approval_ledger/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout112 = [...checkout111, migration113];
const migration114 = {
  migrationName: "000114_sdk_growth_v3_tool_artifact",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000114_sdk_growth_v3_tool_artifact/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout113 = [...checkout112, migration114];
const migration115 = {
  migrationName: "000115_sdk_growth_v3_approved_manifest",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000115_sdk_growth_v3_approved_manifest/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout114 = [...checkout113, migration115];
const migration116 = {
  migrationName: "000116_hosted_codex_relay_admission_utc",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000116_hosted_codex_relay_admission_utc/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout115 = [...checkout114, migration116];
const migration117 = {
  migrationName: "000117_provider_accounts",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000117_provider_accounts/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout116 = [...checkout115, migration117];
const migration118 = {
  migrationName: "000118_workspace_binding_fences",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000118_workspace_binding_fences/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout117 = [...checkout116, migration118];
const migration119 = {
  migrationName: "000119_review_configuration_gateway_binding",
  checksum: createHash("sha256")
    .update(historicalMigration119Sql)
    .digest("hex"),
};
const checkout118 = [...checkout117, migration119];
const migration120 = {
  migrationName: "000120_review_run_runtime_snapshot",
  checksum: createHash("sha256")
    .update(
      readFileSync(
        new URL(
          "../../packages/platform/db/prisma/migrations/000120_review_run_runtime_snapshot/migration.sql",
          import.meta.url,
        ),
      ),
    )
    .digest("hex"),
};
const checkout119 = [...checkout118, migration120];
// Historical fixture boundaries do not move when the checkout gains a tail.
const canonicalPrefix = (count: number) =>
  canonicalPrismaMigrationNames.slice(0, count);

describe("explicit checkout partition with an unchanged managed92 validator", () => {
  it("admits exact joined184 and webhook183 without weakening either183 predecessor", () => {
    const current = readRenderManagedCheckoutInventory();
    const webhook = readRepositoryWebhookCheckout183Inventory();
    expect(current).toHaveLength(184);
    expect(webhook).toHaveLength(183);
    expect(current.slice(-8).map((row) => row.migrationName)).toEqual(
      [
        ...joinedCheckoutMigrationNames,
        repositoryWebhookAuthorityMigrationName,
        gitlabProductConsentName,
      ].sort(),
    );
    expect(webhook.at(-2)).toEqual({
      migrationName: repositoryWebhookAuthorityMigrationName,
      checksum:
        "9d6efe05155843520a4cad347e0827f65f76b9adcbb07965e6803fef7bb47ae2",
    });
    for (const rows of [current, webhook]) {
      expect(partitionRenderSchemaHandoffCheckout(rows)).toEqual(catalog);
      for (const migrationName of [
        ...joinedCheckoutMigrationNames,
        repositoryWebhookAuthorityMigrationName,
      ]) {
        for (const changed of [
          rows.map((row) =>
            row.migrationName === migrationName
              ? { ...row, checksum: "0".repeat(64) }
              : row,
          ),
          rows.map((row) =>
            row.migrationName === migrationName
              ? { ...row, migrationName: row.migrationName + "_unknown" }
              : row,
          ),
        ])
          expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
            "checkout_extension",
          );
      }
      for (const migrationName of joinedCheckoutMigrationNames)
        expect(() =>
          partitionRenderSchemaHandoffCheckout(
            rows.filter((row) => row.migrationName !== migrationName),
          ),
        ).toThrow("checkout_extension");
      const last = rows.at(-1);
      if (!last) throw new Error("joined checkout is empty");
      for (const changed of [[...rows].reverse(), [...rows, last]])
        expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
          "checkout_catalog",
        );
      expect(() =>
        partitionRenderSchemaHandoffCheckout([
          ...rows,
          { migrationName: "000174_unknown", checksum: "0".repeat(64) },
        ]),
      ).toThrow("checkout_extension");
      expect(
        partitionRenderSchemaHandoffCheckout(
          rows.filter(
            (row) =>
              row.migrationName !== repositoryWebhookAuthorityMigrationName,
          ),
        ),
      ).toEqual(catalog);
    }
  });

  it("admits exact GitLab183 only over complete joined182 while preserving managed92", () => {
    const current = readRenderManagedCheckoutInventory().filter(
      (row) => row.migrationName !== repositoryWebhookAuthorityMigrationName,
    );
    expect(current).toHaveLength(183);
    expect(current.at(-1)).toEqual({
      migrationName: gitlabProductConsentName,
      checksum:
        "2601fc81e067cb0804f5e74011c3ac2e22af64da65880ecac144eca5dda35e4a",
    });
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(current.slice(0, -1))).toEqual(
      catalog,
    );
    const last = current.at(-1);
    if (!last) throw new Error("product consent checkout is empty");
    for (const changed of [
      [...current.slice(0, -1), { ...last, checksum: "0".repeat(64) }],
      [
        ...current.slice(0, -1),
        { ...last, migrationName: gitlabProductConsentName + "_unknown" },
      ],
      [...current, last],
      current.slice(1),
      [last, ...current.slice(0, -1)],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
    expect(
      catalog.some((row) => row.migrationName === gitlabProductConsentName),
    ).toBe(false);
  });

  it("admits only the exact joined182 checkout before projecting either reviewed history", () => {
    const current = readJoinedCheckout182Inventory();
    expect(current).toHaveLength(182);
    expect(current.slice(-6)).toEqual([
      {
        migrationName: "000169_central_identity_sessions",
        checksum:
          "e91efe3edd03346fe3ddbc928a69550308a217990f549ea4f0a1688fe5ed726d",
      },
      {
        migrationName: resolutionLockMigrationName,
        checksum:
          "e485a42c7060276b6b8c303cc274370cef6a76c5fe68e5829f8286eae221c585",
      },
      {
        migrationName: "000170_github_connection_consent",
        checksum:
          "d9dbf5ad0335fb258d303fcd233081006108a3ae4a0188d81ce4a05307dec001",
      },
      {
        migrationName: installationAuthorityMigrationName,
        checksum:
          "e3c97510a47608888643f068733e1b0aff4fb55a9a358e7bf0c913370eae8620",
      },
      {
        migrationName: gitlabInstanceExpansionName,
        checksum:
          "b18623904838eb49e6ddc3772f62d5c2acf966179b0419eae0a126e2a9220e32",
      },
      {
        migrationName: centralLifecycleInboxName,
        checksum:
          "3dec8270d46d6bbb2cda45d1499031393fc12409ffee630209109eb56ccb9113",
      },
    ]);
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
    expect(readLifecycleCheckout180Inventory()).toHaveLength(180);
    expect(readRuntimeAuthorityCheckoutInventory()).toHaveLength(178);
    expect(
      partitionRenderSchemaHandoffCheckout(readLifecycleCheckout180Inventory()),
    ).toEqual(catalog);
    expect(
      partitionRenderSchemaHandoffCheckout(
        readRuntimeAuthorityCheckoutInventory(),
      ),
    ).toEqual(catalog);
  });

  it.each([...joinedCheckoutMigrationNames, ...applicationTailMigrationNames])(
    "rejects joined182 with an altered, missing or renamed required migration %s",
    (migrationName) => {
      const current = readJoinedCheckout182Inventory();
      for (const changed of [
        current.map((row) =>
          row.migrationName === migrationName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
        current.filter((row) => row.migrationName !== migrationName),
        current.map((row) =>
          row.migrationName === migrationName
            ? { ...row, migrationName: row.migrationName + "_unknown" }
            : row,
        ),
      ])
        expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
          "checkout_extension",
        );
    },
  );

  it("rejects unknown, reordered, duplicated and partial mixed joined182 tails", () => {
    const current = readJoinedCheckout182Inventory();
    const first = current.at(-6);
    const second = current.at(-5);
    const last = current.at(-1);
    if (!first || !second || !last) throw new Error("joined checkout is empty");
    expect(() =>
      partitionRenderSchemaHandoffCheckout([
        ...current.slice(0, -6),
        second,
        first,
        ...current.slice(-4),
      ]),
    ).toThrow("checkout_catalog");
    expect(() =>
      partitionRenderSchemaHandoffCheckout([...current, last]),
    ).toThrow("checkout_catalog");
    expect(() =>
      partitionRenderSchemaHandoffCheckout([
        ...current,
        { migrationName: "000173_unknown", checksum: "0".repeat(64) },
      ]),
    ).toThrow("checkout_extension");
    for (const omitted of [
      [gitlabInstanceExpansionName, centralLifecycleInboxName],
      identityCheckoutMigrationNames,
      [nativeRetryMigrationName, ...readScalingMigrationNames],
    ])
      expect(() =>
        partitionRenderSchemaHandoffCheckout(
          current.filter((row) => !omitted.includes(row.migrationName)),
        ),
      ).toThrow("checkout_extension");
  });

  it("admits exact checkout176 and merged checkout179 with every qualified runtime predecessor", () => {
    const merged = readRepositoryWebhookRuntimeCheckoutInventory();
    const previous = merged.filter(
      (row) =>
        row.migrationName !== nativeRetryMigrationName &&
        !readScalingMigrationNames.includes(row.migrationName),
    );
    expect(merged).toHaveLength(179);
    expect(previous).toHaveLength(176);
    for (const current of [previous, merged]) {
      expect(current.slice(-3)).toEqual([
        {
          migrationName: resolutionLockMigrationName,
          checksum:
            "e485a42c7060276b6b8c303cc274370cef6a76c5fe68e5829f8286eae221c585",
        },
        {
          migrationName: installationAuthorityMigrationName,
          checksum:
            "e3c97510a47608888643f068733e1b0aff4fb55a9a358e7bf0c913370eae8620",
        },
        {
          migrationName: repositoryWebhookAuthorityMigrationName,
          checksum:
            "9d6efe05155843520a4cad347e0827f65f76b9adcbb07965e6803fef7bb47ae2",
        },
      ]);
      for (const removed of [0, 1, 2, 3]) {
        expect(
          partitionRenderSchemaHandoffCheckout(
            current.slice(0, current.length - removed),
          ),
        ).toEqual(catalog);
      }
      for (const migrationName of [
        ...runtimeAuthorityMigrationNames,
        repositoryWebhookAuthorityMigrationName,
      ]) {
        expect(() =>
          partitionRenderSchemaHandoffCheckout(
            current.map((row) =>
              row.migrationName === migrationName
                ? { ...row, checksum: "0".repeat(64) }
                : row,
            ),
          ),
        ).toThrow("checkout_extension");
      }
      for (const migrationName of [
        resolutionLockMigrationName,
        installationAuthorityMigrationName,
        webhookReceiptOrderMigrationName,
      ]) {
        expect(() =>
          partitionRenderSchemaHandoffCheckout(
            current.filter((row) => row.migrationName !== migrationName),
          ),
        ).toThrow("checkout_extension");
      }
    }
  });

  it("admits the exact runtime authority tail in checkout175 and merged checkout178", () => {
    const merged = readRuntimeAuthorityCheckoutInventory();
    const previous = merged.filter(
      (row) =>
        row.migrationName !== nativeRetryMigrationName &&
        !readScalingMigrationNames.includes(row.migrationName),
    );
    expect(merged).toHaveLength(178);
    expect(previous).toHaveLength(175);
    for (const current of [previous, merged]) {
      expect(current.slice(-2)).toEqual([
        {
          migrationName: resolutionLockMigrationName,
          checksum:
            "e485a42c7060276b6b8c303cc274370cef6a76c5fe68e5829f8286eae221c585",
        },
        {
          migrationName: installationAuthorityMigrationName,
          checksum:
            "e3c97510a47608888643f068733e1b0aff4fb55a9a358e7bf0c913370eae8620",
        },
      ]);
      expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
      expect(
        partitionRenderSchemaHandoffCheckout(current.slice(0, -1)),
      ).toEqual(catalog);
      for (const migrationName of runtimeAuthorityMigrationNames) {
        expect(() =>
          partitionRenderSchemaHandoffCheckout(
            current.map((row) =>
              row.migrationName === migrationName
                ? { ...row, checksum: "0".repeat(64) }
                : row,
            ),
          ),
        ).toThrow("checkout_extension");
      }
      for (const migrationName of [
        resolutionLockMigrationName,
        webhookReceiptOrderMigrationName,
      ]) {
        expect(() =>
          partitionRenderSchemaHandoffCheckout(
            current.filter((row) => row.migrationName !== migrationName),
          ),
        ).toThrow("checkout_extension");
      }
    }
  });

  it("rejects incomplete merged application groups beneath the runtime helpers", () => {
    for (const merged of [
      readRuntimeAuthorityCheckoutInventory(),
      readRepositoryWebhookRuntimeCheckoutInventory(),
    ]) {
      for (const omitted of [
        [nativeRetryMigrationName],
        ...readScalingMigrationNames.map((name) => [name]),
        readScalingMigrationNames,
        [resolutionLockMigrationName, ...readScalingMigrationNames],
        [installationAuthorityMigrationName, ...readScalingMigrationNames],
        [webhookReceiptOrderMigrationName, ...readScalingMigrationNames],
      ]) {
        expect(() =>
          partitionRenderSchemaHandoffCheckout(
            merged.filter((row) => !omitted.includes(row.migrationName)),
          ),
        ).toThrow("checkout_extension");
      }
    }
  });

  it("admits only exact ordinary lifecycle checkout180 over namespace179", () => {
    const current = readLifecycleCheckout180Inventory();
    const predecessor = readNamespaceCheckout179Inventory();
    expect(current).toHaveLength(180);
    expect(predecessor).toHaveLength(179);
    expect(current.slice(0, -1)).toEqual(predecessor);
    expect(current.at(-1)).toEqual({
      migrationName: centralLifecycleInboxName,
      checksum:
        "3dec8270d46d6bbb2cda45d1499031393fc12409ffee630209109eb56ccb9113",
    });
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(predecessor)).toEqual(catalog);
    const tail = current.at(-1);
    const namespace = current.at(-2);
    if (!tail || !namespace) throw new Error("lifecycle checkout is empty");
    for (const changed of [
      current.map((row) =>
        row.migrationName === centralLifecycleInboxName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      current.map((row) =>
        row.migrationName === centralLifecycleInboxName
          ? { ...row, migrationName: "000172_unknown" }
          : row,
      ),
      ...[
        gitlabInstanceExpansionName,
        ...identityCheckoutMigrationNames,
        ...applicationTailMigrationNames,
      ].map((name) => current.filter((row) => row.migrationName !== name)),
      [
        ...current,
        { migrationName: "000173_unknown", checksum: "0".repeat(64) },
      ],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "checkout_extension",
      );
    for (const changed of [
      [...current.slice(0, -2), tail, namespace],
      [...current, tail],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "checkout_catalog",
      );
  });

  it("refuses the lifecycle tail on every incomplete Identity predecessor", () => {
    const tail = readLifecycleCheckout180Inventory().at(-1);
    if (!tail) throw new Error("lifecycle checkout is empty");
    for (const predecessor of [
      readIdentityCheckout178Inventory(),
      readPreIdentityCheckoutInventory(),
      readHistoricalIdentityCheckoutInventory(),
    ])
      expect(() =>
        partitionRenderSchemaHandoffCheckout([...predecessor, tail]),
      ).toThrow("checkout_extension");
  });

  it("admits only exact namespace checkout179 over the complete Identity178 predecessor", () => {
    const current = readNamespaceCheckout179Inventory();
    expect(current).toHaveLength(179);
    expect(current.at(-1)).toEqual({
      migrationName: gitlabInstanceExpansionName,
      checksum:
        "b18623904838eb49e6ddc3772f62d5c2acf966179b0419eae0a126e2a9220e32",
    });
    const predecessor = readIdentityCheckout178Inventory();
    expect(current.slice(0, -1)).toEqual(predecessor);
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(predecessor)).toEqual(catalog);
    for (const changed of [
      current.map((row) =>
        row.migrationName === gitlabInstanceExpansionName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      current.map((row) =>
        row.migrationName === gitlabInstanceExpansionName
          ? { ...row, migrationName: "000171_unknown" }
          : row,
      ),
      ...[
        ...identityCheckoutMigrationNames,
        ...applicationTailMigrationNames,
      ].map((name) => current.filter((row) => row.migrationName !== name)),
      [
        ...current,
        { migrationName: "000172_unknown", checksum: "0".repeat(64) },
      ],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "checkout_extension",
      );
  });

  it("rejects namespace expansion on the historical Identity175 checkout", () => {
    const namespace = readNamespaceCheckout179Inventory().at(-1);
    if (!namespace) throw new Error("namespace checkout is empty");
    const historical = readHistoricalIdentityCheckoutInventory();
    expect(historical).toHaveLength(175);
    expect(() =>
      partitionRenderSchemaHandoffCheckout([...historical, namespace]),
    ).toThrow("checkout_extension");
  });

  it.each([false, true])(
    "admits only the exact identity checkout with main additions %s",
    (withMain) => {
      const current = withMain
        ? readIdentityCheckout178Inventory()
        : readHistoricalIdentityCheckoutInventory();
      expect(current).toHaveLength(withMain ? 178 : 175);
      expect(current.slice(-2)).toEqual([
        {
          migrationName: "000169_central_identity_sessions",
          checksum:
            "e91efe3edd03346fe3ddbc928a69550308a217990f549ea4f0a1688fe5ed726d",
        },
        {
          migrationName: "000170_github_connection_consent",
          checksum:
            "d9dbf5ad0335fb258d303fcd233081006108a3ae4a0188d81ce4a05307dec001",
        },
      ]);
      expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
      const predecessor = current.slice(0, -2);
      expect(predecessor).toHaveLength(withMain ? 176 : 173);
      expect(partitionRenderSchemaHandoffCheckout(predecessor)).toEqual(
        catalog,
      );
      for (const changed of [
        ...identityCheckoutMigrationNames.map((migrationName) =>
          current.map((row) =>
            row.migrationName === migrationName
              ? { ...row, checksum: "0".repeat(64) }
              : row,
          ),
        ),
        ...identityCheckoutMigrationNames.map((migrationName) =>
          current.filter((row) => row.migrationName !== migrationName),
        ),
        ...identityCheckoutMigrationNames.map((migrationName) =>
          current.map((row) =>
            row.migrationName === migrationName
              ? {
                  ...row,
                  migrationName: `${migrationName.slice(0, 6)}_unknown`,
                }
              : row,
          ),
        ),
        current.map((row) =>
          row.migrationName === webhookReceiptOrderMigrationName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
        [
          ...current,
          { migrationName: "000171_unknown", checksum: "0".repeat(64) },
        ],
      ])
        expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
          "checkout_extension",
        );
      expect(() =>
        partitionRenderSchemaHandoffCheckout([
          ...predecessor,
          ...current.slice(-2).reverse(),
        ]),
      ).toThrow("checkout_catalog");
    },
  );

  it("rejects a different known checkout173 beneath the historical identity pair", () => {
    const alternative = readPreIdentityCheckoutInventory().filter(
      (row) =>
        !webhookDeliveryMigrationNames.includes(row.migrationName) &&
        row.migrationName !== webhookReceiptOrderMigrationName,
    );
    expect(alternative).toHaveLength(173);
    expect(partitionRenderSchemaHandoffCheckout(alternative)).toEqual(catalog);
    const substituted = [
      ...alternative,
      ...readIdentityCheckout178Inventory().slice(-2),
    ];
    expect(substituted).toHaveLength(175);
    expect(() => partitionRenderSchemaHandoffCheckout(substituted)).toThrow(
      "checkout_extension",
    );
  });

  it("admits only the exact receipt-order checkout173 and retains checkout172", () => {
    const current = readHistoricalIdentityCheckoutInventory().slice(0, -2);
    expect(current).toHaveLength(173);
    expect(current.at(-1)).toEqual({
      migrationName: webhookReceiptOrderMigrationName,
      checksum:
        "4fe16668e4bc946a9f26f59835f3e7c6072b8ce4cc4ffcd39d667c5faa68c68b",
    });
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
    const predecessor = current.slice(0, -1);
    expect(predecessor).toHaveLength(172);
    expect(partitionRenderSchemaHandoffCheckout(predecessor)).toEqual(catalog);
    for (const changed of [
      current.map((row) =>
        row.migrationName === webhookReceiptOrderMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      ...webhookDeliveryMigrationNames.map((migrationName) =>
        current.filter((row) => row.migrationName !== migrationName),
      ),
      [
        ...current,
        { migrationName: "000169_unknown", checksum: "0".repeat(64) },
      ],
      [
        ...predecessor,
        { migrationName: "000168_unknown", checksum: "0".repeat(64) },
      ],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "checkout_extension",
      );
  });

  it("admits only the exact webhook-delivery checkout172", () => {
    const current = readHistoricalIdentityCheckoutInventory().slice(0, -3);
    expect(current).toHaveLength(172);
    expect(current.slice(-2)).toEqual([
      {
        migrationName: "000165_webhook_effect_fence",
        checksum:
          "d3f747f018080ca863c0f84f695d6fcd96bd6ef4cd4a5ef5cb2fdc84bc9674f5",
      },
      {
        migrationName: "000167_webhook_recovery_intent",
        checksum:
          "e207c11ca7dd836031b8849daf531eb8e56d0f62cc1f34c5c049c60f366d7124",
      },
    ]);
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
    for (const migrationName of [
      ...webhookDeliveryMigrationNames,
      credentialImportMigrationName,
    ]) {
      expect(() =>
        partitionRenderSchemaHandoffCheckout(
          current.map((row) =>
            row.migrationName === migrationName
              ? { ...row, checksum: "0".repeat(64) }
              : row,
          ),
        ),
      ).toThrow("checkout_extension");
    }
    for (const migrationName of [
      ...webhookDeliveryMigrationNames,
      nativeConnectionMigrationName,
    ]) {
      expect(() =>
        partitionRenderSchemaHandoffCheckout(
          current.filter((row) => row.migrationName !== migrationName),
        ),
      ).toThrow("checkout_extension");
    }
    expect(() =>
      partitionRenderSchemaHandoffCheckout([
        ...current,
        { migrationName: "000168_unknown", checksum: "0".repeat(64) },
      ]),
    ).toThrow("checkout_extension");
  });

  it("admits complete application groups with independent native retry through checkout176", () => {
    const complete = readPreIdentityCheckoutInventory();
    expect(complete).toHaveLength(176);
    expect(complete.slice(-6)).toEqual([
      {
        migrationName: nativeRetryMigrationName,
        checksum:
          "9cff45bd76d02ae28d0936a9160c5ae4c6c0d155cbcf51d900e3e7569fe2f58a",
      },
      {
        migrationName: "000165_installation_sync_latest_index",
        checksum:
          "ca7d7762d40f5a9b019ddc09c69811d1d3bb8ffaaa3386db9fe375dd0c47c509",
      },
      {
        migrationName: "000165_webhook_effect_fence",
        checksum:
          "d3f747f018080ca863c0f84f695d6fcd96bd6ef4cd4a5ef5cb2fdc84bc9674f5",
      },
      {
        migrationName: "000166_repository_health_latest_index",
        checksum:
          "30846a3fc568e650c1ab1f295691ebe084f875090b5cd0f444dc46997d575f41",
      },
      {
        migrationName: "000167_webhook_recovery_intent",
        checksum:
          "e207c11ca7dd836031b8849daf531eb8e56d0f62cc1f34c5c049c60f366d7124",
      },
      {
        migrationName: "000168_webhook_receipt_order_indexes",
        checksum:
          "4fe16668e4bc946a9f26f59835f3e7c6072b8ce4cc4ffcd39d667c5faa68c68b",
      },
    ]);
    const groups = [
      [],
      readScalingMigrationNames,
      webhookDeliveryMigrationNames,
      [...webhookDeliveryMigrationNames, webhookReceiptOrderMigrationName],
      [...readScalingMigrationNames, ...webhookDeliveryMigrationNames].sort(),
      applicationTailMigrationNames.filter(
        (name) => name !== nativeRetryMigrationName,
      ),
    ];
    for (const names of groups
      .flatMap((names) => [names, [nativeRetryMigrationName, ...names].sort()])
      .filter((names) => names.length > 0)) {
      const current = complete.filter(
        (row) =>
          !applicationTailMigrationNames.includes(row.migrationName) ||
          names.includes(row.migrationName),
      );
      expect(current).toHaveLength(170 + names.length);
      expect(
        current.slice(-names.length).map((row) => row.migrationName),
      ).toEqual(names);
      expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
      for (const migrationName of [...names, credentialImportMigrationName]) {
        expect(() =>
          partitionRenderSchemaHandoffCheckout(
            current.map((row) =>
              row.migrationName === migrationName
                ? { ...row, checksum: "0".repeat(64) }
                : row,
            ),
          ),
        ).toThrow("checkout_extension");
      }
      for (const migrationName of [
        ...names.filter(
          (name) =>
            name !== webhookReceiptOrderMigrationName &&
            name !== nativeRetryMigrationName,
        ),
        nativeConnectionMigrationName,
      ]) {
        expect(() =>
          partitionRenderSchemaHandoffCheckout(
            current.filter((row) => row.migrationName !== migrationName),
          ),
        ).toThrow("checkout_extension");
      }
      expect(() =>
        partitionRenderSchemaHandoffCheckout([
          ...current,
          { migrationName: "000169_unknown", checksum: "0".repeat(64) },
        ]),
      ).toThrow("checkout_extension");
      expect(() =>
        partitionRenderSchemaHandoffCheckout([
          ...current.slice(0, -2),
          current.at(-1)!,
          current.at(-2)!,
        ]),
      ).toThrow("checkout_catalog");
      for (const optionalName of [
        nativeRetryMigrationName,
        webhookReceiptOrderMigrationName,
      ])
        if (names.includes(optionalName))
          expect(
            partitionRenderSchemaHandoffCheckout(
              current.filter((row) => row.migrationName !== optionalName),
            ),
          ).toEqual(catalog);
    }
  });

  it.each(Array.from({ length: 64 }, (_, mask) => mask))(
    "admits only complete groups and dependent receipt indexes (mask %i)",
    (mask) => {
      const selected = applicationTailMigrationNames.filter(
        (_, index) => (mask & (1 << index)) !== 0,
      );
      const current = readPreIdentityCheckoutInventory().filter(
        (row) =>
          !applicationTailMigrationNames.includes(row.migrationName) ||
          selected.includes(row.migrationName),
      );
      // Bit0 is independent native retry; 1/3 are indexes; 2/4 are webhooks.
      // Receipt bit5 requires both webhook migrations.
      if ([0, 1, 10, 11, 20, 21, 30, 31, 52, 53, 62, 63].includes(mask))
        expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
      else
        expect(() => partitionRenderSchemaHandoffCheckout(current)).toThrow(
          "checkout_extension",
        );
    },
  );

  it.each([false, true])(
    "admits only the exact reliability checkout with native intent %s",
    (withNative) => {
      const merged = readReliabilityCheckoutInventory();
      expect(merged).toHaveLength(170);
      const current = withNative
        ? merged
        : merged.filter(
            (row) => row.migrationName !== nativeConnectionMigrationName,
          );
      expect(current).toHaveLength(withNative ? 170 : 169);
      expect(current.slice(165).map((row) => row.migrationName)).toEqual(
        withNative
          ? [
              "000161_github_authorization_revision",
              nativeConnectionMigrationName,
              "000162_inventory_ruleset_revisions",
              "000163_usage_retention_index",
              "000164_ruleset_create_uncertainty",
            ]
          : reliabilityMigrationNames,
      );
      expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
      for (const migrationName of [
        ...reliabilityMigrationNames,
        ...(withNative ? [nativeConnectionMigrationName] : []),
      ]) {
        expect(() =>
          partitionRenderSchemaHandoffCheckout(
            current.map((row) =>
              row.migrationName === migrationName
                ? { ...row, checksum: "0".repeat(64) }
                : row,
            ),
          ),
        ).toThrow("checkout_extension");
      }
      for (const migrationName of reliabilityMigrationNames) {
        expect(() =>
          partitionRenderSchemaHandoffCheckout(
            current.filter((row) => row.migrationName !== migrationName),
          ),
        ).toThrow("checkout_extension");
      }
      expect(() =>
        partitionRenderSchemaHandoffCheckout([
          ...current,
          { migrationName: "000165_unknown", checksum: "0".repeat(64) },
        ]),
      ).toThrow("checkout_extension");
      expect(() =>
        partitionRenderSchemaHandoffCheckout(
          current.map((row) =>
            row.migrationName === credentialImportMigrationName
              ? { ...row, checksum: "0".repeat(64) }
              : row,
          ),
        ),
      ).toThrow("checkout_extension");
      expect(
        partitionRenderSchemaHandoffCheckout(current.slice(0, 165)),
      ).toEqual(catalog);
    },
  );

  it("admits only the exact concurrent-index checkout160 outside managed92 and historical96", () => {
    const withNativeConnections = readReliabilityCheckoutInventory().filter(
      (row) => !reliabilityMigrationNames.includes(row.migrationName),
    );
    expect(withNativeConnections).toHaveLength(166);
    expect(withNativeConnections.at(-1)).toEqual({
      migrationName: nativeConnectionMigrationName,
      checksum:
        "bade571a5cbde14407ff5dc76cdc33c67f7d1224afa9839dfd822f347165b90d",
    });
    expect(partitionRenderSchemaHandoffCheckout(withNativeConnections)).toEqual(
      catalog,
    );
    expect(() =>
      partitionRenderSchemaHandoffCheckout([
        ...withNativeConnections.slice(0, -1),
        { ...withNativeConnections.at(-1)!, checksum: "0".repeat(64) },
      ]),
    ).toThrow("checkout_extension");
    expect(() =>
      partitionRenderSchemaHandoffCheckout([
        ...withNativeConnections.slice(0, -2),
        withNativeConnections.at(-1)!,
      ]),
    ).toThrow("checkout_extension");
    const withCredentialImports = withNativeConnections.slice(0, -1);
    expect(withCredentialImports).toHaveLength(165);
    expect(withCredentialImports.at(-1)).toEqual({
      migrationName: credentialImportMigrationName,
      checksum:
        "81317004692eb7e6b2691e1c06b151b8a920bfb02e0caeb1a9e724356f1b5cbe",
    });
    expect(partitionRenderSchemaHandoffCheckout(withCredentialImports)).toEqual(
      catalog,
    );
    expect(() =>
      partitionRenderSchemaHandoffCheckout([
        ...withCredentialImports.slice(0, -1),
        { ...withCredentialImports.at(-1)!, checksum: "0".repeat(64) },
      ]),
    ).toThrow("checkout_extension");
    expect(() =>
      partitionRenderSchemaHandoffCheckout([
        ...withCredentialImports.slice(0, -2),
        withCredentialImports.at(-1)!,
      ]),
    ).toThrow("checkout_extension");
    const withReviewerPlanV2 = withCredentialImports.slice(0, -1);
    expect(withReviewerPlanV2).toHaveLength(164);
    expect(withReviewerPlanV2.at(-1)).toEqual({
      migrationName: reviewerPlanV2MigrationName,
      checksum:
        "190dbed29df726398a750d0555fb20113607730ac4b5e753cdd26d7aa180ad58",
    });
    expect(partitionRenderSchemaHandoffCheckout(withReviewerPlanV2)).toEqual(
      catalog,
    );
    expect(() =>
      partitionRenderSchemaHandoffCheckout([
        ...withReviewerPlanV2.slice(0, -1),
        { ...withReviewerPlanV2.at(-1)!, checksum: "0".repeat(64) },
      ]),
    ).toThrow("checkout_extension");
    const withProviderQuota = withReviewerPlanV2.slice(0, -1);
    expect(withProviderQuota).toHaveLength(163);
    expect(withProviderQuota.at(-1)).toEqual({
      migrationName: providerQuotaMigrationName,
      checksum:
        "e7ca2b8ac7be046093607f22323f97f874f4c3648e609f10c6e5ebfa4d855730",
    });
    expect(partitionRenderSchemaHandoffCheckout(withProviderQuota)).toEqual(
      catalog,
    );
    expect(() =>
      partitionRenderSchemaHandoffCheckout([
        ...withProviderQuota.slice(0, -1),
        { ...withProviderQuota.at(-1)!, checksum: "0".repeat(64) },
      ]),
    ).toThrow("checkout_extension");
    const withClaude = withProviderQuota.slice(0, -1);
    expect(withClaude).toHaveLength(162);
    expect(withClaude.at(-1)).toEqual({
      migrationName: claudeApiKeyMigrationName,
      checksum:
        "f329d536172a46caef5ebe37fd76dc398394141052bd9271819a4bee881bc89e",
    });
    expect(partitionRenderSchemaHandoffCheckout(withClaude)).toEqual(catalog);
    // Adding a checkout tail does not authorize arbitrary SQL or an extra
    // directory: every newly admitted row stays checksum-bound, fail closed.
    expect(() =>
      partitionRenderSchemaHandoffCheckout([
        ...withClaude.slice(0, -1),
        { ...withClaude.at(-1)!, checksum: "0".repeat(64) },
      ]),
    ).toThrow("checkout_extension");
    expect(() =>
      partitionRenderSchemaHandoffCheckout([
        ...withClaude,
        { migrationName: "000158_unknown", checksum: "0".repeat(64) },
      ]),
    ).toThrow();
    const full = withClaude.filter(
      (row) => row.migrationName !== claudeApiKeyMigrationName,
    );
    expect(full).toHaveLength(161);
    expect(full.at(-1)).toEqual({
      migrationName: verifiedReplyMigrationName,
      checksum:
        "690327803b321cad8914c1ac489751ad140e7b39126115bf826138959b3f3888",
    });
    const fullWithoutReply = full.filter(
      (row) => row.migrationName !== verifiedReplyMigrationName,
    );
    expect(fullWithoutReply).toHaveLength(160);
    expect(fullWithoutReply.at(-1)).toEqual({
      migrationName: usageMemberReportIndexName,
      checksum:
        "3f443fcdc18924dd5f1bf3c6eacbbc68969ce26811975206261b3aca014dcfd7",
    });
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(
      catalog.some((row) => row.migrationName === usageMemberReportIndexName),
    ).toBe(false);
    expect(readPreIndexCheckoutInventory()).toHaveLength(159);
    expect(
      partitionRenderSchemaHandoffCheckout(readPreIndexCheckoutInventory()),
    ).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === usageMemberReportIndexName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === usageMemberReportIndexName
          ? { ...row, migrationName: "000155_relabelled_index" }
          : row,
      ),
      full.filter((row) => row.migrationName !== usageMemberReportIndexName),
      full.filter(
        (row) => row.migrationName !== unifiedModelDispatchMigrationName,
      ),
      [...full, { migrationName: "000156_unknown", checksum: "0".repeat(64) }],
      [...full, full.at(-1)!],
      [...full].reverse(),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it("admits merged checkout159 and the published unified157/156/152 endpoints without expanding managed92", () => {
    const full = readPreIndexCheckoutInventory();
    expect(full).toHaveLength(159);
    expect(full.at(-1)).toEqual({
      migrationName: unifiedModelDispatchMigrationName,
      checksum:
        "0ecebe5d1437544b0be81e946731a8bde39d1d3eb51a3516b465014323c70884",
    });
    const digest = (rows: typeof full) =>
      `sha256:${createHash("sha256")
        .update(
          rows.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
        )
        .digest("hex")}`;
    const main = withoutConversationalMemory(full);
    const priorUnified = withoutGatewayAllocations(main);
    const historical152 = [
      ...readRepositorySecretProfilesCheckoutInventory(),
      full.at(-1)!,
    ];
    for (const [rows, count, expected] of [
      [
        full,
        159,
        "sha256:35d11ac132da5057b2ed6ff8a0eb82fcf0bd0c289975e7772deea55b1f14ad98",
      ],
      [
        main,
        157,
        "sha256:b632de30125258ef10541fa8c71301a6b5d1c9504bcca155c171374808ed01ba",
      ],
      [
        priorUnified,
        156,
        "sha256:67de1583cf2ae194e7b6dd5cef021d08b60eb64988d516cb2adcbc2d01bbbda3",
      ],
      [
        historical152,
        152,
        "sha256:f8bc4e6289b679d7f4142426e67e77ab347be8f8bed5937072ebc1ca54218fcc",
      ],
    ] as const) {
      expect(rows).toHaveLength(count);
      expect(digest(rows)).toBe(expected);
      expect(partitionRenderSchemaHandoffCheckout(rows)).toEqual(catalog);
    }
    for (const changed of [
      full.map((row) =>
        row.migrationName === unifiedModelDispatchMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === unifiedModelDispatchMigrationName
          ? { ...row, migrationName: "000154_relabelled" }
          : row,
      ),
      withoutGatewayAllocations(full),
      full.filter((row) => row.migrationName !== reviewHistoryMigrationName),
      full.filter((row) => row.migrationName !== skillsCatalogMigrationName),
      [...full, { migrationName: "000155_unknown", checksum: "0".repeat(64) }],
      [...full, full.at(-1)!],
      [...full].reverse(),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it("admits the exact combined158 catalog while preserving independent157/156/155 and managed92", () => {
    const full = withoutUnifiedDispatch(readPreIndexCheckoutInventory());
    expect(full).toHaveLength(158);
    const memoryOnly = withoutGatewayAllocations(full);
    expect(memoryOnly).toHaveLength(157);
    expect(memoryOnly.slice(-2)).toEqual(
      renderConversationalMemoryCheckoutExtension,
    );
    expect(partitionRenderSchemaHandoffCheckout(memoryOnly)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    const gatewayOnly = withoutConversationalMemory(full);
    expect(gatewayOnly).toHaveLength(156);
    expect(partitionRenderSchemaHandoffCheckout(gatewayOnly)).toEqual(catalog);
    const prior = withoutGatewayAllocations(gatewayOnly);
    expect(prior).toHaveLength(155);
    expect(partitionRenderSchemaHandoffCheckout(prior)).toEqual(catalog);
    for (const extension of renderConversationalMemoryCheckoutExtension) {
      expect(catalog).not.toContainEqual(extension);
      for (const changed of [
        full.filter((row) => row.migrationName !== extension.migrationName),
        full.map((row) =>
          row.migrationName === extension.migrationName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
        full.map((row) =>
          row.migrationName === extension.migrationName
            ? { ...row, migrationName: `${row.migrationName}_relabelled` }
            : row,
        ),
      ])
        expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
          "render_schema_handoff_rejected:checkout_extension",
        );
    }
    for (const changed of [
      full.filter((row) => row.migrationName !== reviewHistoryMigrationName),
      full.map((row, index) =>
        index === 0 ? { ...row, checksum: "0".repeat(64) } : row,
      ),
      [...full, { migrationName: "000154_unknown", checksum: "0".repeat(64) }],
      [...full, full.at(-1)!],
      [...full].reverse(),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it("rejects tampered Gateway SQL on both combined and independent catalogs", () => {
    const combined = readPreIndexCheckoutInventory();
    for (const rows of [combined, withoutConversationalMemory(combined)]) {
      for (const mutate of [
        (row: { migrationName: string; checksum: string }) => ({
          ...row,
          checksum: "0".repeat(64),
        }),
        (row: { migrationName: string; checksum: string }) => ({
          ...row,
          migrationName: "000152_gateway_renamed",
        }),
      ])
        expect(() =>
          partitionRenderSchemaHandoffCheckout(
            rows.map((row) =>
              row.migrationName === gatewayAllocationsMigrationName
                ? mutate(row)
                : row,
            ),
          ),
        ).toThrow();
    }
  });

  it("admits only the exact review-history155 checkout without expanding managed92", () => {
    const full = readReviewHistoryCheckoutInventory();
    expect(full).toHaveLength(155);
    const history = {
      migrationName: reviewHistoryMigrationName,
      checksum:
        "276fc355d90fd41ba95797eeb21a73aa78755c0709a82426f33552ecb2c05274",
    };
    expect(full.at(-1)).toEqual(history);
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(catalog).not.toContainEqual(history);
    expect(
      partitionRenderSchemaHandoffCheckout(withoutReviewHistory(full)),
    ).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === reviewHistoryMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.filter((row) => row.migrationName !== skillsCatalogMigrationName),
      [...full, { migrationName: "000152_unknown", checksum: "0".repeat(64) }],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "render_schema_handoff_rejected:checkout_extension",
      );
  });

  it("admits the exact Skills-catalog154 checkout without expanding managed92", () => {
    const full = withoutReviewHistory(readReviewHistoryCheckoutInventory());
    expect(full).toHaveLength(154);
    expect(full.at(-1)).toEqual({
      migrationName: skillsCatalogMigrationName,
      checksum:
        "4a5ecd80f83b0631982519fc747c411d0ed5d9b04624ee8e3d176a82ae96e4b8",
    });
    const withoutSkills = withoutSkillsCatalog(full);
    expect(withoutSkills).toHaveLength(153);
    const withoutMemory = withoutMemoryKnowledge(full);
    expect(withoutMemory).toHaveLength(152);
    const manifestRows: string[] = [];
    for (const row of withoutMemory) {
      manifestRows.push(`${row.migrationName}:${row.checksum}`);
    }
    const digest = createHash("sha256");
    digest.update(manifestRows.join(","));
    const expectedDigest =
      "91bb5e51bf53be19ac6244185b4423df2bd26e7e257dfa632293c4094032fa38";
    expect(digest.digest("hex")).toBe(expectedDigest);
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(withoutSkills)).toEqual(
      catalog,
    );
    expect(partitionRenderSchemaHandoffCheckout(withoutMemory)).toEqual(
      catalog,
    );
    expect(
      partitionRenderSchemaHandoffCheckout(
        readRepositorySecretProfilesCheckoutInventory(),
      ),
    ).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === skillsCatalogMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === skillsCatalogMigrationName
          ? { ...row, migrationName: "000150_relabelled" }
          : row,
      ),
      full.filter(
        (row) => row.migrationName !== repositorySecretProfilesMigrationName,
      ),
      [...full, { migrationName: "000151_unknown", checksum: "0".repeat(64) }],
      [...full, full.at(-1)!],
      [...full].reverse(),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it("admits the exact memory authority pair without expanding managed SQL", () => {
    const full = withoutSkillsCatalog(
      withoutReviewHistory(readReviewHistoryCheckoutInventory()),
    );
    expect(full).toHaveLength(153);
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    const prior = withoutMemoryKnowledge(full);
    expect(prior).toHaveLength(151);
    expect(partitionRenderSchemaHandoffCheckout(prior)).toEqual(catalog);
    for (const extension of renderMemoryKnowledgeCheckoutExtension) {
      expect(catalog).not.toContainEqual(extension);
      for (const changed of [
        full.filter((row) => row.migrationName !== extension.migrationName),
        full.map((row) =>
          row.migrationName === extension.migrationName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
        full.map((row) =>
          row.migrationName === extension.migrationName
            ? { ...row, migrationName: `${row.migrationName}_relabeled` }
            : row,
        ),
      ])
        expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
    }
    expect(() =>
      partitionRenderSchemaHandoffCheckout([
        ...full,
        { migrationName: "000150_unknown", checksum: "0".repeat(64) },
      ]),
    ).toThrow();
    expect(() =>
      partitionRenderSchemaHandoffCheckout(
        full.map((row) =>
          row.migrationName === repositorySecretProfilesMigrationName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
      ),
    ).toThrow();
  });
  it("admits only the exact repository-secret-profiles151 checkout and preserves managed92", () => {
    const full = readRepositorySecretProfilesCheckoutInventory();
    expect(full).toHaveLength(151);
    expect(full.at(-1)).toEqual({
      migrationName: repositorySecretProfilesMigrationName,
      checksum:
        "1884b772c85adb0663fa3895307799b91f88133fb1941fc88aec1c56bd6e5579",
    });
    expect(
      createHash("sha256")
        .update(
          full.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
        )
        .digest("hex"),
    ).toBe("bde611c1eb4753d8d21f0f5ac2b97f2c93818aaf7fb48cc9181abe28aa708035");
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(
      partitionRenderSchemaHandoffCheckout(
        readLifecycleVerificationCheckoutInventory(),
      ),
    ).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === repositorySecretProfilesMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === repositorySecretProfilesMigrationName
          ? { ...row, migrationName: "000149_relabelled" }
          : row,
      ),
      full.map((row) =>
        row.migrationName === lifecycleVerificationMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.filter(
        (row) => row.migrationName !== lifecycleVerificationMigrationName,
      ),
      [...full, { migrationName: "000150_unknown", checksum: "0".repeat(64) }],
      [...full, full.at(-1)!],
      [...full].reverse(),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it("admits only the exact lifecycle-verification150 checkout and preserves managed92", () => {
    const full = readLifecycleVerificationCheckoutInventory();
    expect(full).toHaveLength(150);
    expect(full.at(-1)).toEqual({
      migrationName: lifecycleVerificationMigrationName,
      checksum:
        "00e6dca21ae3dcd9c61f729bb93e0319caf5b204ae67e29ba2889259e5db1b60",
    });
    expect(
      createHash("sha256")
        .update(
          full.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
        )
        .digest("hex"),
    ).toBe("ae1f73631c1ae9e359a22c421d7bb83751fd831f22ba77304be1d20d01878472");
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(
      partitionRenderSchemaHandoffCheckout(
        readReviewSkillsMutationIdentityCheckoutInventory(),
      ),
    ).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === lifecycleVerificationMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === lifecycleVerificationMigrationName
          ? { ...row, migrationName: "000148_relabelled" }
          : row,
      ),
      full.filter(
        (row) =>
          row.migrationName !== reviewSkillsMutationIdentityMigrationName,
      ),
      [...full, { migrationName: "000149_unknown", checksum: "0".repeat(64) }],
      [...full, full.at(-1)!],
      [...full].reverse(),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it("admits only the exact Skills-mutation-identity149 checkout and preserves managed92", () => {
    const full = readReviewSkillsMutationIdentityCheckoutInventory();
    expect(full).toHaveLength(149);
    expect(full.at(-1)).toEqual({
      migrationName: reviewSkillsMutationIdentityMigrationName,
      checksum:
        "d5f36bdcddbfa3f252e61e3b4961b7e6102d5a2a4324850089e6bfec442d2883",
    });
    expect(
      createHash("sha256")
        .update(
          full.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
        )
        .digest("hex"),
    ).toBe("597739d44aa5f10551930c1349bed5c1a634b868fd55f9738b32b33ac230e897");
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(
      partitionRenderSchemaHandoffCheckout(
        readReviewConfigurationProjectionCheckoutInventory(),
      ),
    ).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === reviewSkillsMutationIdentityMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === reviewSkillsMutationIdentityMigrationName
          ? { ...row, migrationName: "000147_relabelled" }
          : row,
      ),
      full.filter(
        (row) =>
          row.migrationName !== reviewConfigurationProjectionMigrationName,
      ),
      [...full, { migrationName: "000148_unknown", checksum: "0".repeat(64) }],
      [...full, full.at(-1)!],
      [...full].reverse(),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it("admits only the exact review-configuration-projection148 checkout and preserves managed92", () => {
    const full = readReviewConfigurationProjectionCheckoutInventory();
    expect(full).toHaveLength(148);
    expect(full.at(-1)).toEqual({
      migrationName: reviewConfigurationProjectionMigrationName,
      checksum:
        "d42d8143d918aaf8bf3ac90c1488ec317bcdd3795c529c05f6a216da0931f5d9",
    });
    expect(
      createHash("sha256")
        .update(
          full.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
        )
        .digest("hex"),
    ).toBe("000decc06ca41637beceb84da74858f434d2300c3c4c3af8c96dcac0aee3efba");
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(
      partitionRenderSchemaHandoffCheckout(
        readWorkspaceProviderProfilesCheckoutInventory(),
      ),
    ).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === reviewConfigurationProjectionMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === reviewConfigurationProjectionMigrationName
          ? { ...row, migrationName: "000146_relabelled" }
          : row,
      ),
      full.map((row, index) =>
        index === 0 ? { ...row, checksum: "0".repeat(64) } : row,
      ),
      full.filter(
        (row) => row.migrationName !== workspaceProviderProfilesMigrationName,
      ),
      full.filter(
        (row) => row.migrationName !== workspaceDraftReviewMigrationName,
      ),
      [...full, { migrationName: "000147_unknown", checksum: "0".repeat(64) }],
      [...full, full.at(-1)!],
      [...full].reverse(),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it("admits only the exact workspace-provider-profiles147 checkout and preserves managed92", () => {
    const full = readWorkspaceProviderProfilesCheckoutInventory();
    expect(full).toHaveLength(147);
    expect(full.at(-1)).toEqual({
      migrationName: workspaceProviderProfilesMigrationName,
      checksum:
        "e0e26a524c9bd14b20f1c6f51556afb6aea89de0fc79faadd61021ac6b6ada2c",
    });
    expect(
      createHash("sha256")
        .update(
          full.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
        )
        .digest("hex"),
    ).toBe("bf77d4720a7c41e4e9f427595e1a6ecc044149a74ec5a243aaacbbd5ba886cab");
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(
      partitionRenderSchemaHandoffCheckout(readStatisticsCheckoutInventory()),
    ).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === workspaceProviderProfilesMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === workspaceProviderProfilesMigrationName
          ? { ...row, migrationName: "000145_relabelled" }
          : row,
      ),
      full.map((row, index) =>
        index === 0 ? { ...row, checksum: "0".repeat(64) } : row,
      ),
      full.filter((row) => row.migrationName !== statisticsMigrationName),
      full.filter(
        (row) => row.migrationName !== workspaceDraftReviewMigrationName,
      ),
      [...full, { migrationName: "000146_unknown", checksum: "0".repeat(64) }],
      [...full, full.at(-1)!],
      [...full].reverse(),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it("admits only exact statistics checkout146 and preserves unchanged main145 authority", () => {
    const current = readStatisticsCheckoutInventory();
    const previous = readStatisticsPriorCheckoutInventory();
    const identity = (rows: typeof current) =>
      "sha256:" +
      createHash("sha256")
        .update(
          rows.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
        )
        .digest("hex");
    expect(current).toHaveLength(146);
    expect(identity(current)).toBe(
      "sha256:28c55f9026bfb1bd139bc25925571ea62e2c454a10e151ef6149aae0358a4178",
    );
    expect(previous).toHaveLength(145);
    expect(identity(previous)).toBe(
      "sha256:33e264e0296d1a14920007a0dfdfcd297e79337132f374ec02859fda3c7680af",
    );
    expect(current.at(-1)).toEqual({
      migrationName: statisticsMigrationName,
      checksum:
        "fded494bbdeed9164c6704f29b3ae17a19b9670e323942a28348d8ba22a8af19",
    });
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(previous)).toEqual(catalog);
    for (const candidate of [
      current.map((row) =>
        row.migrationName === statisticsMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      current.map((row) =>
        row.migrationName === statisticsMigrationName
          ? { ...row, migrationName: "000144_relabelled" }
          : row,
      ),
      current.filter(
        (row) => row.migrationName !== "000143_workspace_draft_review_setting",
      ),
      current.filter((row) => row.migrationName !== "000136_review_skills"),
      [
        ...current,
        { migrationName: "000145_unknown", checksum: "0".repeat(64) },
      ],
      [...current, current.at(-1)!],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(candidate)).toThrow();
  });

  it("admits only the exact additive Skills pair over unchanged checkout143 and managed92", () => {
    const current = readStatisticsPriorCheckoutInventory();
    const base = withoutReviewSkills(current);
    expect(current).toHaveLength(145);
    expect(
      current.filter((row) =>
        renderReviewSkillsCheckoutExtension.some(
          (skill) => row.migrationName === skill.migrationName,
        ),
      ),
    ).toEqual(renderReviewSkillsCheckoutExtension);
    expect(base).toHaveLength(143);
    expect(
      createHash("sha256")
        .update(
          current
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("33e264e0296d1a14920007a0dfdfcd297e79337132f374ec02859fda3c7680af");
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(
      partitionRenderSchemaHandoffCheckout(base),
    );
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
    const publishedSkillsCheckout = current.filter(
      (row) =>
        row.migrationName !== memoryProjectionMigrationName &&
        row.migrationName !== optionalReasoningMigrationName &&
        row.migrationName !== workspaceDraftReviewMigrationName,
    );
    expect(publishedSkillsCheckout).toHaveLength(142);
    expect(
      createHash("sha256")
        .update(
          publishedSkillsCheckout
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("8c53b7407b5f4b53a92c5554c8024f24792f67ed993016b4f585564a110a03f7");
    expect(
      partitionRenderSchemaHandoffCheckout(publishedSkillsCheckout),
    ).toEqual(catalog);
    const originalBase = readPreviousCheckoutInventory();
    expect(originalBase).toHaveLength(136);
    expect(
      partitionRenderSchemaHandoffCheckout([
        ...originalBase,
        ...renderReviewSkillsCheckoutExtension,
      ]),
    ).toEqual(catalog);
    for (const candidate of [
      ...renderReviewSkillsCheckoutExtension.flatMap((skill) => [
        current.filter((row) => row.migrationName !== skill.migrationName),
        current.map((row) =>
          row.migrationName === skill.migrationName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
      ]),
      ...[
        checkoutLockMigrationName,
        usageMigrationName,
        prDescriptionMigrationName,
        contextToolsMigrationName,
        oauthMethodMigrationName,
        memoryProjectionMigrationName,
        optionalReasoningMigrationName,
        workspaceDraftReviewMigrationName,
      ].map((name) => current.filter((row) => row.migrationName !== name)),
      ...[
        optionalReasoningMigrationName,
        workspaceDraftReviewMigrationName,
      ].flatMap((name) => [
        current.map((row) =>
          row.migrationName === name
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
        current.map((row) =>
          row.migrationName === name
            ? { ...row, migrationName: `${name}_relabelled` }
            : row,
        ),
      ]),
      current.map((row, index) =>
        index === 0 ? { ...row, checksum: "0".repeat(64) } : row,
      ),
      [
        ...current,
        { migrationName: "000144_unknown", checksum: "0".repeat(64) },
      ],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(candidate)).toThrow(
        "checkout_extension",
      );
    for (const candidate of [
      [...current, current.at(-1)!],
      [...current].reverse(),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(candidate)).toThrow(
        "checkout_catalog",
      );
  });
  it("admits only the exact workspace-draft-review143 checkout and preserves managed92", () => {
    const full = withoutReviewSkills(readStatisticsPriorCheckoutInventory());
    expect(full).toHaveLength(143);
    expect(full.at(-1)).toEqual({
      migrationName: workspaceDraftReviewMigrationName,
      checksum:
        "cc23c19feb97dd122d89cf080ee04fd49a95252dcbc4400b4cfa64704d430654",
    });
    expect(
      createHash("sha256")
        .update(
          full.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
        )
        .digest("hex"),
    ).toBe("4fe4b459218a0cc56c8638b6f6d5a33d08d09579205d612b72d2781a7a0962bf");
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(
      partitionRenderSchemaHandoffCheckout(
        readOptionalReasoningCheckoutInventory(),
      ),
    ).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === workspaceDraftReviewMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === workspaceDraftReviewMigrationName
          ? { ...row, migrationName: "000143_relabelled" }
          : row,
      ),
      full.map((row, index) =>
        index === 0 ? { ...row, checksum: "0".repeat(64) } : row,
      ),
      full.filter(
        (row) => row.migrationName !== optionalReasoningMigrationName,
      ),
      full.filter((row) => row.migrationName !== memoryProjectionMigrationName),
      [...full, { migrationName: "000144_unknown", checksum: "0".repeat(64) }],
      [...full, full.at(-1)!],
      [...full].reverse(),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it("admits exact optional-reasoning142 without changing managed92 authority", () => {
    const full = readOptionalReasoningCheckoutInventory();
    expect(full).toHaveLength(142);
    expect(full.at(-1)).toEqual({
      migrationName: optionalReasoningMigrationName,
      checksum:
        "4414e3473290c6252cc06b9b5a10852cac5a93070c5b59c1b5c260113081b2c0",
    });
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === optionalReasoningMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === optionalReasoningMigrationName
          ? { ...row, migrationName: "000142_relabelled" }
          : row,
      ),
      full.filter((row) => row.migrationName !== memoryProjectionMigrationName),
      [...full, { migrationName: "000143_unknown", checksum: "0".repeat(64) }],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it("admits only the exact memory-projection141 checkout and preserves managed92", () => {
    const full = readMemoryProjectionCheckoutInventory();
    expect(full).toHaveLength(141);
    expect(full.at(-1)).toEqual({
      migrationName: memoryProjectionMigrationName,
      checksum:
        "4169d5f18ff4bafe6ce316060c06d569d108f4e13704b7c66692514221723c3e",
    });
    expect(
      createHash("sha256")
        .update(
          full.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
        )
        .digest("hex"),
    ).toBe("f57efc9ec8fd5f1efcd8f9cea07586957e5bd4bf983f02f252b30dc474a67ec8");
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(
      partitionRenderSchemaHandoffCheckout(readOauthMethodCheckoutInventory()),
    ).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === memoryProjectionMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === memoryProjectionMigrationName
          ? { ...row, migrationName: "000141_relabelled" }
          : row,
      ),
      full.map((row, index) =>
        index === 0 ? { ...row, checksum: "0".repeat(64) } : row,
      ),
      full.filter((row) => row.migrationName !== oauthMethodMigrationName),
      full.filter((row) => row.migrationName !== contextToolsMigrationName),
      [...full, { migrationName: "000142_unknown", checksum: "0".repeat(64) }],
      [...full, full.at(-1)!],
      [...full].reverse(),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it("admits only the exact OAuth-method140 checkout and preserves managed92", () => {
    const full = readOauthMethodCheckoutInventory();
    expect(full).toHaveLength(140);
    expect(full.at(-1)).toEqual({
      migrationName: oauthMethodMigrationName,
      checksum:
        "aa1f8fb0d3bd5dffdcf7dd5435552f8aa846c6295d02fb2189b4e0e7356f0454",
    });
    expect(
      createHash("sha256")
        .update(
          full.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
        )
        .digest("hex"),
    ).toBe("12ec2343e5de125175e4fc8946a9ab177034f60af43883b7c4ec8ac91a26ce48");
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(full.slice(0, -1))).toEqual(
      catalog,
    );
    for (const changed of [
      full.map((row) =>
        row.migrationName === oauthMethodMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === oauthMethodMigrationName
          ? { ...row, migrationName: "000140_relabelled" }
          : row,
      ),
      full.map((row, index) =>
        index === 0 ? { ...row, checksum: "0".repeat(64) } : row,
      ),
      full.filter((row) => row.migrationName !== contextToolsMigrationName),
      full.filter((row) => row.migrationName !== usageMigrationName),
      [...full, { migrationName: "000141_unknown", checksum: "0".repeat(64) }],
      [...full, full.at(-1)!],
      [...full].reverse(),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it.each([
    [139, "ecbb9d456aa70c06abbc301950005378b53afb25f2382f06d608589a4935a9dc"],
    [138, "22d2cb47f5ec96e2b154ac07a375a19682243b7378df7a00f891a4713408b56b"],
  ] as const)(
    "admits exact MCP139 in checkout%s and preserves previous authority",
    (count, digest) => {
      const full = readPriorFullCheckoutInventory().filter(
        (row) => count === 139 || row.migrationName !== usageMigrationName,
      );
      expect(full).toHaveLength(count);
      expect(
        createHash("sha256")
          .update(
            full.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
          )
          .digest("hex"),
      ).toBe(digest);
      expect(full.at(-1)).toEqual({
        migrationName: contextToolsMigrationName,
        checksum:
          "b2ac7d2121b0869dcfa77ee37ff85a86fe3947dad4a88ed595d73492a5eafed4",
      });
      expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
      expect(
        partitionRenderSchemaHandoffCheckout(
          full.filter((row) => row.migrationName !== contextToolsMigrationName),
        ),
      ).toEqual(catalog);
      for (const changed of [
        full.map((row) =>
          row.migrationName === contextToolsMigrationName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
        full.map((row) =>
          row.migrationName === contextToolsMigrationName
            ? { ...row, migrationName: "000139_relabelled" }
            : row,
        ),
        full.filter((row) => row.migrationName !== prDescriptionMigrationName),
        [
          ...full,
          { migrationName: "000140_unknown", checksum: "0".repeat(64) },
        ],
      ])
        expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
          "checkout_extension",
        );
    },
  );
  it.each([
    [138, "c9fd4bb76d56166a80ec52fd9f54156d5951d375d47ed57bd02fd7dd40f7ccd0"],
    [137, "af9bf892b5ec0e5817c9b1707869b8023ae5ce740af6e60b08c5aba328ec2694"],
  ] as const)(
    "admits exact PR-description138 in checkout%s without changing managed or historical authority",
    (count, digest) => {
      const full = readDescriptionCheckoutInventory().filter(
        (row) => count === 138 || row.migrationName !== usageMigrationName,
      );
      expect(full).toHaveLength(count);
      expect(
        createHash("sha256")
          .update(
            full.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
          )
          .digest("hex"),
      ).toBe(digest);
      expect(full.at(-1)).toEqual({
        migrationName: prDescriptionMigrationName,
        checksum:
          "4b41af195d5dd00df952d25d6c4999a64abf6cbc36351c2bd14d41f114cfe4e4",
      });
      expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
      expect(
        partitionRenderSchemaHandoffCheckout(readPreviousCheckoutInventory()),
      ).toEqual(catalog);
      for (const changed of [
        full.map((row) =>
          row.migrationName === prDescriptionMigrationName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
        full.map((row) =>
          row.migrationName === prDescriptionMigrationName
            ? { ...row, migrationName: "000138_relabelled" }
            : row,
        ),
        full.filter((row) => row.migrationName !== checkoutLockMigrationName),
        [
          ...full,
          { migrationName: "000139_unknown", checksum: "0".repeat(64) },
        ],
      ])
        expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
          "checkout_extension",
        );
    },
  );
  it("admits only exact usage checkout137 without expanding managed92", () => {
    const full = readDescriptionCheckoutInventory().filter(
      (row) => row.migrationName !== prDescriptionMigrationName,
    );
    expect(full).toHaveLength(137);
    expect(
      createHash("sha256")
        .update(
          full.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
        )
        .digest("hex"),
    ).toBe("ed3d27f7417f66b56acf823358933d67ef6c3fae0cbcc88ed89a79cb4a1e27b5");
    expect(full.at(-1)).toEqual({
      migrationName: usageMigrationName,
      checksum:
        "1f59f95079c29b0da051e0e67b965336107eee63c7bb921e626cd656ce696c48",
    });
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === "000136_provider_usage"
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.filter(
        (row) =>
          row.migrationName !== "000135_review_run_checkout_repository_lock",
      ),
      [...full, { migrationName: "000137_unknown", checksum: "0".repeat(64) }],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "checkout_extension",
      );
  });

  it("admits only the exact merged136 and preserves the independently published lifecycle134", () => {
    const full = readPreviousCheckoutInventory();
    const lifecycle134 = full.filter(
      (row) =>
        row.migrationName !== ocrProviderMigrationName &&
        row.migrationName !== checkoutLockMigrationName,
    );
    expect(full).toHaveLength(136);
    expect(lifecycle134).toHaveLength(134);
    expect(lifecycle134.at(-1)).toEqual({
      migrationName: accountLifecycleMigrationName,
      checksum:
        "92247cf49264abac1e2c6eaed78d741b57d8d21a28818e9d0264af89872ec213",
    });
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(lifecycle134)).toEqual(catalog);
    for (const source of [full, lifecycle134]) {
      for (const changed of [
        source.map((row) =>
          row.migrationName === accountLifecycleMigrationName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
        source.filter((row) => row.migrationName !== identityBindMigrationName),
        [
          ...source,
          { migrationName: "000136_unknown", checksum: "0".repeat(64) },
        ],
      ])
        expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
          "checkout_extension",
        );
    }
    // Arbitrary partial unions are not approved release catalogs.
    for (const missing of [ocrProviderMigrationName, checkoutLockMigrationName])
      expect(() =>
        partitionRenderSchemaHandoffCheckout(
          full.filter((row) => row.migrationName !== missing),
        ),
      ).toThrow("checkout_extension");
  });
  it("admits only the exact checkout lock135 over unchanged published134", () => {
    const full = readPreviousCheckoutInventory().filter(
      (row) => row.migrationName !== accountLifecycleMigrationName,
    );
    expect(full).toHaveLength(135);
    expect(full.at(-1)).toEqual({
      migrationName: checkoutLockMigrationName,
      checksum:
        "b14b3974c83fffabb95b9f52b12b522561f47862917ad160d8a272afa138e186",
    });
    const previous = full.filter(
      (row) => row.migrationName !== checkoutLockMigrationName,
    );
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(previous)).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === checkoutLockMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.filter((row) => row.migrationName !== ocrProviderMigrationName),
      [...full, { migrationName: "000136_unknown", checksum: "0".repeat(64) }],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "checkout_extension",
      );
  });
  it("admits only exact OCR134 over unchanged published133", () => {
    const full = readPreviousCheckoutInventory().filter(
      (row) =>
        row.migrationName !== accountLifecycleMigrationName &&
        row.migrationName !== checkoutLockMigrationName,
    );
    expect(full).toHaveLength(134);
    expect(full.at(-1)).toEqual({
      migrationName: ocrProviderMigrationName,
      checksum:
        "7f68071ce4a207434ac3434bbd793201b767ff3ae7799c2d55feb1589484573d",
    });
    const previous = full.filter(
      (row) => row.migrationName !== ocrProviderMigrationName,
    );
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(previous)).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === ocrProviderMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.filter((row) => row.migrationName !== identityBindMigrationName),
      [...full, { migrationName: "000135_unknown", checksum: "0".repeat(64) }],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "checkout_extension",
      );
  });
  it("admits only exact identity bind133 over unchanged published132", () => {
    const full = readPreviousCheckoutInventory().filter(
      (row) =>
        row.migrationName !== accountLifecycleMigrationName &&
        row.migrationName !== ocrProviderMigrationName &&
        row.migrationName !== checkoutLockMigrationName,
    );
    expect(full).toHaveLength(133);
    expect(full.at(-1)).toEqual({
      migrationName: identityBindMigrationName,
      checksum:
        "bd918df942405f36c88dafa7a05c7f383439f913915de5ab3af8214cff7fd5a6",
    });
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === identityBindMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.filter((row) => row.migrationName !== policyMigrationName),
      [...full, { migrationName: "000134_unknown", checksum: "0".repeat(64) }],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "checkout_extension",
      );
  });
  it("admits only exact policy132 over unchanged published131", () => {
    const full = readPublishedCheckoutInventory();
    expect(full).toHaveLength(132);
    expect(full.at(-1)).toEqual({
      migrationName: policyMigrationName,
      checksum:
        "ac0abf93d6088957825731f178903709d2b8535a7e9894eb2236449396711f21",
    });
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === policyMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.filter((row) => row.migrationName !== unenteredClaimMigrationName),
      [...full, { migrationName: "000133_unknown", checksum: "0".repeat(64) }],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "checkout_extension",
      );
  });
  it("admits exact local-non-entry131 only over unchanged canonical130", () => {
    const full = readPublishedCheckoutInventory().filter(
      (row) => row.migrationName !== policyMigrationName,
    );
    expect(full).toHaveLength(131);
    expect(full.at(-1)).toEqual({
      migrationName: unenteredClaimMigrationName,
      checksum:
        "342221539d29efff72a110415311e43556e7b83dddaddf763610d9bc734c8ef3",
    });
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(
      partitionRenderSchemaHandoffCheckout(
        full.filter((row) => row.migrationName !== unenteredClaimMigrationName),
      ),
    ).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === unenteredClaimMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === unenteredClaimMigrationName
          ? { ...row, migrationName: "000131_relabelled" }
          : row,
      ),
      full.filter(
        (row) => row.migrationName !== personalCanonicalMigrationName,
      ),
      full.filter((row) => row.migrationName !== personalSnapshotMigrationName),
      [...full, { migrationName: "000132_unknown", checksum: "0".repeat(64) }],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "checkout_extension",
      );
  });

  it("admits exact canonical130 only with its complete unchanged129 predecessor", () => {
    const full = readPublishedCheckoutInventory()
      .filter((row) => row.migrationName !== policyMigrationName)
      .filter((row) => row.migrationName !== unenteredClaimMigrationName);
    expect(full).toHaveLength(130);
    expect(full.at(-1)).toEqual({
      migrationName: personalCanonicalMigrationName,
      checksum:
        "aefb85f4e439bf7526a3b7c658ec3eeaec6f70c10a26435ca63c25c9f6ef11ca",
    });
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(
      partitionRenderSchemaHandoffCheckout(
        full.filter(
          (row) =>
            row.migrationName !== personalCanonicalMigrationName &&
            row.migrationName !== unenteredClaimMigrationName,
        ),
      ),
    ).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === personalCanonicalMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === personalCanonicalMigrationName
          ? { ...row, migrationName: "000130_relabelled" }
          : row,
      ),
      full.filter((row) => row.migrationName !== personalSnapshotMigrationName),
      full.filter((row) => row.migrationName !== accountAdmissionMigrationName),
      full.filter((row) => row.migrationName !== ownerDeletionMigrationName),
      [...full, { migrationName: "000131_unknown", checksum: "0".repeat(64) }],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "checkout_extension",
      );
  });

  it("admits only exact inert snapshot129 over unchanged checkout128", () => {
    const full = readPublishedCheckoutInventory()
      .filter((row) => row.migrationName !== policyMigrationName)
      .filter(
        (row) =>
          row.migrationName !== personalCanonicalMigrationName &&
          row.migrationName !== unenteredClaimMigrationName,
      );
    expect(full).toHaveLength(129);
    expect(full.at(-1)).toEqual({
      migrationName: personalSnapshotMigrationName,
      checksum:
        "d36995df0392fdaf9ad5f39d6204c18bc0c78b400963c549547648c48b64e0ab",
    });
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    const old128 = full.filter(
      (row) =>
        row.migrationName !== personalSnapshotMigrationName &&
        row.migrationName !== personalCanonicalMigrationName &&
        row.migrationName !== unenteredClaimMigrationName,
    );
    expect(partitionRenderSchemaHandoffCheckout(old128)).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === personalSnapshotMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.map((row) =>
        row.migrationName === personalSnapshotMigrationName
          ? { ...row, migrationName: "000129_relabelled" }
          : row,
      ),
      full.filter((row) => row.migrationName !== accountAdmissionMigrationName),
      full.filter((row) => row.migrationName !== ownerDeletionMigrationName),
      [...full, { migrationName: "000130_unknown", checksum: "0".repeat(64) }],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "checkout_extension",
      );
  });

  it("admits exact owner deletion plus C1 additions and preserves the old C1 checkout", () => {
    const full = readPublishedCheckoutInventory()
      .filter((row) => row.migrationName !== policyMigrationName)
      .filter(
        (row) =>
          row.migrationName !== personalSnapshotMigrationName &&
          row.migrationName !== personalCanonicalMigrationName &&
          row.migrationName !== unenteredClaimMigrationName,
      );
    expect(full).toHaveLength(128);
    expect(partitionRenderSchemaHandoffCheckout(full)).toEqual(catalog);
    expect(
      partitionRenderSchemaHandoffCheckout(
        full.filter((row) => row.migrationName !== ownerDeletionMigrationName),
      ),
    ).toEqual(catalog);
    for (const changed of [
      full.map((row) =>
        row.migrationName === ownerDeletionMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      full.filter((row) => row.migrationName !== accountAdmissionMigrationName),
      full.map((row) =>
        row.migrationName === accountAdmissionMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      [...full, { migrationName: "000129_unknown", checksum: "0".repeat(64) }],
      full.filter((row) => row.migrationName !== "000117_provider_accounts"),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow(
        "checkout_extension",
      );
  });
  it("admits only complete corrected119 plus126 and preserves the old125 source catalog", () => {
    const current = readPublishedCheckoutInventory()
      .filter((row) => row.migrationName !== policyMigrationName)
      .filter(
        (row) =>
          row.migrationName !== accountAdmissionMigrationName &&
          row.migrationName !== ownerDeletionMigrationName &&
          row.migrationName !== personalSnapshotMigrationName &&
          row.migrationName !== personalCanonicalMigrationName &&
          row.migrationName !== unenteredClaimMigrationName,
      );
    const old125 = current
      .filter((row) => row.migrationName !== mimoAuthMigrationName)
      .map((row) =>
        row.migrationName === migration119.migrationName
          ? { ...row, checksum: historicalMigration119Checksum }
          : row,
      );
    expect(current).toHaveLength(126);
    expect(
      createHash("sha256").update(correctedMigration119Sql).digest("hex"),
    ).toBe("381f4bfa3f8d05e5f82fb27bf8aafb6a75fe1779ca5ac2384154618f95d0e152");
    expect(migration119.checksum).toBe(historicalMigration119Checksum);
    expect(current.at(-1)).toEqual({
      migrationName: mimoAuthMigrationName,
      checksum:
        "d3e963ce9137d0d437dbbdf47cf9aff3dc9666d1e26b200a616ee7eb9c17603a",
    });
    expect(
      createHash("sha256")
        .update(
          current
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("5b565a1ad6f9ee710f45af02614b911e68346773226406e1209f173f1e07b30a");
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(old125)).toEqual(catalog);
    for (const changed of [
      current.filter((row) => row.migrationName !== mimoAuthMigrationName),
      current.filter((row) => row.migrationName !== reconnectMigrationName),
      current.filter((row) => row.migrationName !== providerKeyMigrationName),
      current.filter((row) => row.migrationName !== migration119.migrationName),
      current.map((row) =>
        row.migrationName === migration119.migrationName
          ? { ...row, checksum: historicalMigration119Checksum }
          : row,
      ),
      ...[migration119.migrationName, mimoAuthMigrationName].map((name) =>
        current.map((row) =>
          row.migrationName === name
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
      ),
      current.map((row) =>
        row.migrationName === mimoAuthMigrationName
          ? { ...row, migrationName: "000126_relabelled" }
          : row,
      ),
      [
        ...current,
        { migrationName: "000127_unknown", checksum: "0".repeat(64) },
      ],
      [...current, current.at(-1)!],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
  });

  it("admits only the exact main plus SQL125 branch and preserves old main", () => {
    const current = readPublishedCheckoutInventory()
      .filter((row) => row.migrationName !== policyMigrationName)
      .filter(
        (row) =>
          row.migrationName <= migration116.migrationName ||
          row.migrationName === reconnectMigrationName,
      );
    const oldMain = current.filter(
      (row) => row.migrationName !== reconnectMigrationName,
    );
    const identity = (rows: readonly CatalogRow[]) =>
      createHash("sha256")
        .update(
          rows.map((row) => `${row.migrationName}:${row.checksum}`).join(","),
        )
        .digest("hex");
    expect(current).toHaveLength(117);
    expect(identity(current)).toBe(
      "1cdcfc995996a4e90864741ffaf11b43540eb491cf1bcdad158a05c6609364b3",
    );
    expect(oldMain).toHaveLength(116);
    expect(identity(oldMain)).toBe(
      "495a040aeb13c5fc43ea611546be10c9e5edcf519c67bc1f5e40d797f6c50538",
    );
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(oldMain)).toEqual(catalog);
    const wrongBranch = [
      ...oldMain,
      {
        migrationName: "000117_provider_accounts",
        checksum: "0".repeat(64),
      },
    ];
    for (const changed of [
      current.map((row) =>
        row.migrationName === reconnectMigrationName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      current.map((row) =>
        row.migrationName === reconnectMigrationName
          ? { ...row, migrationName: "000125_relabelled" }
          : row,
      ),
      current.filter((row) => row.migrationName !== migration116.migrationName),
      [
        ...current,
        { migrationName: "000126_unknown", checksum: "0".repeat(64) },
      ],
      [...current, current.at(-1)!],
      wrongBranch,
    ]) {
      expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
    }
  });

  it("projects every admitted boundary through exactly113 to the same managed92 rows", () => {
    for (const source of [
      catalog,
      expanded,
      checkout96,
      checkout97,
      checkout98,
      checkout99,
      checkout100,
      checkout101,
      checkout102,
      checkout103,
      checkout104,
      checkout105,
      checkout106,
      checkout107,
      checkout108,
      checkout109,
      checkout110,
      checkout111,
      checkout112,
      checkout113,
    ]) {
      const before = structuredClone(source);
      const managed = partitionRenderSchemaHandoffCheckout(source);
      expect(managed).toEqual(catalog);
      expect(Object.isFrozen(managed)).toBe(true);
      expect(source).toEqual(before);
    }
    expect(() => assertRenderSchemaHandoffCatalog(expanded)).toThrow(
      "migration_catalog",
    );
    expect(
      createHash("sha256")
        .update(
          expanded.map((r) => `${r.migrationName}:${r.checksum}`).join(","),
        )
        .digest("hex"),
    ).toBe("6c62ac869a47211043f8fffdd7af105cb6bd677b65462033195d41e7d7aafa2e");
  });

  it("rejects drift and incomplete histories while preserving exact older boundaries", () => {
    for (const source of [
      catalog,
      expanded,
      checkout96,
      checkout97,
      checkout98,
      checkout99,
      checkout100,
      checkout101,
      checkout102,
      checkout103,
      checkout104,
      checkout105,
      checkout106,
      checkout107,
      checkout108,
    ]) {
      for (const [index] of source.entries()) {
        const changed = source.map((row) => ({ ...row }));
        changed[index]!.checksum = "0".repeat(64);
        expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
        const removed = source.filter((_, i) => i !== index);
        if (
          (source === checkout96 && index === 95) ||
          (source === checkout97 && index === 96) ||
          (source === checkout98 && index === 97) ||
          (source === checkout99 && index === 98) ||
          (source === checkout100 && index === 99) ||
          (source === checkout101 && index === 100) ||
          (source === checkout102 && index === 101) ||
          (source === checkout103 && index === 102) ||
          (source === checkout104 && index === 103) ||
          (source === checkout105 && index === 104) ||
          (source === checkout106 && index === 105) ||
          (source === checkout107 && index === 106) ||
          (source === checkout108 && index === 107)
        )
          expect(partitionRenderSchemaHandoffCheckout(removed)).toEqual(
            catalog,
          );
        else
          expect(() => partitionRenderSchemaHandoffCheckout(removed)).toThrow();
      }
    }
  });

  it("pins checkout96 to actual canonical SQL bytes", () => {
    expect(checkout96.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(96),
    );
    expect(
      createHash("sha256")
        .update(
          checkout96
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("5faad7059a2f57055086dd1571e87706c261a486e8952334401f1d91cc41c97b");
    expect(() => assertRenderSchemaHandoffCatalog(checkout96)).toThrow(
      "migration_catalog",
    );
  });

  it("pins checkout97 to actual SQL098 bytes and the complete manifest", () => {
    expect(migration098.checksum).toBe(
      "b90a4178f923d523ee0580ca3fc12279e6a1830ad54404b06c10e991fc12139f",
    );
    expect(checkout97.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(97),
    );
    expect(
      createHash("sha256")
        .update(
          checkout97
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("d55f22c9317678a501fbef170b8f0f7b238ad4f1c1fa4232a02e7b291053c273");
    expect(() => assertRenderSchemaHandoffCatalog(checkout97)).toThrow(
      "migration_catalog",
    );
  });

  it("pins checkout98 to actual SQL099 bytes and the complete manifest", () => {
    expect(migration099.checksum).toBe(
      "c40a8c3ccdf14c5f84a79b5310dbf67c9306ac8c0a0cfb4f1090ced4c7c01fbd",
    );
    expect(checkout98.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(98),
    );
    expect(
      createHash("sha256")
        .update(
          checkout98
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("c6b3c39ffd4631d53402f7402700a352d75208bb125b9e48d52d42d5e6a1398c");
    expect(() => assertRenderSchemaHandoffCatalog(checkout98)).toThrow(
      "migration_catalog",
    );
  });

  it("pins checkout99 to actual SQL100 bytes and the complete manifest", () => {
    expect(migration100.checksum).toBe(
      "495fd9321ffb92fc75aa60807ef644bd720778cd2529fb08d2a0a183fc7404b6",
    );
    expect(checkout99.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(99),
    );
    expect(
      createHash("sha256")
        .update(
          checkout99
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("5b967b29970341cad78f4388cd046606464928c5f20392dc7353fa929b1278dc");
    expect(() => assertRenderSchemaHandoffCatalog(checkout99)).toThrow(
      "migration_catalog",
    );
  });

  it("pins checkout100 to actual SQL101 bytes and the complete manifest", () => {
    expect(migration101.checksum).toBe(
      "b6c7c4005bf3a521a1cbcf3579197b58c0c56c91056a02d01a17c60eb7bbf1b9",
    );
    expect(checkout100.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(100),
    );
    expect(
      createHash("sha256")
        .update(
          checkout100
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("8fdb700169875a4db08732aa0332b619538527fa37e06b71d5f296fa19a30d26");
    expect(() => assertRenderSchemaHandoffCatalog(checkout100)).toThrow(
      "migration_catalog",
    );
  });

  it("pins checkout101 to actual SQL102 bytes and the complete manifest", () => {
    expect(migration102.checksum).toBe(
      "49757aeaab4ad1cf6b54f41b3768f7e4c8cdbd8beba9436ef4a3f4aa4c4e87cc",
    );
    expect(checkout101.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(101),
    );
    expect(
      createHash("sha256")
        .update(
          checkout101
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("dfcbd39f6b18377d7da5b4c1cd1351ae058ade6dc08ba2ebf33ffec5506c9804");
    expect(() => assertRenderSchemaHandoffCatalog(checkout101)).toThrow(
      "migration_catalog",
    );
  });

  it("pins checkout102 to actual SQL103 bytes and the complete manifest", () => {
    expect(migration103.checksum).toBe(
      "d6ae002a076c616d33ce854477096408b37e4285bb1c036dd2be13072786c8f9",
    );
    expect(checkout102.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(102),
    );
    expect(
      createHash("sha256")
        .update(
          checkout102
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("a2e683899abcc3f9adf377cbc8ecb2e051d84a0e7c6e9fffc0fe32fa150c3983");
    expect(() => assertRenderSchemaHandoffCatalog(checkout102)).toThrow(
      "migration_catalog",
    );
  });

  it("pins checkout103 to actual SQL104 bytes and the complete manifest", () => {
    expect(migration104.checksum).toBe(
      "7e63286c8bfab3c1cf7aa559c1515fa39a47ec3f8861eefcbf569a5d462039a7",
    );
    expect(checkout103.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(103),
    );
    expect(
      createHash("sha256")
        .update(
          checkout103
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("d8c18d54579a469dc03635213cfc3e61e2d9564ed775ee67653482f9776c7287");
    expect(() => assertRenderSchemaHandoffCatalog(checkout103)).toThrow(
      "migration_catalog",
    );
  });

  it("pins checkout104 to actual SQL105 bytes and the complete manifest", () => {
    expect(migration105.checksum).toBe(
      "d92d4368cc20c5217cdeaf18f1abbeec7c98efd873fc91110c6178eb1739848f",
    );
    expect(checkout104.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(104),
    );
    expect(
      createHash("sha256")
        .update(
          checkout104
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("8c76fd167e6483aeced3efba870d8f21fcb9b4f9f5b142ee9a767ee011096f9c");
    expect(() => assertRenderSchemaHandoffCatalog(checkout104)).toThrow(
      "migration_catalog",
    );
  });

  it("pins hosted-v4 checkout106 to exact SQL107 bytes and keeps checkout105 valid", () => {
    expect(migration106.checksum).toBe(
      "a47efeb47fcac73f502818fdf959ff86e44c228951b2839a1b694072e98c3f6d",
    );
    expect(migration107.checksum).toBe(
      "476184a558e47d23ee4127b7ff2221979b37e81faabf8ad66cba42dfd35aba9b",
    );
    expect(checkout106.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(106),
    );
    expect(
      createHash("sha256")
        .update(
          checkout105
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("51fb004c51bbd2612b04316903695d2d445cb98b64e04f1c054492206683677c");
    expect(
      createHash("sha256")
        .update(
          checkout106
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("c4849371f75ab6239dc91a1ec2ba7ae5bde6d7a5368bc1c7d5509d3d7959fc43");
    expect(() =>
      partitionRenderSchemaHandoffCheckout(
        checkout106.map((row) =>
          row.migrationName === migration107.migrationName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
      ),
    ).toThrow("render_schema_handoff_rejected:checkout_extension");
    expect(() =>
      partitionRenderSchemaHandoffCheckout([
        ...checkout104,
        {
          migrationName: "000107_unclassified_replacement",
          checksum: migration106.checksum,
        },
      ]),
    ).toThrow("render_schema_handoff_rejected:");
  });

  it("admits exact hosted-v4 and SDK assignment tails in order", () => {
    expect(migration108.checksum).toBe(
      "ad11dc22b7c528e68fa371d5a435d1ae494fc07b517d14822bfe9472df35ff1a",
    );
    expect(migration109.checksum).toBe(
      "750038a865bced544ae9cca42060112a6479c05163c3dc05c41f504c993147ef",
    );
    expect(checkout109.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(109),
    );
    expect(partitionRenderSchemaHandoffCheckout(checkout107)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(checkout108)).toEqual(catalog);
    for (const migration of [migration108, migration109]) {
      expect(() =>
        partitionRenderSchemaHandoffCheckout(
          checkout108.map((row) =>
            row.migrationName === migration.migrationName
              ? { ...row, checksum: "0".repeat(64) }
              : row,
          ),
        ),
      ).toThrow("checkout_extension");
    }
    expect(() =>
      partitionRenderSchemaHandoffCheckout(
        checkout108.filter(
          (row) => row.migrationName !== migration108.migrationName,
        ),
      ),
    ).toThrow();
    expect(
      partitionRenderSchemaHandoffCheckout(
        checkout108.filter(
          (row) => row.migrationName !== migration109.migrationName,
        ),
      ),
    ).toEqual(catalog);
  });

  it("admits only exact SQL110 after the immutable 108-directory checkout", () => {
    expect(checkout108).toHaveLength(108);
    expect(migration110.checksum).toBe(
      "aa9cd8a8e34e9909dcc22c5a7dd94cc4121821db93330c0a54bb48b0aaf61a79",
    );
    expect(checkout109).toHaveLength(109);
    expect(
      createHash("sha256")
        .update(
          checkout109
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("1a5470960ccf766827bb58fc0a270553f002802e0019225adb4a0dfcf2b591af");
    expect(partitionRenderSchemaHandoffCheckout(checkout108)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(checkout109)).toEqual(catalog);
    expect(() => assertRenderSchemaHandoffCatalog(checkout109)).toThrow(
      "migration_catalog",
    );
    for (const rows of [
      [...checkout108, { ...migration110, checksum: "0".repeat(64) }],
      [...checkout108, { ...migration110, migrationName: "000110_relabelled" }],
      [
        ...checkout109,
        { migrationName: "000111_unknown", checksum: "a".repeat(64) },
      ],
      checkout109.filter(
        (row) => row.migrationName !== migration109.migrationName,
      ),
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(rows)).toThrow();
  });

  it("admits only exact SQL111 after the 109-directory checkout", () => {
    expect(migration111.checksum).toBe(
      "2d9b80ff0d894ba22602c4d84f7487a5343352e6bd2602f64c0b3cafdce048cd",
    );
    expect(checkout110.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(110),
    );
    expect(
      createHash("sha256")
        .update(
          checkout110
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("48019e5f9ad81af25742e30903b83d7053affa263c2e0674a4f9e4c909b4ec26");
    expect(partitionRenderSchemaHandoffCheckout(checkout110)).toEqual(catalog);
    for (const rows of [
      [...checkout109, { ...migration111, checksum: "0".repeat(64) }],
      [...checkout109, { ...migration111, migrationName: "000111_relabelled" }],
      [
        ...checkout110,
        { migrationName: "000112_unknown", checksum: "a".repeat(64) },
      ],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(rows)).toThrow();
  });

  it("admits only exact SQL112 after the 110-directory checkout", () => {
    expect(migration112.checksum).toBe(
      "0178f5198025c8e0f03bc995139940f9a2c9739f3c3ad000c857e8e0c8b425d0",
    );
    expect(checkout111.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(111),
    );
    expect(
      createHash("sha256")
        .update(
          checkout111
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("7e1d7018a5f959cfd5d237fd2ac18dd1436580b05ab0da7a9416bc7dfb842988");
    expect(partitionRenderSchemaHandoffCheckout(checkout111)).toEqual(catalog);
    for (const rows of [
      [...checkout110, { ...migration112, checksum: "0".repeat(64) }],
      [...checkout110, { ...migration112, migrationName: "000112_relabelled" }],
      [
        ...checkout111,
        { migrationName: "000113_unknown", checksum: "a".repeat(64) },
      ],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(rows)).toThrow();
  });

  it("admits only exact SQL113 after the 111-directory checkout", () => {
    expect(migration113.checksum).toBe(
      "1684eced3efccf7af153c4fd8e24a31a96aec20ddb2674b2764ba56796d8f6c2",
    );
    expect(checkout112.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(112),
    );
    expect(
      createHash("sha256")
        .update(
          checkout112
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("24a99e65c00ef46f0a63d0823ec12f38575b793e794c82990bd5c3ecfd0a2271");
    expect(partitionRenderSchemaHandoffCheckout(checkout112)).toEqual(catalog);
    for (const rows of [
      [...checkout111, { ...migration113, checksum: "0".repeat(64) }],
      [...checkout111, { ...migration113, migrationName: "000113_relabelled" }],
      [
        ...checkout112,
        { migrationName: "000114_unknown", checksum: "a".repeat(64) },
      ],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(rows)).toThrow();
  });

  it("admits only exact SQL114 after the 112-directory checkout", () => {
    expect(migration114.checksum).toBe(
      "14d0dd69bdf596cbdfe39306965b08bd969a9d9b89b0a49ddcfe34fe43118d58",
    );
    expect(checkout113.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(113),
    );
    expect(
      createHash("sha256")
        .update(
          checkout113
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("06b7ead8634045dd96f1e79626cb1fdcee3bd147ca5068e9fe001705271f5446");
    expect(partitionRenderSchemaHandoffCheckout(checkout113)).toEqual(catalog);
    for (const rows of [
      [...checkout112, { ...migration114, checksum: "0".repeat(64) }],
      [...checkout112, { ...migration114, migrationName: "000114_relabelled" }],
      [
        ...checkout113,
        { migrationName: "000115_unknown", checksum: "a".repeat(64) },
      ],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(rows)).toThrow();
  });

  it("admits only exact SQL115 after the 113-directory checkout", () => {
    expect(migration115.checksum).toBe(
      "07fdc348fe27d0ee1ddc15d97e6932cca3dc02cc920d856c4380f71cabb36db0",
    );
    expect(checkout114.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(114),
    );
    expect(
      createHash("sha256")
        .update(
          checkout114
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("15a397089c81b84540534361777b74a69a48955df7db81bf6353130d51aa6ed0");
    expect(partitionRenderSchemaHandoffCheckout(checkout114)).toEqual(catalog);
    for (const rows of [
      [...checkout113, { ...migration115, checksum: "0".repeat(64) }],
      [...checkout113, { ...migration115, migrationName: "000115_relabelled" }],
      [
        ...checkout114,
        { migrationName: "000116_unknown", checksum: "a".repeat(64) },
      ],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(rows)).toThrow();
  });

  it("admits exact SQL116 and SQL117 only as checkout evidence, retaining managed92", () => {
    expect(migration116.checksum).toBe(
      "af399b3aea5cd73e0b65a46085bba2df216cd44888caf066baa02a6516f7d585",
    );
    expect(checkout115.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(115),
    );
    expect(partitionRenderSchemaHandoffCheckout(checkout115)).toEqual(catalog);
    expect(migration117.checksum).toBe(
      "786e21fc4a8880c25f41304393a576d8e3337b6654720931aa076fdbf793c4e7",
    );
    expect(checkout116).toHaveLength(116);
    expect(checkout116.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(116),
    );
    expect(
      createHash("sha256")
        .update(
          checkout116
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("c5c0618f105799d06d21424433cec4a59fc052e63f594c2aace0657ebb52d1dd");
    expect(partitionRenderSchemaHandoffCheckout(checkout116)).toEqual(catalog);
    for (const rows of [
      [...checkout115, { ...migration117, checksum: "0".repeat(64) }],
      [...checkout115, { ...migration117, migrationName: "000117_relabelled" }],
      [...checkout114, migration117],
      [
        ...checkout116,
        { migrationName: "000118_unknown", checksum: "a".repeat(64) },
      ],
      [...checkout114, { ...migration116, checksum: "0".repeat(64) }],
      [...checkout114, { ...migration116, migrationName: "000116_relabelled" }],
      [
        ...checkout115,
        { migrationName: "000117_unknown", checksum: "a".repeat(64) },
      ],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(rows)).toThrow();
  });

  // Regression: current SQL118 enters managed authority or bypasses full-byte checkout admission.
  it("admits exact SQL118 only as the complete current checkout tail, preserving previous116", () => {
    expect(migration118.checksum).toBe(
      "fe73ffe809b3c49b0739060e853e1a824ea6bf019a9922fccc8b729581db48db",
    );
    expect(checkout117).toHaveLength(117);
    expect(checkout117.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(117),
    );
    expect(
      createHash("sha256")
        .update(
          checkout117
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("6bd2cd3c077f6cf56735c7192dd6e0f84a21bbec5a2657271cb5afaf1d2f20cf");
    expect(partitionRenderSchemaHandoffCheckout(checkout117)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(checkout116)).toEqual(catalog);
    for (const rows of [
      [...checkout116, { ...migration118, checksum: "0".repeat(64) }],
      [...checkout116, { ...migration118, migrationName: "000118_relabelled" }],
      [...checkout115, migration118],
      [
        ...checkout117,
        { migrationName: "000119_unknown", checksum: "a".repeat(64) },
      ],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(rows)).toThrow();
  });

  // Regression: SQL120 is rejected or enters managed92; a missing SQL119 must still deny.
  it("admits exact SQL119/120 only in the full checkout, preserving historical boundaries", () => {
    expect(checkout118.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(118),
    );
    expect(migration120.checksum).toBe(
      "6ced2dc41f736a2c6e42d6edafc4e9f753622fa157baff09ea962da9d81bd369",
    );
    expect(checkout119).toHaveLength(119);
    expect(checkout119.map((row) => row.migrationName)).toEqual(
      canonicalPrefix(119),
    );
    expect(partitionRenderSchemaHandoffCheckout(checkout119)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(checkout118)).toEqual(catalog);
    expect(partitionRenderSchemaHandoffCheckout(checkout117)).toEqual(catalog);
    for (const rows of [
      [...checkout117, { ...migration119, checksum: "0".repeat(64) }],
      [...checkout117, { ...migration119, migrationName: "000119_unknown" }],
      [...checkout116, migration119],
      [...checkout118, { ...migration120, checksum: "0".repeat(64) }],
      [...checkout118, { ...migration120, migrationName: "000120_unknown" }],
      [...checkout117, migration120],
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(rows)).toThrow();
  });

  it("rejects SQL098 with every incomplete predecessor extension set", () => {
    const predecessors = [...extension, migration96];
    for (let bits = 0; bits < 15; bits++) {
      const partial = predecessors.filter((_, i) => bits & (1 << i));
      expect(() =>
        partitionRenderSchemaHandoffCheckout([
          ...catalog,
          ...partial,
          migration098,
        ]),
      ).toThrow();
    }
  });

  it("rejects SQL099 with every incomplete predecessor extension set", () => {
    const predecessors = [...extension, migration96, migration098];
    for (let bits = 0; bits < 31; bits++) {
      const partial = predecessors.filter((_, i) => bits & (1 << i));
      expect(() =>
        partitionRenderSchemaHandoffCheckout([
          ...catalog,
          ...partial,
          migration099,
        ]),
      ).toThrow();
    }
  });

  it("rejects SQL100 with every incomplete predecessor extension set", () => {
    const predecessors = [
      ...extension,
      migration96,
      migration098,
      migration099,
    ];
    for (let bits = 0; bits < 63; bits++) {
      const partial = predecessors.filter((_, i) => bits & (1 << i));
      expect(() =>
        partitionRenderSchemaHandoffCheckout([
          ...catalog,
          ...partial,
          migration100,
        ]),
      ).toThrow();
    }
  });

  it("rejects SQL101 with every incomplete predecessor extension set", () => {
    const predecessors = [
      ...extension,
      migration96,
      migration098,
      migration099,
      migration100,
    ];
    for (let bits = 0; bits < 127; bits++) {
      const partial = predecessors.filter((_, i) => bits & (1 << i));
      expect(() =>
        partitionRenderSchemaHandoffCheckout([
          ...catalog,
          ...partial,
          migration101,
        ]),
      ).toThrow();
    }
  });

  it("rejects SQL102 with every incomplete predecessor extension set", () => {
    const predecessors = [
      ...extension,
      migration96,
      migration098,
      migration099,
      migration100,
      migration101,
    ];
    for (let bits = 0; bits < 255; bits++) {
      const partial = predecessors.filter((_, i) => bits & (1 << i));
      expect(() =>
        partitionRenderSchemaHandoffCheckout([
          ...catalog,
          ...partial,
          migration102,
        ]),
      ).toThrow();
    }
  });

  it("rejects SQL96 with any incomplete historical extension tail", () => {
    for (let bits = 0; bits < 7; bits++) {
      const partial = extension.filter((_, i) => bits & (1 << i));
      expect(() =>
        partitionRenderSchemaHandoffCheckout([
          ...catalog,
          ...partial,
          migration96,
        ]),
      ).toThrow();
    }
  });

  it("rejects all six partial extension sets and preserves zero extensions", () => {
    for (const bits of [1, 2, 3, 4, 5, 6]) {
      const partial = extension.filter((_, i) => bits & (1 << i));
      expect(() =>
        partitionRenderSchemaHandoffCheckout([...catalog, ...partial]),
      ).toThrow("checkout_extension");
    }
    expect(partitionRenderSchemaHandoffCheckout(catalog)).toEqual(catalog);
  });

  it.each([
    "000000_unknown",
    "000050_unknown",
    "000097_unknown",
    "000099_unknown",
    "000100_unknown",
    "000101_unknown",
    "999999_unknown",
  ])(
    "rejects %s as an addition or replacement in every admitted checkout",
    (migrationName) => {
      for (const source of [
        catalog,
        expanded,
        checkout96,
        checkout97,
        checkout98,
        checkout99,
        checkout100,
        checkout101,
        checkout102,
        checkout103,
        checkout104,
        checkout105,
        checkout106,
      ]) {
        const unknown = { migrationName, checksum: "a".repeat(64) };
        for (const changed of [
          [...source, unknown],
          [...source.slice(1), unknown],
        ]) {
          changed.sort((a, b) =>
            a.migrationName.localeCompare(b.migrationName, "en"),
          );
          expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
        }
      }
    },
  );

  it("never normalizes duplicate/reordered/malformed rows or infers numeric identities", () => {
    for (const source of [
      catalog,
      expanded,
      checkout96,
      checkout97,
      checkout98,
      checkout99,
      checkout100,
      checkout101,
      checkout102,
      checkout103,
      checkout104,
      checkout105,
      checkout106,
      checkout107,
      checkout108,
    ]) {
      for (const changed of [
        [...source].reverse(),
        [source[0], ...source.slice(0, -1)],
        [...source, source.at(-1)],
        [null, ...source.slice(1)],
        source.map((row) => ({
          ...row,
          migrationName: row.migrationName.slice(0, 6),
        })),
        null,
        [],
      ])
        expect(() => partitionRenderSchemaHandoffCheckout(changed)).toThrow();
    }
  });
});

// Exercise the current inventory and all historical checkouts with actual SQL bytes.
describe("complete filesystem checkout inventory", () => {
  const directories: string[] = [];
  afterEach(() => {
    for (const path of directories.splice(0))
      rmSync(path, { recursive: true, force: true });
  });
  async function checkout(
    count?: number,
    withNamespaceExpansion = false,
    withLifecycleInbox = false,
    withRuntimeAuthority = false,
    withGitLabProductConsent = false,
    withRepositoryWebhookAuthority = false,
  ) {
    const artifacts = join(
      tmpdir(),
      "rr-managed-catalog-partition-r1-artifacts",
    );
    mkdirSync(artifacts, { recursive: true });
    const root = mkdtempSync(join(artifacts, "reader-"));
    directories.push(root);
    const lib = join(root, "scripts/lib");
    const migrations = join(root, "packages/platform/db/prisma/migrations");
    mkdirSync(lib, { recursive: true });
    for (const name of [
      "render-schema-handoff-policy.mjs",
      "canonical-prisma-migration-catalog.mjs",
    ])
      cpSync(new URL(name, import.meta.url), join(lib, name));
    cpSync(
      new URL("../../packages/platform/db/prisma/migrations", import.meta.url),
      migrations,
      { recursive: true },
    );
    // Prior fixtures retain their exact catalog before the webhook authority row.
    if (!withRepositoryWebhookAuthority)
      rmSync(join(migrations, repositoryWebhookAuthorityMigrationName), {
        recursive: true,
      });
    // Prior fixtures keep their exact source before the product-consent tail.
    if (!withGitLabProductConsent)
      rmSync(join(migrations, gitlabProductConsentName), { recursive: true });
    // Only joined182 fixtures retain the two new main additions.
    if (!withRuntimeAuthority)
      for (const name of runtimeAuthorityMigrationNames)
        rmSync(join(migrations, name), { recursive: true });
    // Existing namespace/history fixtures retain their exact pre-lifecycle source.
    if (!withLifecycleInbox)
      rmSync(join(migrations, centralLifecycleInboxName), { recursive: true });
    // Existing history fixtures intentionally retain their qualified178 source.
    if (!withNamespaceExpansion)
      rmSync(join(migrations, gitlabInstanceExpansionName), {
        recursive: true,
      });
    if (count !== undefined) {
      for (const name of identityCheckoutMigrationNames)
        rmSync(join(migrations, name), { recursive: true });
      for (const name of applicationTailMigrationNames)
        rmSync(join(migrations, name), { recursive: true });
      rmSync(join(migrations, nativeConnectionMigrationName), {
        recursive: true,
      });
      for (const name of reliabilityMigrationNames)
        rmSync(join(migrations, name), { recursive: true });
      rmSync(join(migrations, verifiedReplyMigrationName), { recursive: true });
      // Historical partial checkouts predate Claude API-key migration161,
      // the provider-quota migration162 and the reviewer plan v2 migration163.
      rmSync(join(migrations, claudeApiKeyMigrationName), { recursive: true });
      rmSync(join(migrations, providerQuotaMigrationName), { recursive: true });
      rmSync(join(migrations, reviewerPlanV2MigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, credentialImportMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, usageMemberReportIndexName), { recursive: true });
      rmSync(join(migrations, gatewayAllocationsMigrationName), {
        recursive: true,
      });
      for (const row of renderConversationalMemoryCheckoutExtension)
        rmSync(join(migrations, row.migrationName), { recursive: true });
      rmSync(join(migrations, reviewHistoryMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, skillsCatalogMigrationName), {
        recursive: true,
      });
      for (const row of renderMemoryKnowledgeCheckoutExtension)
        rmSync(join(migrations, row.migrationName), { recursive: true });
      rmSync(join(migrations, repositorySecretProfilesMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, lifecycleVerificationMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, reviewSkillsMutationIdentityMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, reviewConfigurationProjectionMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, workspaceProviderProfilesMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, statisticsMigrationName), { recursive: true });
      for (const row of renderReviewSkillsCheckoutExtension)
        rmSync(join(migrations, row.migrationName), { recursive: true });
      rmSync(join(migrations, workspaceDraftReviewMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, optionalReasoningMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, memoryProjectionMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, oauthMethodMigrationName), { recursive: true });
      rmSync(join(migrations, usageMigrationName), { recursive: true });
      rmSync(join(migrations, contextToolsMigrationName), { recursive: true });
      rmSync(join(migrations, prDescriptionMigrationName), { recursive: true });
      rmSync(join(migrations, accountLifecycleMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, checkoutLockMigrationName), { recursive: true });
      rmSync(join(migrations, ocrProviderMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, identityBindMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, policyMigrationName), { recursive: true });
      rmSync(join(migrations, providerKeyMigrationName), { recursive: true });
      rmSync(join(migrations, reconnectMigrationName), { recursive: true });
      rmSync(join(migrations, mimoAuthMigrationName), { recursive: true });
      rmSync(join(migrations, accountAdmissionMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, ownerDeletionMigrationName), { recursive: true });
      rmSync(join(migrations, unenteredClaimMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, personalCanonicalMigrationName), {
        recursive: true,
      });
      rmSync(join(migrations, personalSnapshotMigrationName), {
        recursive: true,
      });
      for (const name of canonicalPrismaMigrationNames
        .slice(count)
        .filter((name) => name !== "000136_provider_usage"))
        rmSync(join(migrations, name), { recursive: true });
      if (canonicalPrefix(count).includes(migration119.migrationName))
        writeFileSync(
          join(migrations, migration119.migrationName, "migration.sql"),
          historicalMigration119Sql,
        );
    }
    const policy = requireFixtureModule(
      join(lib, "render-schema-handoff-policy.mjs"),
    ) as typeof import("./render-schema-handoff-policy.mjs");
    const canonical = requireFixtureModule(
      join(lib, "canonical-prisma-migration-catalog.mjs"),
    ) as typeof import("./canonical-prisma-migration-catalog.mjs");
    return {
      migrations,
      read: policy.readRenderSchemaHandoffCatalog,
      canonical,
    };
  }

  it("reads joined184 SQL then exact webhook183 and joined182 from the same source", async () => {
    const fixture = await checkout(undefined, true, true, true, true, true);
    expect(readdirSync(fixture.migrations)).toHaveLength(184);
    expect(fixture.read()).toEqual(catalog);
    const sql = join(
      fixture.migrations,
      repositoryWebhookAuthorityMigrationName,
      "migration.sql",
    );
    const original = readFileSync(sql);
    writeFileSync(
      sql,
      Buffer.concat([
        original,
        Buffer.from("\n-- altered webhook authority\n"),
      ]),
    );
    expect(() => fixture.read()).toThrow("checkout_extension");
    writeFileSync(sql, original);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, gitlabProductConsentName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(183);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, repositoryWebhookAuthorityMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(182);
    expect(fixture.read()).toEqual(catalog);
  });

  it("reads exact GitLab183 source before preserving the joined182 predecessor", async () => {
    const fixture = await checkout(undefined, true, true, true, true);
    expect(readdirSync(fixture.migrations)).toHaveLength(183);
    expect(fixture.read()).toEqual(catalog);
    const sql = join(
      fixture.migrations,
      gitlabProductConsentName,
      "migration.sql",
    );
    const original = readFileSync(sql);
    writeFileSync(
      sql,
      Buffer.concat([original, Buffer.from("\n-- altered product consent\n")]),
    );
    expect(() => fixture.read()).toThrow("checkout_extension");
    writeFileSync(sql, original);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, gitlabProductConsentName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(182);
    expect(fixture.read()).toEqual(catalog);
  });

  it("reads the exact joined182 SQL checkout and both complete reviewed projections", async () => {
    const fixture = await checkout(undefined, true, true, true);
    const inventory = readdirSync(fixture.migrations).sort();
    expect(inventory).toHaveLength(182);
    expect(inventory).toEqual(fixture.canonical.canonicalPrismaMigrationNames);
    expect(fixture.read()).toEqual(catalog);
    for (const name of runtimeAuthorityMigrationNames)
      rmSync(join(fixture.migrations, name), { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(180);
    expect(fixture.read()).toEqual(catalog);

    const incoming = await checkout(undefined, true, true, true);
    for (const name of [
      ...identityCheckoutMigrationNames,
      gitlabInstanceExpansionName,
      centralLifecycleInboxName,
    ])
      rmSync(join(incoming.migrations, name), { recursive: true });
    expect(readdirSync(incoming.migrations)).toHaveLength(178);
    expect(incoming.read()).toEqual(catalog);
    rmSync(join(incoming.migrations, installationAuthorityMigrationName), {
      recursive: true,
    });
    expect(readdirSync(incoming.migrations)).toHaveLength(177);
    expect(incoming.read()).toEqual(catalog);
  });

  it("checks every joined182 SQL tail before any historical projection", async () => {
    const fixture = await checkout(undefined, true, true, true);
    for (const name of joinedCheckoutMigrationNames) {
      const sql = join(fixture.migrations, name, "migration.sql");
      const original = readFileSync(sql);
      writeFileSync(
        sql,
        Buffer.concat([original, Buffer.from("\n-- changed joined tail\n")]),
      );
      expect(() => fixture.read()).toThrow("checkout_extension");
      rmSync(sql);
      expect(() => fixture.read()).toThrow("checkout_inventory");
      writeFileSync(sql, original);
      expect(fixture.read()).toEqual(catalog);
    }
    rmSync(join(fixture.migrations, gitlabInstanceExpansionName), {
      recursive: true,
    });
    expect(() => fixture.read()).toThrow("checkout_extension");
  });

  it("reads lifecycle checkout180 then exact179 and178 from actual SQL", async () => {
    const fixture = await checkout(undefined, true, true);
    expect(readdirSync(fixture.migrations)).toHaveLength(180);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, centralLifecycleInboxName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(179);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, gitlabInstanceExpansionName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(178);
    expect(fixture.read()).toEqual(catalog);
  });

  it("checks lifecycle SQL bytes and the full namespace predecessor before projection", async () => {
    const fixture = await checkout(undefined, true, true);
    const sql = join(
      fixture.migrations,
      centralLifecycleInboxName,
      "migration.sql",
    );
    const original = readFileSync(sql);
    writeFileSync(
      sql,
      Buffer.concat([original, Buffer.from("\n-- changed lifecycle\n")]),
    );
    expect(() => fixture.read()).toThrow("checkout_extension");
    writeFileSync(sql, original);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, gitlabInstanceExpansionName), {
      recursive: true,
    });
    expect(() => fixture.read()).toThrow("checkout_extension");
  });

  it("reads namespace checkout179 and its unchanged Identity178 predecessor from real SQL", async () => {
    const fixture = await checkout(undefined, true);
    expect(readdirSync(fixture.migrations)).toHaveLength(179);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, gitlabInstanceExpansionName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(178);
    expect(fixture.read()).toEqual(catalog);
  });

  it("rejects changed or missing namespace SQL before accepting historical projections", async () => {
    const fixture = await checkout(undefined, true);
    const sql = join(
      fixture.migrations,
      gitlabInstanceExpansionName,
      "migration.sql",
    );
    const original = readFileSync(sql);
    writeFileSync(
      sql,
      Buffer.concat([original, Buffer.from("\n-- changed namespace\n")]),
    );
    expect(() => fixture.read()).toThrow("checkout_extension");
    rmSync(sql);
    expect(() => fixture.read()).toThrow("checkout_inventory");
    writeFileSync(sql, original);
    expect(fixture.read()).toEqual(catalog);
  });

  it("reads standalone native retry checkout171 as identical frozen92 rows", async () => {
    const fixture = await checkout();
    for (const name of [
      ...identityCheckoutMigrationNames,
      ...applicationTailMigrationNames.filter(
        (name) => name !== nativeRetryMigrationName,
      ),
    ])
      rmSync(join(fixture.migrations, name), { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(171);
    expect(fixture.read()).toEqual(catalog);
  });

  it("reads standalone index checkout172 as identical frozen92 rows", async () => {
    const fixture = await checkout();
    for (const name of [
      ...identityCheckoutMigrationNames,
      nativeRetryMigrationName,
      ...webhookDeliveryMigrationNames,
      webhookReceiptOrderMigrationName,
    ])
      rmSync(join(fixture.migrations, name), { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(172);
    expect(fixture.read()).toEqual(catalog);
  });

  it("reads standalone webhook checkout173 as identical frozen92 rows", async () => {
    const fixture = await checkout();
    for (const name of [
      ...identityCheckoutMigrationNames,
      nativeRetryMigrationName,
      ...readScalingMigrationNames,
    ])
      rmSync(join(fixture.migrations, name), { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(173);
    expect(fixture.read()).toEqual(catalog);
  });

  it("reads historical identity checkout175 and its exact checkout173 predecessor", async () => {
    const fixture = await checkout();
    for (const name of [nativeRetryMigrationName, ...readScalingMigrationNames])
      rmSync(join(fixture.migrations, name), { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(175);
    expect(fixture.read()).toEqual(catalog);
    for (const name of identityCheckoutMigrationNames)
      rmSync(join(fixture.migrations, name), { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(173);
    expect(fixture.read()).toEqual(catalog);
  });

  it("reads merged checkout178 and every previous checkout as identical frozen92 rows", async () => {
    const fixture = await checkout();
    const inventory = readdirSync(fixture.migrations).sort();
    expect(inventory).toEqual(fixture.canonical.canonicalPrismaMigrationNames);
    expect(inventory).toHaveLength(178);
    expect(fixture.read()).toEqual(catalog);
    for (const name of identityCheckoutMigrationNames)
      rmSync(join(fixture.migrations, name), { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(176);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, nativeRetryMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(175);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, webhookReceiptOrderMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(174);
    expect(fixture.read()).toEqual(catalog);
    for (const name of readScalingMigrationNames)
      rmSync(join(fixture.migrations, name), { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(172);
    expect(fixture.read()).toEqual(catalog);
    for (const name of webhookDeliveryMigrationNames)
      rmSync(join(fixture.migrations, name), { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(170);
    expect(fixture.read()).toEqual(catalog);
    const nativeDirectory = join(
      fixture.migrations,
      nativeConnectionMigrationName,
    );
    const nativeSql = readFileSync(join(nativeDirectory, "migration.sql"));
    rmSync(nativeDirectory, { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(169);
    expect(fixture.read()).toEqual(catalog);
    mkdirSync(nativeDirectory);
    writeFileSync(join(nativeDirectory, "migration.sql"), nativeSql);
    for (const name of reliabilityMigrationNames)
      rmSync(join(fixture.migrations, name), { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(166);
    expect(fixture.read()).toEqual(catalog);
    rmSync(nativeDirectory, { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(165);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, credentialImportMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(164);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, reviewerPlanV2MigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(163);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, providerQuotaMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(162);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, claudeApiKeyMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(161);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, verifiedReplyMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(160);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, usageMemberReportIndexName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(159);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, unifiedModelDispatchMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(158);
    expect(fixture.read()).toEqual(catalog);
    rmSync(
      join(
        fixture.migrations,
        renderConversationalMemoryCheckoutExtension[0]!.migrationName,
      ),
      { recursive: true },
    );
    expect(() => fixture.read()).toThrow("checkout_extension");
    rmSync(
      join(
        fixture.migrations,
        renderConversationalMemoryCheckoutExtension[1]!.migrationName,
      ),
      { recursive: true },
    );
    expect(readdirSync(fixture.migrations)).toHaveLength(156);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, gatewayAllocationsMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(155);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, reviewHistoryMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(154);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, skillsCatalogMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(153);
    expect(fixture.read()).toEqual(catalog);
    for (const row of renderMemoryKnowledgeCheckoutExtension)
      rmSync(join(fixture.migrations, row.migrationName), { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(151);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, repositorySecretProfilesMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(150);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, lifecycleVerificationMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(
      join(fixture.migrations, reviewSkillsMutationIdentityMigrationName),
      { recursive: true },
    );
    expect(fixture.read()).toEqual(catalog);
    rmSync(
      join(fixture.migrations, reviewConfigurationProjectionMigrationName),
      { recursive: true },
    );
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, workspaceProviderProfilesMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(146);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, statisticsMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(145);
    expect(fixture.read()).toEqual(catalog);
    for (const row of renderReviewSkillsCheckoutExtension)
      rmSync(join(fixture.migrations, row.migrationName), { recursive: true });
    expect(readdirSync(fixture.migrations)).toHaveLength(143);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, workspaceDraftReviewMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, optionalReasoningMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, memoryProjectionMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, oauthMethodMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, contextToolsMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, prDescriptionMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, usageMigrationName), { recursive: true });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, accountLifecycleMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, checkoutLockMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, ocrProviderMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, identityBindMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, policyMigrationName), { recursive: true });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, unenteredClaimMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, personalCanonicalMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, policyMigrationName), {
      recursive: true,
      force: true,
    });
    rmSync(join(fixture.migrations, personalSnapshotMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, ownerDeletionMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(127);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, accountAdmissionMigrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, mimoAuthMigrationName), {
      recursive: true,
    });
    expect(() => fixture.read()).toThrow("checkout_extension");
    writeFileSync(
      join(fixture.migrations, migration119.migrationName, "migration.sql"),
      historicalMigration119Sql,
    );
    expect(readdirSync(fixture.migrations)).toHaveLength(125);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, reconnectMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(124);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, providerKeyMigrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(123);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, "000124_personal_account_operations"), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(122);
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, "000123_personal_workspace_identity"), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(121);
    expect(fixture.read()).toEqual(catalog);
    rmSync(
      join(fixture.migrations, "000122_review_configuration_operation_receipt"),
      {
        recursive: true,
      },
    );
    expect(readdirSync(fixture.migrations)).toHaveLength(120);
    expect(fixture.read()).toEqual(catalog);
    rmSync(
      join(fixture.migrations, "000121_review_run_gateway_execution_binding"),
      {
        recursive: true,
      },
    );
    rmSync(join(fixture.migrations, migration120.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, migration119.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, migration118.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, migration117.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, migration116.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, migration115.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, migration114.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, migration113.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, migration112.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, migration111.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, migration110.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, migration109.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    rmSync(join(fixture.migrations, migration108.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(catalog);
    const actual = fixture.read();
    expect(actual).toEqual(catalog);
    expect(Object.isFrozen(actual)).toBe(true);
    expect(actual.every(Object.isFrozen)).toBe(true);
    rmSync(join(fixture.migrations, migration107.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(actual);
    rmSync(join(fixture.migrations, migration106.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(actual);
    rmSync(join(fixture.migrations, migration105.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(actual);
    rmSync(join(fixture.migrations, migration104.migrationName), {
      recursive: true,
    });
    expect(fixture.read()).toEqual(actual);
    rmSync(join(fixture.migrations, migration103.migrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(101);
    expect(fixture.read()).toEqual(actual);
    rmSync(join(fixture.migrations, migration102.migrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(100);
    expect(fixture.read()).toEqual(actual);
    rmSync(join(fixture.migrations, migration101.migrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(99);
    expect(fixture.read()).toEqual(actual);
    rmSync(join(fixture.migrations, migration100.migrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(98);
    expect(fixture.read()).toEqual(actual);
    rmSync(join(fixture.migrations, migration099.migrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(97);
    expect(fixture.read()).toEqual(actual);
    rmSync(join(fixture.migrations, migration098.migrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(96);
    expect(fixture.read()).toEqual(actual);
    rmSync(join(fixture.migrations, migration96.migrationName), {
      recursive: true,
    });
    expect(readdirSync(fixture.migrations)).toHaveLength(95);
    expect(fixture.read()).toEqual(actual);
    const bytes = extension.map((row) =>
      readFileSync(
        join(fixture.migrations, row.migrationName, "migration.sql"),
      ),
    );
    for (const bits of [1, 2, 3, 4, 5, 6]) {
      for (const [index, row] of extension.entries()) {
        const path = join(fixture.migrations, row.migrationName);
        rmSync(path, { recursive: true, force: true });
        if (bits & (1 << index)) {
          mkdirSync(path);
          writeFileSync(join(path, "migration.sql"), bytes[index]!);
        }
      }
      expect(() => fixture.read()).toThrow("checkout_extension");
    }
    for (const row of extension)
      rmSync(join(fixture.migrations, row.migrationName), {
        recursive: true,
        force: true,
      });
    expect(readdirSync(fixture.migrations)).toHaveLength(92);
    expect(fixture.read()).toEqual(actual);
  });

  it("admits only complete extension sets from actual filesystem bytes", async () => {
    const fixture = await checkout(119);
    const tail = [
      ...extension,
      migration96,
      migration098,
      migration099,
      migration100,
      migration101,
      migration102,
      migration103,
      migration104,
      migration105,
      migration106,
      migration107,
      migration108,
      migration109,
      migration110,
      migration111,
      migration112,
      migration113,
      migration114,
      migration115,
      migration116,
      migration117,
      migration118,
      migration119,
      migration120,
    ];
    const bytes = tail.map((row) =>
      readFileSync(
        join(fixture.migrations, row.migrationName, "migration.sql"),
      ),
    );
    const accepted = Array.from({ length: tail.length - 1 }, (_, index) =>
      index === 0 ? 0 : 2 ** (index + 2) - 1,
    );
    const fullMask = (1 << tail.length) - 1;
    const masks = [
      ...accepted,
      ...tail.map((_, index) => fullMask ^ (1 << index)),
      5,
      42,
      1025,
    ];
    for (const bits of new Set(masks)) {
      for (const [index, row] of tail.entries()) {
        const directory = join(fixture.migrations, row.migrationName);
        rmSync(directory, { recursive: true, force: true });
        if (bits & (1 << index)) {
          mkdirSync(directory);
          writeFileSync(join(directory, "migration.sql"), bytes[index]!);
        }
      }
      if (accepted.includes(bits)) expect(fixture.read()).toEqual(catalog);
      else expect(() => fixture.read()).toThrow();
    }
  }, 120_000);

  it.each([
    "000000_unknown",
    "000050_unknown",
    "000097_unknown",
    "000099_unknown",
    "000100_unknown",
    "000101_unknown",
    "999999_unknown",
    ".hidden",
    "README",
    "000090-UPPER",
    "000090_bad-name",
  ])(
    "rejects directory %s even after the shared scanner has cached names",
    async (name) => {
      const fixture = await checkout();
      const path = join(fixture.migrations, name);
      mkdirSync(path);
      writeFileSync(join(path, "migration.sql"), "SELECT 1;\n");
      expect(fixture.canonical.canonicalPrismaMigrationNames).not.toContain(
        name,
      );
      expect(() => fixture.read()).toThrow("render_schema_handoff_rejected:");
    },
  );

  it("rejects non-directory inventory entries, replacements and symlinks", async () => {
    const fixture = await checkout();
    const extra = join(fixture.migrations, "README");
    writeFileSync(extra, "unexpected");
    expect(() => fixture.read()).toThrow("checkout_inventory");
    rmSync(extra);
    const original = join(fixture.migrations, catalog[0]!.migrationName);
    const replacement = join(fixture.migrations, "000000_unknown");
    renameSync(original, replacement);
    expect(() => fixture.read()).toThrow();
    renameSync(replacement, original);
    const sql = join(original, "migration.sql");
    const outside = join(fixture.migrations, "..", "saved.sql");
    renameSync(sql, outside);
    symlinkSync(outside, sql);
    expect(() => fixture.read()).toThrow("checkout_inventory");
  });

  it("rejects changed or missing SQL and missing directories across the real inventory", async () => {
    const fixture = await checkout();
    for (const name of readdirSync(fixture.migrations).sort()) {
      const directory = join(fixture.migrations, name);
      const sql = join(directory, "migration.sql");
      const bytes = readFileSync(sql);
      writeFileSync(sql, Buffer.concat([bytes, Buffer.from("\n-- drift\n")]));
      expect(() => fixture.read()).toThrow();
      rmSync(sql);
      expect(() => fixture.read()).toThrow("checkout_inventory");
      rmSync(directory, { recursive: true });
      // A missing predecessor fails while later tails remain. Removing only
      // their explicit names must still restore the unchanged historical gate.
      if (
        name === usageMemberReportIndexName ||
        name === credentialImportMigrationName ||
        name === nativeConnectionMigrationName
      ) {
        expect(() => fixture.read()).toThrow("checkout_extension");
        const extensions = [
          ...identityCheckoutMigrationNames,
          ...applicationTailMigrationNames,
          ...(name === nativeConnectionMigrationName
            ? []
            : [nativeConnectionMigrationName, ...reliabilityMigrationNames]),
          ...(name === usageMemberReportIndexName
            ? [
                credentialImportMigrationName,
                reviewerPlanV2MigrationName,
                providerQuotaMigrationName,
                claudeApiKeyMigrationName,
                verifiedReplyMigrationName,
              ]
            : []),
        ];
        const saved = extensions.map((migrationName) => {
          const extensionDirectory = join(fixture.migrations, migrationName);
          const extensionBytes = readFileSync(
            join(extensionDirectory, "migration.sql"),
          );
          rmSync(extensionDirectory, { recursive: true });
          return { extensionDirectory, extensionBytes };
        });
        expect(fixture.read()).toEqual(catalog);
        for (const { extensionDirectory, extensionBytes } of saved) {
          mkdirSync(extensionDirectory);
          writeFileSync(
            join(extensionDirectory, "migration.sql"),
            extensionBytes,
          );
        }
      } else if (
        name === nativeRetryMigrationName ||
        name === webhookReceiptOrderMigrationName
      ) {
        // Identity checkout178 binds the complete reviewed predecessor.
        expect(() => fixture.read()).toThrow("checkout_extension");
        const identityRows = identityCheckoutMigrationNames.map(
          (migrationName) => {
            const path = join(fixture.migrations, migrationName);
            const bytes = readFileSync(join(path, "migration.sql"));
            rmSync(path, { recursive: true });
            return { path, bytes };
          },
        );
        // Without identity, either main optional tail retains its prior admission.
        expect(fixture.read()).toEqual(catalog);
        for (const { path, bytes } of identityRows) {
          mkdirSync(path);
          writeFileSync(join(path, "migration.sql"), bytes);
        }
      } else expect(() => fixture.read()).toThrow();
      mkdirSync(directory);
      writeFileSync(sql, bytes);
    }
    expect(fixture.read()).toEqual(catalog);
  });
});

const ledger = (count: number = contract.baselineCount) =>
  catalog.slice(0, count).map((row) => ({
    ...row,
    finished: true,
    rolledBack: false,
    appliedStepsCount: 1,
    hasLogs: false,
  }));
const principals = ["reviewrouter", "reviewrouter_release_schema_owner"];
const defaultRow = () => ({
  oid: "12345",
  owner: "reviewrouter",
  schema: "*",
  objectType: "r",
  entries: [
    {
      grantee: "reviewrouter",
      grantor: "reviewrouter",
      privilege: "SELECT",
      grantable: false,
    },
  ],
});
const assertDefaults = (rows: unknown) =>
  assertEmptyApplicableRenderDefaultAcl({ version: 1, rows }, principals);

describe("managed schema handoff immutable source and history boundary", () => {
  it("binds all 92 source checksums and the exact 89-row prefix", () => {
    expect(catalog).toHaveLength(92);
    expect(catalog.slice(89)).toEqual(contract.pending);
    expect(contract.sourceCommit).toBe(
      "42134d9b8c263915340f910786b6826824bf30b5",
    );
    expect(Object.isFrozen(contract)).toBe(true);
    expect(Object.isFrozen(contract.pending[0])).toBe(true);
    expect(Object.isFrozen(catalog[0])).toBe(true);
    expect(() => assertRenderSchemaHandoffCatalog(catalog)).not.toThrow();
  });

  it("accepts complete unordered history without mutating the observation", () => {
    for (const phase of ["baseline", "target"]) {
      const rows = ledger(phase === "baseline" ? 89 : 92).reverse();
      const before = structuredClone(rows);
      expect(() =>
        assertRenderSchemaHandoffLedger(catalog, rows, phase),
      ).not.toThrow();
      expect(rows).toEqual(before);
    }
  });

  it.each([0, 88, 89, 90, 91])(
    "rejects source checksum drift at entry %s even with matching observed history",
    (index) => {
      const changed = catalog.map((row) => ({ ...row }));
      changed[index]!.checksum = "a".repeat(64);
      expect(() => assertRenderSchemaHandoffCatalog(changed)).toThrow(
        "migration_catalog",
      );
      expect(() =>
        assertRenderSchemaHandoffLedger(changed, ledger(), "baseline"),
      ).toThrow("migration_catalog");
    },
  );

  it("rejects duplicate, reordered, truncated, or extended source catalogs", () => {
    for (const changed of [
      [catalog[0], ...catalog.slice(0, -1)],
      [...catalog].reverse(),
      catalog.slice(1),
      [...catalog, catalog[91]],
      null,
      [],
    ])
      expect(() => assertRenderSchemaHandoffCatalog(changed)).toThrow(
        "migration_catalog",
      );
  });

  it.each(["finished", "rolledBack", "appliedStepsCount", "hasLogs"])(
    "rejects ambiguous history field %s",
    (field) => {
      const rows = ledger();
      const values = {
        finished: false,
        rolledBack: true,
        appliedStepsCount: 0,
        hasLogs: true,
      };
      Object.assign(rows[10]!, {
        [field]: values[field as keyof typeof values],
      });
      expect(() =>
        assertRenderSchemaHandoffLedger(catalog, rows, "baseline"),
      ).toThrow("ledger_prefix");
    },
  );

  it("rejects failed duplicates instead of filtering them away", () => {
    const rows = ledger();
    rows.push({ ...rows[0]!, finished: false, rolledBack: true });
    expect(() =>
      assertRenderSchemaHandoffLedger(catalog, rows, "baseline"),
    ).toThrow("ledger_count");
    rows.pop();
    rows[1] = { ...rows[0]! };
    expect(() =>
      assertRenderSchemaHandoffLedger(catalog, rows, "baseline"),
    ).toThrow("ledger_prefix");
  });

  it("never admits partial 87-89 application as either terminal phase", () => {
    for (const count of [88, 90, 91])
      for (const phase of ["baseline", "target"])
        expect(() =>
          assertRenderSchemaHandoffLedger(catalog, ledger(count), phase),
        ).toThrow();
    expect(() =>
      assertRenderSchemaHandoffLedger(catalog, ledger(), "anything"),
    ).toThrow("ledger_phase");
  });
});

describe("empty applicable pg_default_acl is distinct from unknown state", () => {
  it("accepts an observed empty catalog", () => {
    expect(() => assertDefaults([])).not.toThrow();
  });

  it.each([undefined, null, {}, { version: 1 }, { version: 2, rows: [] }])(
    "rejects missing or unsupported observation %#",
    (observation) => {
      expect(() =>
        assertEmptyApplicableRenderDefaultAcl(observation, principals),
      ).toThrow("default_acl_unknown");
    },
  );

  it("requires a nonempty and unambiguous separately reviewed principal set", () => {
    for (const names of [[], [""], ["reviewrouter", "reviewrouter"], null])
      expect(() =>
        assertEmptyApplicableRenderDefaultAcl({ version: 1, rows: [] }, names),
      ).toThrow("default_acl_unknown");
  });

  it("rejects a present empty ACL override", () => {
    expect(() => assertDefaults([{ ...defaultRow(), entries: [] }])).toThrow(
      "default_acl_policy",
    );
  });

  it("retains unrelated resolved defaults without treating them as applicable", () => {
    const row = defaultRow();
    row.schema = "unrelated";
    expect(() => assertDefaults([row])).not.toThrow();
    row.schema = "public";
    row.owner = "unrelated";
    row.entries = [];
    expect(() => assertDefaults([row])).not.toThrow();
  });

  it.each(["grantee", "grantor"])(
    "includes applicable privileges through %s even for another owner",
    (field) => {
      const row = defaultRow();
      row.owner = "unrelated";
      row.entries[0]!.grantee = "unrelated";
      row.entries[0]!.grantor = "unrelated";
      Object.assign(row.entries[0]!, { [field]: "reviewrouter" });
      expect(() => assertDefaults([row])).toThrow("default_acl_policy");
    },
  );

  it("includes PUBLIC grants and grant options", () => {
    const row = defaultRow();
    row.owner = "unrelated";
    row.entries[0] = {
      grantee: "PUBLIC",
      grantor: "unrelated",
      privilege: "EXECUTE",
      grantable: true,
    };
    expect(() => assertDefaults([row])).toThrow("default_acl_policy");
  });

  it.each(["owner", "schema", "objectType", "entries"])(
    "rejects unresolved %s even on an otherwise irrelevant row",
    (field) => {
      const row = { ...defaultRow(), schema: "unrelated", [field]: null };
      expect(() => assertDefaults([row])).toThrow("default_acl_unresolved");
    },
  );

  it.each(["grantee", "grantor", "privilege", "grantable"])(
    "rejects unresolved ACL entry %s",
    (field) => {
      const row = defaultRow();
      Object.assign(row.entries[0]!, { [field]: null });
      expect(() => assertDefaults([row])).toThrow("default_acl_unresolved");
    },
  );

  it("rejects duplicate catalog row identity", () => {
    const row = { ...defaultRow(), schema: "unrelated" };
    expect(() => assertDefaults([row, row])).toThrow("default_acl_unresolved");
  });
});
