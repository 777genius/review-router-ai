import { describe, expect, it } from "vitest";
import {
  partitionRenderSchemaHandoffCheckout,
  readRenderManagedCheckoutInventory,
} from "./lib/render-schema-handoff-policy.mjs";

describe("review resolution lock migration catalog", () => {
  it("accepts the exact extension and its predecessor but rejects altered bytes", () => {
    const catalog = readRenderManagedCheckoutInventory();
    expect(catalog.at(-1)?.migrationName).toBe(
      "000169_review_resolution_repository_lock",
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
});
