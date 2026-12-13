import { describe, expect, it } from "vitest";
import { describeSourceFacts, describeSyncAge } from "./account-source-summary";

const now = new Date("2026-12-12T12:00:00Z");

describe("describeSyncAge", () => {
  it.each([
    [null, "Not synced yet"],
    [new Date("2026-12-12T11:59:40Z"), "Synced just now"],
    [new Date("2026-12-12T11:59:00Z"), "Synced 1 minute ago"],
    [new Date("2026-12-12T09:00:00Z"), "Synced 3 hours ago"],
    [new Date("2026-12-10T12:00:00Z"), "Synced 2 days ago"],
  ])("describes %s", (at, text) => {
    expect(describeSyncAge(at, now)).toBe(text);
  });
});

describe("describeSourceFacts", () => {
  it("says nothing is connected when there is nothing", () => {
    expect(
      describeSourceFacts(
        {
          provider: "gitlab",
          repositories: 0,
          installations: 0,
          needingAttention: 0,
          lastSyncedAt: null,
        },
        now,
      ),
    ).toBe("No repositories connected");
  });

  it("reports connections that need attention", () => {
    expect(
      describeSourceFacts(
        {
          provider: "github",
          repositories: 1,
          installations: 2,
          needingAttention: 1,
          lastSyncedAt: new Date("2026-12-12T09:00:00Z"),
        },
        now,
      ),
    ).toBe("1 repository · Synced 3 hours ago · 1 connection needs attention");
  });
});
