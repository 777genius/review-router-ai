import { describe, expect, it } from "vitest";
import { describeSourceFacts } from "./account-source-summary";

describe("SCM provider contract golden", () => {
  it("keeps account source facts identical per provider", () => {
    const now = new Date("2027-01-02T12:00:00.000Z");
    expect(
      describeSourceFacts(
        {
          provider: "github",
          repositories: 3,
          installations: 1,
          needingAttention: 0,
          lastSyncedAt: new Date("2027-01-02T11:30:00.000Z"),
        },
        now,
      ),
    ).toMatchInlineSnapshot(`"3 repositories · Synced 30 minutes ago"`);
    expect(
      describeSourceFacts(
        {
          provider: "gitlab",
          repositories: 1,
          installations: 1,
          needingAttention: 1,
          lastSyncedAt: new Date("2027-01-01T12:00:00.000Z"),
        },
        now,
      ),
    ).toMatchInlineSnapshot(
      `"1 repository · Synced 1 day ago · 1 connection needs attention"`,
    );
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
    ).toMatchInlineSnapshot(`"No repositories connected"`);
  });
});
