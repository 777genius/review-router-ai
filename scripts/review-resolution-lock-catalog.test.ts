import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  partitionRenderSchemaHandoffCheckout,
  readRenderManagedCheckoutInventory,
} from "./lib/render-schema-handoff-policy.mjs";

describe("review resolution lock migration catalog", () => {
  it("accepts the exact extension and its predecessor but rejects altered bytes", () => {
    const checkout = readRenderManagedCheckoutInventory().filter(
      (row) =>
        row.migrationName.slice(0, 6) <= "000178" &&
        row.migrationName !== "000173_review_scheduling_pause" &&
        row.migrationName !== "000174_central_owner_adoption" &&
        row.migrationName !== "000175_gitlab_inventory_apply" &&
        row.migrationName !== "000176_gitlab_account_connection" &&
        row.migrationName !== "000177_gitlab_setup_consent" &&
        row.migrationName !== "000178_gitlab_publisher_rotation",
    );
    expect(checkout).toHaveLength(182);
    expect(() => partitionRenderSchemaHandoffCheckout(checkout)).not.toThrow();
    // Preserve the installation-authority predecessor proof within the joined checkout.
    const webhookCatalog = checkout.filter(
      (row) =>
        ![
          "000169_central_identity_sessions",
          "000170_github_connection_consent",
          "000172_central_identity_lifecycle_inbox",
        ].includes(row.migrationName),
    );
    expect(webhookCatalog).toHaveLength(179);
    const extensions = [
      "000169_review_resolution_repository_lock",
      "000170_installation_runtime_authority",
      "000171_repository_webhook_mutation_authority",
    ];
    expect(
      webhookCatalog.slice(-extensions.length).map((row) => row.migrationName),
    ).toEqual(extensions);
    for (let index = 0; index < extensions.length; index += 1) {
      const prefix = webhookCatalog.slice(
        0,
        webhookCatalog.length - extensions.length + index + 1,
      );
      expect(() => partitionRenderSchemaHandoffCheckout(prefix)).not.toThrow();
      const altered = prefix.map((row, rowIndex) =>
        rowIndex === prefix.length - 1
          ? { ...row, checksum: "0".repeat(64) }
          : row,
      );
      expect(() => partitionRenderSchemaHandoffCheckout(altered)).toThrow(
        "checkout_extension",
      );
    }
    expect(() =>
      partitionRenderSchemaHandoffCheckout(
        webhookCatalog.filter(
          (row) =>
            row.migrationName !== "000170_installation_runtime_authority",
        ),
      ),
    ).toThrow("checkout_extension");
    const catalog = webhookCatalog.filter(
      (row) =>
        row.migrationName !== "000171_repository_webhook_mutation_authority",
    );
    expect(catalog).toHaveLength(178);
    expect(catalog.at(-1)?.migrationName).toBe(
      "000170_installation_runtime_authority",
    );
    expect(() => partitionRenderSchemaHandoffCheckout(catalog)).not.toThrow();
    expect(() =>
      partitionRenderSchemaHandoffCheckout(catalog.slice(0, -1)),
    ).not.toThrow();
    const altered = catalog.map((row, index) =>
      index === catalog.length - 1 ? { ...row, checksum: "0".repeat(64) } : row,
    );
    expect(() => partitionRenderSchemaHandoffCheckout(altered)).toThrow(
      "checkout_extension",
    );
  });
  it("binds both installation helpers to the application's global scope fence", () => {
    const guard = readFileSync(
      "packages/platform/db/src/current-scope-guards.ts",
      "utf8",
    );
    const namespace = guard.match(
      /CURRENT_SCOPE_GUARD_NAMESPACE = "([^"]+)"/u,
    )?.[1];
    expect(namespace).toBeDefined();
    const identity = createHash("sha256")
      .update(`${namespace}\0global`)
      .digest("hex");
    const migration = readFileSync(
      "packages/platform/db/prisma/migrations/000170_installation_runtime_authority/migration.sql",
      "utf8",
    );
    expect(migration.split(identity)).toHaveLength(3);
  });
});
