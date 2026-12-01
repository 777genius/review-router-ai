import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  partitionRenderSchemaHandoffCheckout,
  readRenderManagedCheckoutInventory,
} from "./lib/render-schema-handoff-policy.mjs";

describe("review resolution lock migration catalog", () => {
  it("accepts the exact extension and its predecessor but rejects altered bytes", () => {
    const catalog = readRenderManagedCheckoutInventory();
    const extensions = [
      "000169_review_resolution_repository_lock",
      "000170_installation_runtime_authority",
      "000171_repository_webhook_mutation_authority",
      "000172_pr_monitor_revision_index",
    ];
    expect(
      catalog.slice(-extensions.length).map((row) => row.migrationName),
    ).toEqual(extensions);
    for (let index = 0; index < extensions.length; index += 1) {
      const prefix = catalog.slice(
        0,
        catalog.length - extensions.length + index + 1,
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
        catalog.filter(
          (row) =>
            row.migrationName !== "000170_installation_runtime_authority",
        ),
      ),
    ).toThrow("checkout_extension");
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
