import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { identityDeploymentInputs } from "@reviewrouter/features-auth/auth-mode";

// The emitted runtime leaf is not built for unit tests.
vi.mock("@reviewrouter/features-auth/native/central-session-runtime", () => ({
  prepareCentralSessionRuntime: (_identity: string, create: () => unknown) =>
    create(),
}));

async function selectedWebAuth() {
  vi.resetModules();
  return (await import("./auth-deployment")).webAuth;
}

describe("deployment sign-in mode", () => {
  beforeEach(() => {
    for (const name of identityDeploymentInputs) vi.stubEnv(name, "");
  });
  afterEach(() => {
    vi.doUnmock("./central-auth-deployment");
    vi.unstubAllEnvs();
  });

  it("keeps the native composition and never loads central modules without Identity inputs", async () => {
    vi.stubEnv("IDENTITY_ENDPOINT", "   ");
    vi.doMock("./central-auth-deployment", () => {
      throw new Error("central_composition_loaded");
    });

    const webAuth = await selectedWebAuth();

    expect(webAuth.publicConfiguration().kind).toBe("native");
  });

  it("selects central Identity for any Identity input and fails closed on a partial set", async () => {
    vi.stubEnv("IDENTITY_ACCOUNT_CREATION", "closed");

    const webAuth = await selectedWebAuth();

    expect(() => webAuth.publicConfiguration()).toThrow(
      "central_identity_configuration_missing",
    );
  });
});
