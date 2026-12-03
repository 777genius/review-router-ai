import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  partitionRenderSchemaHandoffCheckout,
  readRenderManagedCheckoutInventory,
} from "./lib/render-schema-handoff-policy.mjs";
import { readRenderHistorical96CheckoutInventory } from "./lib/render-historical96-checkout.mjs";
import { resolvePreReleaseMigrationExclusions } from "./rehearse-private-pg17-rollout.mjs";
const migrationName = "000173_review_scheduling_pause";
const checksum =
  "c14da3cdd2789809875fde781b89e338825772b9b0728e74ba74cdee8b6d4af5";
describe("review scheduling pause migration classification", () => {
  it("admits exact application-only SQL while retaining predecessor and frozen execution catalogs", () => {
    const current = readRenderManagedCheckoutInventory();
    expect(current).toHaveLength(184);
    expect(current.at(-1)).toEqual({ migrationName, checksum });
    const predecessor = current.slice(0, -1);
    expect(predecessor).toHaveLength(183);
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(
      partitionRenderSchemaHandoffCheckout(predecessor),
    );
    const historical = readRenderHistorical96CheckoutInventory();
    expect(historical).toHaveLength(96);
    expect(historical.some((row) => row.migrationName === migrationName)).toBe(
      false,
    );
    expect(
      createHash("sha256")
        .update(
          historical
            .map((row) => `${row.migrationName}:${row.checksum}`)
            .join(","),
        )
        .digest("hex"),
    ).toBe("5faad7059a2f57055086dd1571e87706c261a486e8952334401f1d91cc41c97b");
    expect(
      resolvePreReleaseMigrationExclusions(
        current.map((row) => row.migrationName),
      ),
    ).toContain(migrationName);
  });
  it("rejects altered bytes, incomplete predecessors and unreviewed successors", () => {
    const current = readRenderManagedCheckoutInventory();
    const altered = current.map((row) =>
      row.migrationName === migrationName
        ? { ...row, checksum: "0".repeat(64) }
        : row,
    );
    const incomplete = current.filter(
      (row) => row.migrationName !== "000172_central_identity_lifecycle_inbox",
    );
    const unknown = [
      ...current,
      { migrationName: "000174_unreviewed_change", checksum: "0".repeat(64) },
    ];
    for (const candidate of [altered, incomplete, unknown])
      expect(() => partitionRenderSchemaHandoffCheckout(candidate)).toThrow(
        "checkout_extension",
      );
  });
});
