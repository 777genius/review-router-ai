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
  "125a9d580ce08bc84b86e4f6145c48afbc84e06df1049c36484bc85234feff2f";
const gitLabAccountConnectionName = "000176_gitlab_account_connection";
const gitLabAccountConnectionChecksum =
  "72f663cd5a0df480bd59a6e47fbe1c8d008c40ade2d47162aa23657665f2062a";
const gitLabSetupName = "000177_gitlab_setup_consent";
const gitLabSetupChecksum =
  "37f414272d48f237b3a184c1ea6ec03573a77a3c165320f5e9f50d63367a5f75";
const gitLabRotationName = "000178_gitlab_publisher_rotation";
const gitLabRotationChecksum =
  "b0c1af39836fa7c4123662c9fa2ceb73682459b2707c7e761c4a52d3b3a6a962";
describe("application migration classification including GitLab account consent", () => {
  it("admits exact application-only SQL while retaining predecessor and frozen execution catalogs", () => {
    const full = readRenderManagedCheckoutInventory();
    expect(full).toHaveLength(208);
    const current = full.filter(
      (row) => row.migrationName.slice(0, 6) <= gitLabRotationName.slice(0, 6),
    );
    expect(current).toHaveLength(188);
    expect(current.at(-1)).toEqual({
      migrationName: gitLabRotationName,
      checksum: gitLabRotationChecksum,
    });
    const setup = current.slice(0, -1);
    expect(setup.at(-1)).toEqual({
      migrationName: gitLabSetupName,
      checksum: gitLabSetupChecksum,
    });
    const account = setup.slice(0, -1);
    expect(account).toHaveLength(186);
    expect(account.at(-1)).toEqual({
      migrationName: gitLabAccountConnectionName,
      checksum: gitLabAccountConnectionChecksum,
    });
    const inventory = account.slice(0, -1);
    expect(inventory).toHaveLength(185);
    expect(inventory.at(-1)).toEqual({
      migrationName: gitLabInventoryMigrationName,
      checksum: gitLabInventoryChecksum,
    });
    const adoption = inventory.slice(0, -1);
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
      partitionRenderSchemaHandoffCheckout(inventory),
    );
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
          gitLabAccountConnectionName,
          gitLabSetupName,
          gitLabRotationName,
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
        full.map((row) => row.migrationName),
      ),
    ).toEqual(
      expect.arrayContaining([
        migrationName,
        adoptionMigrationName,
        gitLabInventoryMigrationName,
        gitLabAccountConnectionName,
        gitLabSetupName,
        gitLabRotationName,
      ]),
    );
  });
  it("rejects altered bytes, incomplete predecessors and unreviewed successors", () => {
    const current = readRenderManagedCheckoutInventory().filter(
      (row) => row.migrationName.slice(0, 6) <= gitLabRotationName.slice(0, 6),
    );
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
    const alteredGitLabAccount = current.map((row) =>
      row.migrationName === gitLabAccountConnectionName
        ? { ...row, checksum: "0".repeat(64) }
        : row,
    );
    const alteredGitLabSetup = current.map((row) =>
      row.migrationName === gitLabSetupName
        ? { ...row, checksum: "0".repeat(64) }
        : row,
    );
    const alteredGitLabRotation = current.map((row) =>
      row.migrationName === gitLabRotationName
        ? { ...row, checksum: "0".repeat(64) }
        : row,
    );
    const incomplete = current.filter(
      (row) => row.migrationName !== "000172_central_identity_lifecycle_inbox",
    );
    const unknown = [
      ...current,
      { migrationName: "000178_unreviewed_change", checksum: "0".repeat(64) },
    ];
    for (const candidate of [
      altered,
      alteredAdoption,
      alteredGitLabInventory,
      alteredGitLabAccount,
      alteredGitLabSetup,
      alteredGitLabRotation,
      incomplete,
      unknown,
    ])
      expect(() => partitionRenderSchemaHandoffCheckout(candidate)).toThrow(
        "checkout_extension",
      );
  });
});
