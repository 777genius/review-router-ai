import { describe, expect, it } from "vitest";
import {
  IdentityIntegrationFailure,
  identityAccountManagementUrl,
} from "../infrastructure/identity/configuration";

describe("identityAccountManagementUrl", () => {
  it("points at the Keycloak account console page of the issuer realm", () => {
    expect(
      identityAccountManagementUrl(
        "https://auth.example.test/realms/identity",
        "linked-accounts",
      ),
    ).toBe(
      "https://auth.example.test/realms/identity/account/account-security/linked-accounts",
    );
  });

  it.each([
    "http://auth.example.test/realms/identity",
    "not a url",
    "https://auth.example.test/",
    "https://auth.example.test/realms/identity/",
    "https://user:secret@auth.example.test/realms/identity",
    "https://auth.example.test/realms/identity?x=1",
  ])("refuses the unsafe issuer %s", (issuer) => {
    expect(() =>
      identityAccountManagementUrl(issuer, "linked-accounts"),
    ).toThrow(IdentityIntegrationFailure);
  });
});
