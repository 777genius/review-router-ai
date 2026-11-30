import { describe, expect, it } from "vitest";
import { readSessionSourceIdentity } from "./dashboard-session-identity";

const expires = "2026-12-01T00:00:00.000Z";

describe("dashboard native source identity", () => {
  it("preserves the existing native GitHub legacy-session compatibility", () => {
    expect(
      readSessionSourceIdentity({
        expires,
        user: { githubUserId: "123", githubLogin: "github-user" },
      }),
    ).toMatchObject({
      sourceProvider: "github",
      externalUserId: "123",
    });
  });
});
