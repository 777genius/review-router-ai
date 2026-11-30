import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readRenderHistorical96CheckoutInventory } from "./render-historical96-checkout.mjs";
import {
  partitionRenderSchemaHandoffCheckout,
  readRenderManagedCheckoutInventory,
} from "./render-schema-handoff-policy.mjs";

vi.mock("./render-schema-handoff-policy.mjs", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./render-schema-handoff-policy.mjs")>();
  return {
    ...actual,
    readRenderManagedCheckoutInventory: vi.fn(
      actual.readRenderManagedCheckoutInventory,
    ),
  };
});
const reader = vi.mocked(readRenderManagedCheckoutInventory);
// Preserve old immutable-prefix fixtures through 000124 explicitly.
// The complete current checkout is exercised separately.
const gitlabInstanceExpansionName = "000171_gitlab_identity_instance_expand";
const centralLifecycleInboxName = "000172_central_identity_lifecycle_inbox";
const gitlabProductConsentName = "000173_gitlab_product_consent";
const repositoryWebhookAuthorityMigrationName =
  "000171_repository_webhook_mutation_authority";
const runtimeAuthorityMigrationNames = [
  "000169_review_resolution_repository_lock",
  "000170_installation_runtime_authority",
];
const joinedCurrent = readRenderManagedCheckoutInventory();
const productFull = joinedCurrent.filter(
  (row) => row.migrationName !== repositoryWebhookAuthorityMigrationName,
);
const webhookFull = joinedCurrent.filter(
  (row) => row.migrationName !== gitlabProductConsentName,
);
const joinedFull = productFull.filter(
  (row) => row.migrationName !== gitlabProductConsentName,
);
const lifecycleFull = joinedFull.filter(
  (row) => !runtimeAuthorityMigrationNames.includes(row.migrationName),
);
const namespaceFull = lifecycleFull.filter(
  (row) => row.migrationName !== centralLifecycleInboxName,
);
// Existing cases keep the exact qualified178 predecessor, including its negatives.
const currentFull = namespaceFull.filter(
  (row) => row.migrationName !== gitlabInstanceExpansionName,
);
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
const identityCheckoutMigrationNames = [
  "000169_central_identity_sessions",
  "000170_github_connection_consent",
];
const incomingMainFull = joinedFull.filter(
  (row) =>
    !identityCheckoutMigrationNames.includes(row.migrationName) &&
    row.migrationName !== gitlabInstanceExpansionName &&
    row.migrationName !== centralLifecycleInboxName,
);
const incomingWebhookMain179 = webhookFull.filter(
  (row) =>
    !identityCheckoutMigrationNames.includes(row.migrationName) &&
    row.migrationName !== gitlabInstanceExpansionName &&
    row.migrationName !== centralLifecycleInboxName,
);
const incomingWebhookHistoricalMain176 = incomingWebhookMain179.filter(
  (row) =>
    row.migrationName !== nativeRetryMigrationName &&
    !readScalingMigrationNames.includes(row.migrationName),
);
const incomingHistoricalMain175 = incomingMainFull.filter(
  (row) =>
    row.migrationName !== nativeRetryMigrationName &&
    !readScalingMigrationNames.includes(row.migrationName),
);
const joinedCheckoutMigrationNames = [
  ...identityCheckoutMigrationNames,
  ...runtimeAuthorityMigrationNames,
  gitlabInstanceExpansionName,
  centralLifecycleInboxName,
].sort();
const mainFull = currentFull.filter(
  (row) => !identityCheckoutMigrationNames.includes(row.migrationName),
);
const historicalIdentity175 = currentFull.filter(
  (row) =>
    row.migrationName !== nativeRetryMigrationName &&
    !readScalingMigrationNames.includes(row.migrationName),
);
const checkout173 = historicalIdentity175.slice(0, -2);
const checkout172 = checkout173.slice(0, -1);
const checkout175 = mainFull.filter(
  (row) => row.migrationName !== nativeRetryMigrationName,
);
const checkout174 = checkout175.filter(
  (row) => row.migrationName !== webhookReceiptOrderMigrationName,
);
const predecessorFull = checkout174.filter(
  (row) => !applicationTailMigrationNames.includes(row.migrationName),
);
const previousFull = predecessorFull.filter(
  (row) =>
    row.migrationName !== "000155_usage_member_report_index" &&
    row.migrationName !== "000157_claude_code_api_key_secret" &&
    row.migrationName !== "000158_review_run_allocation_provider_quota" &&
    row.migrationName !== "000159_producer_reviewer_plan_v2" &&
    row.migrationName !== "000160_personal_credential_import_method" &&
    row.migrationName !== "000161_github_authorization_revision" &&
    row.migrationName !== "000161_native_connection_intent" &&
    row.migrationName !== "000162_inventory_ruleset_revisions" &&
    row.migrationName !== "000163_usage_retention_index" &&
    row.migrationName !== "000164_ruleset_create_uncertainty" &&
    row.migrationName !== "000156_verified_thread_reply",
);
const full = previousFull
  .filter(
    (row) =>
      row.migrationName !== "000110_provider_api_key_workspace_management" &&
      row.migrationName !== "000125_hosted_codex_device_reconnect" &&
      row.migrationName !== "000126_review_configuration_mimo_auth_kind" &&
      row.migrationName !== "000127_owner_workspace_deletion" &&
      row.migrationName !== "000128_account_admission_row_lock" &&
      row.migrationName !== "000129_personal_run_snapshot_v2" &&
      row.migrationName !== "000130_personal_canonical_operations" &&
      row.migrationName !== "000131_personal_canonical_unentered_claim" &&
      row.migrationName !== "000132_review_policy_schema_v3" &&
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
      row.migrationName !== "000134_account_lifecycle" &&
      row.migrationName !== "000134_review_provider_kind_v2_ocr" &&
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
const historical = full.slice(0, 96);
const checkout97 = full.slice(0, 97);
const checkout98 = full.slice(0, 98);
const checkout99 = full.slice(0, 99);
const checkout105 = full.slice(0, 105);
const checkout106 = full.slice(0, 106);
const checkout107 = full.slice(0, 107);
const checkout108 = full.slice(0, 108);
const checkout109 = full.slice(0, 109);
const manifest = (rows: typeof full) =>
  `sha256:${createHash("sha256")
    .update(rows.map((row) => `${row.migrationName}:${row.checksum}`).join(","))
    .digest("hex")}`;
beforeEach(() => reader.mockReturnValue(currentFull));
afterEach(() => reader.mockReset());

describe("trusted historical96 checkout reader", () => {
  it("validates checkout179 and runtime predecessors before retaining historical96", () => {
    expect(incomingWebhookMain179).toHaveLength(179);
    expect(incomingWebhookHistoricalMain176).toHaveLength(176);
    for (const current of [
      incomingWebhookMain179,
      incomingWebhookHistoricalMain176,
    ]) {
      for (const removed of [0, 1, 2, 3]) {
        reader.mockReturnValueOnce(current.slice(0, current.length - removed));
        expect(readRenderHistorical96CheckoutInventory()).toEqual(historical);
      }
      for (const migrationName of [
        "000169_review_resolution_repository_lock",
        "000170_installation_runtime_authority",
        "000171_repository_webhook_mutation_authority",
      ]) {
        reader.mockReturnValueOnce(
          current.map((row) =>
            row.migrationName === migrationName
              ? { ...row, checksum: "0".repeat(64) }
              : row,
          ),
        );
        expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
          "render_schema_handoff_rejected:checkout_extension",
        );
      }
    }
  });

  it.each([
    { name: "joined184", rows: joinedCurrent, count: 184 },
    { name: "webhook183", rows: webhookFull, count: 183 },
    { name: "gitlab183", rows: productFull, count: 183 },
    { name: "joined182", rows: joinedFull, count: 182 },
    { name: "main178", rows: incomingMainFull, count: 178 },
    { name: "main177", rows: incomingMainFull.slice(0, -1), count: 177 },
    { name: "main175", rows: incomingHistoricalMain175, count: 175 },
    {
      name: "main174",
      rows: incomingHistoricalMain175.slice(0, -1),
      count: 174,
    },
  ])(
    "validates $name before returning the unchanged frozen historical96",
    ({ name, rows, count }) => {
      expect(rows).toHaveLength(count);
      if (count === 184)
        expect(rows.slice(-8).map((row) => row.migrationName)).toEqual(
          [
            ...joinedCheckoutMigrationNames,
            repositoryWebhookAuthorityMigrationName,
            gitlabProductConsentName,
          ].sort(),
        );
      else if (name === "webhook183")
        expect(rows.slice(-7).map((row) => row.migrationName)).toEqual(
          [
            ...joinedCheckoutMigrationNames,
            repositoryWebhookAuthorityMigrationName,
          ].sort(),
        );
      else if (count === 183)
        expect(rows.slice(-7).map((row) => row.migrationName)).toEqual([
          ...joinedCheckoutMigrationNames,
          gitlabProductConsentName,
        ]);
      else if (count === 182)
        expect(rows.slice(-6).map((row) => row.migrationName)).toEqual(
          joinedCheckoutMigrationNames,
        );
      else if (count === 178 || count === 175)
        expect(rows.slice(-2).map((row) => row.migrationName)).toEqual(
          runtimeAuthorityMigrationNames,
        );
      else
        expect(rows.at(-1)?.migrationName).toBe(
          runtimeAuthorityMigrationNames[0],
        );
      reader.mockReturnValueOnce(rows);
      const result = readRenderHistorical96CheckoutInventory();
      expect(result).toEqual(historical);
      expect(result).toHaveLength(96);
      expect(manifest(result)).toBe(
        "sha256:5faad7059a2f57055086dd1571e87706c261a486e8952334401f1d91cc41c97b",
      );
      expect(Object.isFrozen(result)).toBe(true);
      expect(result.every(Object.isFrozen)).toBe(true);
    },
  );

  it("rejects an altered or unknown GitLab product tail before historical projection", () => {
    const last = productFull.at(-1);
    if (!last) throw new Error("product checkout is empty");
    for (const rows of [
      [...productFull.slice(0, -1), { ...last, checksum: "0".repeat(64) }],
      [
        ...productFull.slice(0, -1),
        { ...last, migrationName: gitlabProductConsentName + "_unknown" },
      ],
    ]) {
      reader.mockReturnValueOnce(rows);
      expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
        "checkout_extension",
      );
    }
  });

  it.each(joinedCheckoutMigrationNames)(
    "refuses altered or incomplete joined182 migration %s before returning historical96",
    (migrationName) => {
      for (const rows of [
        joinedFull.map((row) =>
          row.migrationName === migrationName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
        joinedFull.map((row) =>
          row.migrationName === migrationName
            ? { ...row, migrationName: row.migrationName + "_unknown" }
            : row,
        ),
      ]) {
        reader.mockReturnValueOnce(rows);
        expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
          "render_schema_handoff_rejected:checkout_extension",
        );
      }
      reader.mockReturnValueOnce(
        joinedFull.filter((row) => row.migrationName !== migrationName),
      );
      expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
        "render_historical96_checkout_rejected:count",
      );
    },
  );

  it("rejects reordered, duplicated and unknown joined182 tails before historical filtering", () => {
    const first = joinedFull.at(-6);
    const second = joinedFull.at(-5);
    const last = joinedFull.at(-1);
    if (!first || !second || !last) throw new Error("joined checkout is empty");
    for (const rows of [
      [...joinedFull.slice(0, -6), second, first, ...joinedFull.slice(-4)],
      [...joinedFull, last],
    ]) {
      reader.mockReturnValueOnce(rows);
      expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
        "render_historical96_checkout_rejected:order",
      );
    }
    reader.mockReturnValueOnce([
      ...joinedFull,
      { migrationName: "000173_unknown", checksum: "0".repeat(64) },
    ]);
    expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
      "render_schema_handoff_rejected:checkout_extension",
    );
  });

  it("accepts exact lifecycle checkout180 without changing frozen historical96", () => {
    expect(lifecycleFull).toHaveLength(180);
    expect(lifecycleFull.slice(0, -1)).toEqual(namespaceFull);
    expect(lifecycleFull.at(-1)).toEqual({
      migrationName: centralLifecycleInboxName,
      checksum:
        "3dec8270d46d6bbb2cda45d1499031393fc12409ffee630209109eb56ccb9113",
    });
    reader.mockReturnValueOnce(lifecycleFull);
    const result = readRenderHistorical96CheckoutInventory();
    expect(result).toEqual(historical);
    expect(manifest(result)).toBe(
      "sha256:5faad7059a2f57055086dd1571e87706c261a486e8952334401f1d91cc41c97b",
    );
    expect(Object.isFrozen(result)).toBe(true);
    expect(result.every(Object.isFrozen)).toBe(true);
  });

  it("rejects changed lifecycle SQL, reordered tails and unsupported predecessors", () => {
    const tail = lifecycleFull.at(-1);
    const namespace = lifecycleFull.at(-2);
    if (!tail || !namespace) throw new Error("lifecycle checkout is empty");
    for (const candidate of [
      {
        rows: lifecycleFull.map((row) =>
          row.migrationName === centralLifecycleInboxName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
        reason: "render_schema_handoff_rejected:checkout_extension",
      },
      {
        rows: [...currentFull, tail],
        reason: "render_schema_handoff_rejected:checkout_extension",
      },
      {
        rows: [...historicalIdentity175, tail],
        reason: "render_schema_handoff_rejected:checkout_extension",
      },
      {
        rows: [...lifecycleFull.slice(0, -2), tail, namespace],
        reason: "render_historical96_checkout_rejected:order",
      },
      {
        rows: [
          ...lifecycleFull,
          { migrationName: "000173_unknown", checksum: "0".repeat(64) },
        ],
        reason: "render_historical96_checkout_rejected:count",
      },
    ]) {
      reader.mockReturnValueOnce(candidate.rows);
      expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
        candidate.reason,
      );
    }
  });

  it.each([
    gitlabInstanceExpansionName,
    ...identityCheckoutMigrationNames,
    ...applicationTailMigrationNames,
  ])(
    "rejects lifecycle checkout180 with missing predecessor %s",
    (migrationName) => {
      reader.mockReturnValueOnce(
        lifecycleFull.filter((row) => row.migrationName !== migrationName),
      );
      expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
        "render_schema_handoff_rejected:checkout_extension",
      );
    },
  );

  it("accepts exact namespace checkout179 without changing the frozen96 manifest", () => {
    expect(namespaceFull).toHaveLength(179);
    expect(namespaceFull.slice(0, -1)).toEqual(currentFull);
    reader.mockReturnValueOnce(namespaceFull);
    const result = readRenderHistorical96CheckoutInventory();
    expect(result).toEqual(historical);
    expect(manifest(result)).toBe(
      "sha256:5faad7059a2f57055086dd1571e87706c261a486e8952334401f1d91cc41c97b",
    );
    expect(Object.isFrozen(result)).toBe(true);
    expect(result.every(Object.isFrozen)).toBe(true);
  });

  it("rejects changed namespace SQL and an unsupported historical predecessor", () => {
    const namespace = namespaceFull.at(-1);
    if (!namespace) throw new Error("namespace checkout is empty");
    for (const candidate of [
      namespaceFull.map((row) =>
        row.migrationName === gitlabInstanceExpansionName
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      ),
      [...historicalIdentity175, namespace],
    ]) {
      reader.mockReturnValueOnce(candidate);
      expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
        "render_schema_handoff_rejected:checkout_extension",
      );
    }
  });

  it.each([
    ...applicationTailMigrationNames,
    ...identityCheckoutMigrationNames,
  ])(
    "rejects namespace checkout179 with missing predecessor %s",
    (migrationName) => {
      reader.mockReturnValueOnce(
        namespaceFull.filter((row) => row.migrationName !== migrationName),
      );
      expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
        "render_schema_handoff_rejected:checkout_extension",
      );
    },
  );

  it("rejects an unknown migration after namespace checkout179", () => {
    reader.mockReturnValueOnce([
      ...namespaceFull,
      { migrationName: "000172_unknown", checksum: "0".repeat(64) },
    ]);
    expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
      "render_schema_handoff_rejected:checkout_extension",
    );
  });

  it("validates the full123 source and returns only the exact immutable historical96", () => {
    expect(full).toHaveLength(123);
    expect(full[122]).toEqual({
      migrationName: "000124_personal_account_operations",
      checksum:
        "2ffa20a0d21182bad0dfdce6653bc09b436cd72ab6335ac8065a17462bd3c6a1",
    });
    expect(manifest(full)).toBe(
      "sha256:f26da08b44ad6830f4486f93ed33979acda7b5669a8550601c34dbf9c0322443",
    );
    expect(full[121]).toEqual({
      migrationName: "000123_personal_workspace_identity",
      checksum:
        "b459bbb36015e16656fa20d5712b14fa19a87a415b801e0e8ea641e9020f19f6",
    });
    expect(full[120]).toEqual({
      migrationName: "000122_review_configuration_operation_receipt",
      checksum:
        "89f9f4eadeb88733adddb051bca5e50bdc86bbb06e45905d3bdf18eedbd1386e",
    });
    expect(full[119]?.migrationName).toBe(
      "000121_review_run_gateway_execution_binding",
    );
    expect(manifest(full.slice(0, 122))).toBe(
      "sha256:5629630be035cbf1677692e840bc07c7292729bfb5bfc0c242f38179f3230df4",
    );
    expect(manifest(full.slice(0, 121))).toBe(
      "sha256:858537d185e32ef6258ddf674b5a201e6cc0c4e44fa948a18af23d6dd55905ec",
    );
    expect(manifest(full.slice(0, 120))).toBe(
      "sha256:5f01c4416620cf984ffa5fee8dbb26bcf171ae3a89ec4e4b8615e4c7c8461c64",
    );
    expect(full[118]?.migrationName).toBe("000120_review_run_runtime_snapshot");
    expect(full[117]?.migrationName).toBe(
      "000119_review_configuration_gateway_binding",
    );
    expect(full[116]?.migrationName).toBe("000118_workspace_binding_fences");
    expect(full[115]?.migrationName).toBe("000117_provider_accounts");
    expect(full[114]?.migrationName).toBe(
      "000116_hosted_codex_relay_admission_utc",
    );
    expect(full[113]?.migrationName).toBe(
      "000115_sdk_growth_v3_approved_manifest",
    );
    expect(full[112]?.migrationName).toBe("000114_sdk_growth_v3_tool_artifact");
    expect(full[111]?.migrationName).toBe("000113_sdk_growth_approval_ledger");
    expect(full[110]?.migrationName).toBe(
      "000112_sdk_growth_operator_credential",
    );
    expect(full[109]?.migrationName).toBe("000111_sdk_growth_source_binding");
    expect(full[108]?.migrationName).toBe(
      "000110_historical_unknown_scope_barrier",
    );
    expect(full[107]?.migrationName).toBe(
      "000109_sdk_growth_verifier_assignment_lock",
    );
    expect(full[106]?.migrationName).toBe(
      "000108_sdk_growth_verifier_assignment",
    );
    expect(full[105]?.migrationName).toBe(
      "000107_hosted_v4_relay_turn_contract",
    );
    expect(full[104]?.migrationName).toBe(
      "000106_sdk_growth_finalized_report_logical_identity",
    );
    expect(full[103]?.migrationName).toBe(
      "000105_sdk_growth_publication_effect",
    );
    expect(full[102]?.migrationName).toBe(
      "000104_hosted_pool_request_scoped_failover",
    );
    expect(full[101]?.migrationName).toBe(
      "000103_sdk_growth_authority_custody",
    );
    expect(full[100]?.migrationName).toBe(
      "000102_sdk_growth_current_authority",
    );
    expect(full[99]?.migrationName).toBe("000101_sdk_growth_authority");
    expect(full[98]?.migrationName).toBe("000100_hosted_codex_device_login");
    expect(full[97]?.migrationName).toBe("000099_certified_fork_proof_facts");
    expect(full[96]?.migrationName).toBe(
      "000098_certified_fork_effect_archive",
    );
    expect(currentFull).toHaveLength(178);
    expect(currentFull.slice(-2).map((row) => row.migrationName)).toEqual(
      identityCheckoutMigrationNames,
    );
    expect(historicalIdentity175).toHaveLength(175);
    expect(checkout173).toHaveLength(173);
    expect(checkout173.at(-1)?.migrationName).toBe(
      webhookReceiptOrderMigrationName,
    );
    expect(checkout172).toHaveLength(172);
    expect(mainFull).toHaveLength(176);
    expect(checkout175).toHaveLength(175);
    expect(checkout174).toHaveLength(174);
    expect(mainFull.slice(-6).map((row) => row.migrationName)).toEqual(
      applicationTailMigrationNames,
    );
    const result = readRenderHistorical96CheckoutInventory();
    expect(result).toEqual(historical);
    expect(result).toHaveLength(96);
    expect(
      result.some(
        (row) => row.migrationName === "000155_usage_member_report_index",
      ),
    ).toBe(false);
    expect(manifest(result)).toBe(
      "sha256:5faad7059a2f57055086dd1571e87706c261a486e8952334401f1d91cc41c97b",
    );
    expect(Object.isFrozen(result)).toBe(true);
    expect(result.every(Object.isFrozen)).toBe(true);
    expect(readRenderManagedCheckoutInventory()).toEqual(currentFull);
    expect(reader).toHaveBeenCalledWith();
    reader.mockReturnValue([
      ...currentFull,
      { migrationName: "000171_unknown", checksum: "0".repeat(64) },
    ]);
    expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
      "render_schema_handoff_rejected:checkout_extension",
    );
  });

  it.each([
    ...applicationTailMigrationNames,
    ...identityCheckoutMigrationNames,
  ])(
    "rejects altered checkout-only migration %s before returning historical96",
    (migrationName) => {
      reader.mockReturnValueOnce(
        currentFull.map((row) =>
          row.migrationName === migrationName
            ? { ...row, checksum: "0".repeat(64) }
            : row,
        ),
      );
      expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
        "render_schema_handoff_rejected:checkout_extension",
      );
    },
  );

  it.each([...readScalingMigrationNames, ...webhookDeliveryMigrationNames])(
    "rejects partial checkout176 after removing %s",
    (migrationName) => {
      reader.mockReturnValueOnce(
        mainFull.filter((row) => row.migrationName !== migrationName),
      );
      expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
        "render_schema_handoff_rejected:checkout_extension",
      );
    },
  );

  it.each([
    ...applicationTailMigrationNames,
    ...identityCheckoutMigrationNames,
  ])("rejects partial checkout178 after removing %s", (migrationName) => {
    reader.mockReturnValueOnce(
      currentFull.filter((row) => row.migrationName !== migrationName),
    );
    // The valid main177 profile shares this count; the full owner still refuses
    // every incomplete Identity predecessor before historical filtering.
    expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
      "render_schema_handoff_rejected:checkout_extension",
    );
  });

  it("rejects receipt-order indexes without the complete webhook group", () => {
    reader.mockReturnValueOnce(
      mainFull.filter(
        (row) => !webhookDeliveryMigrationNames.includes(row.migrationName),
      ),
    );
    expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
      "render_schema_handoff_rejected:checkout_extension",
    );
  });

  it.each([
    { checkout: currentFull },
    { checkout: historicalIdentity175 },
    { checkout: checkout173 },
    { checkout: checkout172 },
    ...[0, 1, 10, 11, 20, 21, 30, 31, 52, 53, 62, 63].map((mask) => ({
      checkout: mainFull.filter((row) => {
        const index = applicationTailMigrationNames.indexOf(row.migrationName);
        return index < 0 || (mask & (1 << index)) !== 0;
      }),
    })),
    {
      checkout: predecessorFull.filter(
        (row) => row.migrationName !== "000161_native_connection_intent",
      ),
    },
    {
      checkout: predecessorFull.filter(
        (row) =>
          row.migrationName !== "000161_github_authorization_revision" &&
          row.migrationName !== "000162_inventory_ruleset_revisions" &&
          row.migrationName !== "000163_usage_retention_index" &&
          row.migrationName !== "000164_ruleset_create_uncertainty",
      ),
    },
    { checkout: previousFull },
    {
      checkout: previousFull.filter(
        (row) => row.migrationName !== "000154_unified_model_dispatch",
      ),
    },
    {
      checkout: previousFull.filter(
        (row) =>
          row.migrationName !== "000152_memory_automatic_source" &&
          row.migrationName !== "000153_conversation_processing",
      ),
    },
    {
      checkout: previousFull.filter(
        (row) =>
          row.migrationName !== "000154_unified_model_dispatch" &&
          row.migrationName !== "000152_review_run_gateway_allocations" &&
          row.migrationName !== "000152_memory_automatic_source" &&
          row.migrationName !== "000153_conversation_processing",
      ),
    },
    {
      checkout: previousFull.filter(
        (row) =>
          row.migrationName !== "000131_personal_canonical_unentered_claim" &&
          row.migrationName !== "000132_review_policy_schema_v3" &&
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
          row.migrationName !== "000134_account_lifecycle" &&
          row.migrationName !== "000134_review_provider_kind_v2_ocr" &&
          row.migrationName !== "000133_allow_first_time_scm_identity_bind",
      ),
    },
    {
      checkout: previousFull.filter(
        (row) =>
          row.migrationName !== "000130_personal_canonical_operations" &&
          row.migrationName !== "000131_personal_canonical_unentered_claim" &&
          row.migrationName !== "000132_review_policy_schema_v3" &&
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
          row.migrationName !== "000134_account_lifecycle" &&
          row.migrationName !== "000134_review_provider_kind_v2_ocr" &&
          row.migrationName !== "000133_allow_first_time_scm_identity_bind",
      ),
    },
    { checkout: historical },
    { checkout: checkout97 },
    { checkout: checkout98 },
    { checkout: checkout99 },
    { checkout: checkout105 },
    { checkout: checkout106 },
    { checkout: checkout107 },
    { checkout: checkout108 },
    { checkout: checkout109 },
    { checkout: full.slice(0, 110) },
    { checkout: full.slice(0, 111) },
    { checkout: full.slice(0, 112) },
    { checkout: full.slice(0, 113) },
    { checkout: full.slice(0, 114) },
    { checkout: full.slice(0, 115) },
    { checkout: full.slice(0, 116) },
    { checkout: full.slice(0, 117) },
    { checkout: full.slice(0, 118) },
    { checkout: full.slice(0, 119) },
    { checkout: full.slice(0, 120) },
    { checkout: full.slice(0, 121) },
    { checkout: full.slice(0, 122) },
    { checkout: full },
  ])(
    "accepts a complete validated checkout through corrected126 (%#)",
    ({ checkout }) => {
      reader.mockImplementationOnce(() => {
        partitionRenderSchemaHandoffCheckout(checkout);
        return checkout;
      });
      expect(readRenderHistorical96CheckoutInventory()).toEqual(historical);
    },
  );

  it.each([92, 95])("rejects a validated %i checkout", (count) => {
    reader.mockImplementationOnce(() => {
      const rows = historical.slice(0, count);
      partitionRenderSchemaHandoffCheckout(rows);
      return rows;
    });
    expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
      "render_historical96_checkout_rejected:count",
    );
  });

  it.each([
    ["missing historical entry", historical.slice(1)],
    ["duplicate", [...historical.slice(0, 95), historical[0]!]],
    ["reordered", [...historical].reverse()],
    [
      "unexpected extension",
      [...historical, { ...full[96]!, migrationName: "000099_unknown" }],
    ],
    ["duplicate extension", [...full, full[96]!]],
    [
      "sorted duplicate extension",
      [...full.slice(0, 97), full[96]!, ...full.slice(97)],
    ],
    [
      "reordered checkout-only extensions",
      [...full.slice(0, -2), full.at(-1)!, full.at(-2)!],
    ],
    [
      "relabelled 123",
      [
        ...full.slice(0, 121),
        { ...full[121]!, migrationName: "000123_relabelled" },
      ],
    ],
    [
      "relabelled 122",
      [
        ...full.slice(0, 120),
        { ...full[120]!, migrationName: "000122_relabelled" },
      ],
    ],
    [
      "relabelled 110",
      [
        ...full.slice(0, 108),
        { ...full[108]!, migrationName: "000110_relabelled" },
      ],
    ],
    [
      "unknown future extension",
      [...full, { migrationName: "000114_unknown", checksum: "a".repeat(64) }],
    ],
    [
      "future replacement",
      [...full.slice(0, 99), { ...full[99]!, migrationName: "000102_unknown" }],
    ],
    [
      "omitted SQL106 with an unclassified current-tail replacement",
      [
        ...full.slice(0, 104),
        { ...full[104]!, migrationName: "000107_unknown" },
      ],
    ],
    [
      "digest drift",
      historical.map((row, index) =>
        index === 0 ? { ...row, checksum: "a".repeat(64) } : row,
      ),
    ],
  ])(
    "fails closed for %s even if upstream admission regresses",
    (_name, rows) => {
      reader.mockReturnValueOnce(rows);
      expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
        "render_historical96_checkout_rejected:",
      );
    },
  );

  it.each([
    96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111,
    112, 113, 114, 115, 116, 117, 118, 119, 120,
  ])(
    "does not hide a rejected checkout-only SQL checksum at %i",
    (extensionIndex) => {
      reader.mockImplementationOnce(() => {
        const drifted = full.map((row, index) =>
          index === extensionIndex ? { ...row, checksum: "a".repeat(64) } : row,
        );
        partitionRenderSchemaHandoffCheckout(drifted);
        return drifted;
      });
      expect(() => readRenderHistorical96CheckoutInventory()).toThrow(
        "render_schema_handoff_rejected:checkout_extension",
      );
    },
  );
});
