import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from "vitest";
import { identityDeploymentInputs } from "@reviewrouter/features-auth/auth-mode";
import type * as identityWorker from "./worker-identity-central-deployment";
import type { IdentityWorkerModule } from "./worker-identity-deployment";

const input = {
  prisma: {} as never,
  signal: new AbortController().signal,
};

async function selectedLifecycle() {
  vi.resetModules();
  const { createWorkerIdentityLifecycle } =
    await import("./worker-identity-deployment");
  return createWorkerIdentityLifecycle(input);
}

describe("worker deployment Identity mode", () => {
  beforeEach(() => {
    for (const name of identityDeploymentInputs) vi.stubEnv(name, "");
  });
  afterEach(() => {
    vi.doUnmock("./worker-identity-central-deployment");
    vi.unstubAllEnvs();
  });

  it("loads an Identity worker module that implements the selector's port", () => {
    expectTypeOf<typeof identityWorker>().toExtend<IdentityWorkerModule>();
  });

  it("keeps the native lifecycle and never loads central modules without Identity inputs", async () => {
    vi.doMock("./worker-identity-central-deployment", () => {
      throw new Error("central_lifecycle_loaded");
    });

    const lifecycle = await selectedLifecycle();

    await expect(lifecycle.runMaintenance()).resolves.toBe("not-configured");
  });

  it("selects the central lifecycle for any Identity input and fails closed on a partial set", async () => {
    vi.stubEnv("IDENTITY_LIFECYCLE_NATS_URL", "tls://nats.example:4222");

    await expect(selectedLifecycle()).rejects.toThrow(
      "central_identity_configuration_missing",
    );
  });
});
