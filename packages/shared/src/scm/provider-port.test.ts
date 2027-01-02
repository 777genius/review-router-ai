import { describe, expect, it } from "vitest";
import {
  isScmCapability,
  isScmProviderPort,
  scmCapabilities,
  scmProviderCapabilities,
  type ScmProviderPort,
} from "./provider-port";

describe("ScmProviderPort contract", () => {
  it("describes both known providers with all capabilities", () => {
    for (const provider of ["github", "gitlab"] as const) {
      const capabilities = scmProviderCapabilities[provider];
      expect(Object.keys(capabilities).sort()).toEqual(
        [...scmCapabilities].sort(),
      );
      for (const value of Object.values(capabilities))
        expect(typeof value).toBe("boolean");
    }
  });

  it("accepts a third provider descriptor without hand-written switches", () => {
    const fake: ScmProviderPort = {
      provider: "fake" as never,
      label: "Fake",
      capabilities: scmProviderCapabilities.gitlab,
      repository: { repositoryUrl: () => null },
      installation: { label: "Fake" },
      review: { supportsManagedReview: false },
      publishing: { noteNoun: "note" },
      links: { repositoryUrl: () => null, blobUrl: () => null },
    };
    expect(isScmProviderPort(fake)).toBe(true);
    expect(isScmProviderPort({ ...fake, capabilities: {} })).toBe(false);
  });

  it("recognises capability names only", () => {
    expect(isScmCapability("managedReview")).toBe(true);
    expect(isScmCapability("unknown")).toBe(false);
  });
});
