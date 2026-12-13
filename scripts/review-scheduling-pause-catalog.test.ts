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
const adoptionMigrationName = "000174_central_owner_adoption";
const adoptionChecksum =
  "dea326091377235c7289ceb7aa58cff8e2f437f3555b1cf771994f2f0112154a";
const gitLabInventoryMigrationName = "000175_gitlab_inventory_apply";
const gitLabInventoryChecksum =
  "f2f8f42db6304dff0995243391c814b11a8ad96aff35a3d1dbef881a95726990";
describe("review scheduling pause, central adoption and GitLab inventory migration classification", () => {
  it("admits exact application-only SQL while retaining predecessor and frozen execution catalogs", () => {
    const current = readRenderManagedCheckoutInventory();
    expect(current).toHaveLength(185);
    expect(current.at(-1)).toEqual({
      migrationName: gitLabInventoryMigrationName,
      checksum: gitLabInventoryChecksum,
    });
    const adoption = current.slice(0, -1);
    expect(adoption).toHaveLength(184);
    expect(adoption.at(-1)).toEqual({
      migrationName: adoptionMigrationName,
      checksum: adoptionChecksum,
    });
    const pause = adoption.slice(0, -1);
    expect(pause).toHaveLength(183);
    expect(pause.at(-1)).toEqual({ migrationName, checksum });
    const predecessor = pause.slice(0, -1);
    expect(predecessor).toHaveLength(182);
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(
      partitionRenderSchemaHandoffCheckout(adoption),
    );
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(
      partitionRenderSchemaHandoffCheckout(pause),
    );
    expect(partitionRenderSchemaHandoffCheckout(current)).toEqual(
      partitionRenderSchemaHandoffCheckout(predecessor),
    );
    const historical = readRenderHistorical96CheckoutInventory();
    expect(historical).toHaveLength(96);
    expect(
      historical.some((row) =>
        [
          migrationName,
          adoptionMigrationName,
          gitLabInventoryMigrationName,
        ].includes(row.migrationName),
      ),
    ).toBe(false);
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
    ).toEqual(
      expect.arrayContaining([
        migrationName,
        adoptionMigrationName,
        gitLabInventoryMigrationName,
      ]),
    );
  });
  it("rejects altered bytes, incomplete predecessors and unreviewed successors", () => {
    const current = readRenderManagedCheckoutInventory();
    const altered = current.map((row) =>
      row.migrationName === migrationName
        ? { ...row, checksum: "0".repeat(64) }
        : row,
    );
    const alteredAdoption = current.map((row) =>
      row.migrationName === adoptionMigrationName
        ? { ...row, checksum: "0".repeat(64) }
        : row,
    );
    const alteredGitLabInventory = current.map((row) =>
      row.migrationName === gitLabInventoryMigrationName
        ? { ...row, checksum: "0".repeat(64) }
        : row,
    );
    const incomplete = current.filter(
      (row) => row.migrationName !== "000172_central_identity_lifecycle_inbox",
    );
    const unknown = [
      ...current,
      { migrationName: "000176_unreviewed_change", checksum: "0".repeat(64) },
    ];
    for (const candidate of [
      altered,
      alteredAdoption,
      alteredGitLabInventory,
      incomplete,
      unknown,
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(candidate)).toThrow(
        "checkout_extension",
      );
  });
});
