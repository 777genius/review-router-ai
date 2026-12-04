import { afterEach, describe, expect, it, vi } from "vitest";
import { createProductionWorkerIdentityLifecycle } from "./worker-identity-production";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("production shared Identity worker configuration", () => {
  it("fails closed when the Identity endpoint is missing", async () => {
    await expect(
      createProductionWorkerIdentityLifecycle({
        prisma: {} as never,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("central_identity_configuration_missing");
  });

  it("rejects a consumer outside ReviewRouter before opening adapters", async () => {
    const values: Record<string, string> = {
      IDENTITY_ENDPOINT: "https://identity.example/api",
      IDENTITY_ISSUER: "https://identity.example/realms/shared",
      IDENTITY_AUTHORITY_ID: "shared-identity",
      IDENTITY_AUTHORITY_INCARNATION: "reviewed-incarnation",
      IDENTITY_CONSUMER_ID: "another-consumer",
      IDENTITY_REQUEST_TIMEOUT_MS: "5000",
    };
    for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);

    await expect(
      createProductionWorkerIdentityLifecycle({
        prisma: {} as never,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("central_identity_consumer_mismatch");
  });
});
