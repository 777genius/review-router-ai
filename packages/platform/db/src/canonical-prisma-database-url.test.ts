import { describe, expect, it } from "vitest";
import { canonicalPrismaDatabaseUrl } from "./canonical-prisma-database-url.js";

describe("canonical Prisma migration connection", () => {
  it("preserves the admitted connection and leaves its source URL unchanged", () => {
    const original = new URL(
      "postgresql://owner:encoded%3Apassword@db.invalid:5433/app?sslmode=verify-full&application_name=migration",
    );
    const before = original.toString();
    const canonical = new URL(canonicalPrismaDatabaseUrl(original));

    expect(canonical.searchParams.get("options")).toBe("-c timezone=UTC");
    canonical.searchParams.delete("options");
    expect(canonical.toString()).toBe(before);
    expect(original.toString()).toBe(before);
  });

  it("keeps existing startup settings while making UTC the final timezone", () => {
    const original = new URL("postgresql://owner@db.invalid/app");
    original.searchParams.set(
      "options",
      "-c statement_timeout=30000 -c timezone=Europe/Chisinau",
    );

    const canonical = new URL(canonicalPrismaDatabaseUrl(original.toString()));

    expect(canonical.searchParams.get("options")).toBe(
      "-c statement_timeout=30000 -c timezone=Europe/Chisinau -c timezone=UTC",
    );
  });
});
