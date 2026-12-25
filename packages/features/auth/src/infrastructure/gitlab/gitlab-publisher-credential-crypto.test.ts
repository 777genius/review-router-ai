import { describe, expect, it } from "vitest";
import {
  decryptGitLabPublisherCredential,
  encryptGitLabPublisherCredential,
} from "./gitlab-publisher-credential-crypto";

const env = {
  REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY:
    "synthetic-encryption-secret-at-least-32-bytes",
};
const identity = {
  provisioningId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
  projectId: "123",
  accountId: "57",
  tokenId: "88",
  expiresAt: new Date("2027-01-01T00:00:00Z"),
};

describe("GitLab project publisher credential envelope", () => {
  it("encrypts the bot token and binds every provider identity and expiration", () => {
    const ciphertext = encryptGitLabPublisherCredential(
      identity,
      "synthetic-bot-token",
      env,
    );
    expect(ciphertext).not.toContain("synthetic-bot-token");
    expect(decryptGitLabPublisherCredential(identity, ciphertext, env)).toBe(
      "synthetic-bot-token",
    );
    for (const changed of [
      { ...identity, provisioningId: "247f7ae7-4166-4244-9dcc-3306d1e77f76" },
      { ...identity, projectId: "124" },
      { ...identity, accountId: "58" },
      { ...identity, tokenId: "89" },
      { ...identity, expiresAt: new Date("2027-01-02T00:00:00Z") },
    ])
      expect(() =>
        decryptGitLabPublisherCredential(changed, ciphertext, env),
      ).toThrow("gitlab_publisher_credential_invalid");
    expect(() =>
      decryptGitLabPublisherCredential(identity, ciphertext, {
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY:
          "different-synthetic-encryption-secret-over-32",
      }),
    ).toThrow("gitlab_publisher_credential_invalid");
  });
});
