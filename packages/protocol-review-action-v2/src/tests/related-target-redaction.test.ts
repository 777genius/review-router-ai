import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { redactSensitiveText as generated } from "../generated/review-redaction.js";
import { redactSensitiveText as shared } from "../../../shared/src/review-redaction.js";

describe("pinned related-target redaction", () => {
  it("pins the shared source and its generated representation", () => {
    const digest = (url: URL) =>
      createHash("sha256").update(readFileSync(url)).digest("hex");
    expect(
      digest(
        new URL("../../../shared/src/review-redaction.ts", import.meta.url),
      ),
    ).toBe("24e41bf187efb492fc4507b7acec8f56a441bf3b1c3607059ef2defae414784f");
    expect(
      digest(new URL("../generated/review-redaction.ts", import.meta.url)),
    ).toBe("1fc2df3c3fbb1f1f9e70c2b3e2b52d6f04c6998d9592ad1272d2b961f13e2c81");
    for (const text of [
      "plain text",
      "access_token=" + "x".repeat(24),
      "ghs_" + "x".repeat(20),
    ]) {
      expect(generated(text)).toBe(shared(text));
    }
  });
});
