import { describe, expect, it } from "vitest";
import {
  centralAccountNotLinkedError,
  readCentralSignInState,
} from "./central-sign-in-state";

const intent = "ab".repeat(32);
const read = (query: Partial<Parameters<typeof readCentralSignInState>[0]>) =>
  readCentralSignInState({
    error: null,
    adoption: null,
    adoptionIntent: null,
    adoptionEnabled: true,
    ...query,
  });

describe("readCentralSignInState", () => {
  it("offers only the ordinary sign-in by default and after other failures", () => {
    expect(read({})).toEqual({ kind: "sign-in" });
    expect(read({ error: "" })).toEqual({ kind: "sign-in" });
    expect(read({ error: "OAuthCallback" })).toEqual({
      kind: "sign-in",
      notice: "failed",
    });
  });

  it("offers the link or new-account choice only for an unlinked account or a failed link", () => {
    expect(read({ error: centralAccountNotLinkedError })).toEqual({
      kind: "choose-account",
    });
    expect(read({ adoption: "unavailable" })).toEqual({
      kind: "choose-account",
      notice: "link-failed",
    });
    expect(read({ adoption: "restart" })).toEqual({
      kind: "choose-account",
      notice: "link-expired",
    });
  });

  it("finishes a link only with an enabled adoption and an exact intent digest", () => {
    expect(read({ adoption: "ready", adoptionIntent: intent })).toEqual({
      kind: "finish-link",
      adoptionIntent: intent,
    });
    for (const rejected of [
      { adoptionIntent: null },
      { adoptionIntent: intent.toUpperCase() },
      { adoptionIntent: intent + "0" },
      { adoptionIntent: intent, adoptionEnabled: false },
    ])
      expect(read({ adoption: "ready", ...rejected }).kind).toBe("sign-in");
  });
});
