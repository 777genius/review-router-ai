import { describe, expect, it } from "vitest";
import {
  generateSealedSecretKey,
  openSealedSecret,
  sealSecret,
} from "./sealed-secret";

describe("sealed secrets", () => {
  it("round trips only with the same key and bound context", async () => {
    const key = generateSealedSecretKey();
    const associatedData = "project-123/account-57/token-81";
    const sealed = await sealSecret({
      key,
      plaintext: "synthetic-secret",
      associatedData,
    });
    expect(JSON.stringify(sealed)).not.toContain("synthetic-secret");
    await expect(
      openSealedSecret({ key, sealed, associatedData }),
    ).resolves.toBe("synthetic-secret");
    await expect(
      openSealedSecret({ key, sealed, associatedData: "another-project" }),
    ).rejects.toThrow("sealed_secret_invalid");
    await expect(
      openSealedSecret({
        key: generateSealedSecretKey(),
        sealed,
        associatedData,
      }),
    ).rejects.toThrow("sealed_secret_invalid");
    expect(
      (await sealSecret({ key, plaintext: "synthetic-secret", associatedData }))
        .iv,
    ).not.toBe(sealed.iv);
  });

  it("rejects malformed or noncanonical keys and truncated ciphertext", async () => {
    const key = generateSealedSecretKey();
    const sealed = await sealSecret({
      key,
      plaintext: "synthetic-secret",
      associatedData: "context",
    });
    await expect(
      openSealedSecret({ key: `${key}=`, sealed, associatedData: "context" }),
    ).rejects.toThrow("sealed_secret_invalid");
    await expect(
      openSealedSecret({
        key,
        sealed: { ...sealed, ciphertext: "AA" },
        associatedData: "context",
      }),
    ).rejects.toThrow("sealed_secret_invalid");
  });
});
