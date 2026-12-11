import { describe, expect, it } from "vitest";
import { readCentralSignInError } from "./central-sign-in-state";

describe("readCentralSignInError", () => {
  it("shows no notice without an error", () => {
    expect(readCentralSignInError(null)).toBeUndefined();
    expect(readCentralSignInError("")).toBeUndefined();
  });

  it("keeps only the known safe errors and shows any other value as a generic failure", () => {
    for (const known of [
      "SignInFailed",
      "SignInExpired",
      "AccountNotLinked",
      "AccountUnavailable",
    ])
      expect(readCentralSignInError(known)).toBe(known);
    for (const other of ["OAuthCallback", "Configuration", "<script>"])
      expect(readCentralSignInError(other)).toBe("SignInFailed");
  });
});
