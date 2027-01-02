import { describe, expect, it } from "vitest";
import { accountSections, resolveAccountSection } from "./account-sections";
import { describeAccountSourceStatus } from "./account-source-status";

describe("account sections", () => {
  it("offers sign-in settings only when an Identity manages sign-in", () => {
    expect(
      accountSections({ identityManaged: true }).map((item) => item.section),
    ).toEqual(["account", "security", "repositories"]);
    expect(
      accountSections({ identityManaged: false }).map((item) => item.section),
    ).toEqual(["account", "repositories"]);
  });

  it("maps a path to its section and falls back to the account overview", () => {
    expect(resolveAccountSection("/account/security")).toBe("security");
    expect(resolveAccountSection("/account/repositories")).toBe("repositories");
    expect(resolveAccountSection("/account")).toBe("account");
  });
});

describe("account source status", () => {
  const facts = {
    provider: "github",
    repositories: 2,
    installations: 1,
    needingAttention: 0,
    lastSyncedAt: null,
  } as const;

  it("asks for attention before it reports a source as connected", () => {
    expect(describeAccountSourceStatus(facts, "reconnect-required").label).toBe(
      "Needs attention",
    );
    expect(
      describeAccountSourceStatus(
        { ...facts, needingAttention: 1 },
        "connected",
      ).label,
    ).toBe("Needs attention");
    expect(describeAccountSourceStatus(facts, "connected").label).toBe(
      "Connected",
    );
  });

  it("asks for personal permission when only the GitHub App is installed", () => {
    expect(describeAccountSourceStatus(facts, "missing")).toEqual({
      tone: "warning",
      label: "Needs attention",
    });
    expect(
      describeAccountSourceStatus({ ...facts, installations: 0 }, "missing")
        .label,
    ).toBe("Not connected");
  });

  it("does not apply the GitHub consent to GitLab", () => {
    expect(
      describeAccountSourceStatus({ ...facts, provider: "gitlab" }, "missing")
        .label,
    ).toBe("Connected");
    expect(
      describeAccountSourceStatus(
        { ...facts, provider: "gitlab", installations: 0 },
        "conflict",
      ).label,
    ).toBe("Not connected");
  });
});
