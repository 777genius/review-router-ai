import { afterEach, describe, expect, it, vi } from "vitest";
import { createProductionCentralWebAuth } from "./central-production-composition";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("production shared Identity Web configuration", () => {
  it("fails closed when the canonical Web origin is missing", () => {
    expect(() => createProductionCentralWebAuth()).toThrow(
      "central_identity_configuration_missing",
    );
  });

  it("rejects a consumer outside ReviewRouter before creating adapters", () => {
    const values: Record<string, string> = {
      NEXTAUTH_URL: "https://reviewrouter.example",
      IDENTITY_ENDPOINT: "https://identity.example/api",
      IDENTITY_ISSUER: "https://identity.example/realms/shared",
      IDENTITY_AUTHORITY_ID: "shared-identity",
      IDENTITY_AUTHORITY_INCARNATION: "reviewed-incarnation",
      IDENTITY_CONSUMER_ID: "another-consumer",
      IDENTITY_ACCEPTED_POLICY_ID: "reviewrouter-web",
      IDENTITY_REQUEST_TIMEOUT_MS: "5000",
      IDENTITY_MAXIMUM_STATUS_AGE_MS: "60000",
      IDENTITY_CLOCK_UNCERTAINTY_MS: "1000",
      IDENTITY_LOCAL_SESSION_MAX_AGE_MS: "300000",
      IDENTITY_MAXIMUM_LIVE_SESSIONS: "10000",
      IDENTITY_WEB_STATUS_CLIENT_ID: "reviewrouter-web-status",
      IDENTITY_WEB_STATUS_CLIENT_SECRET: "status-secret",
    };
    for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);

    expect(() => createProductionCentralWebAuth()).toThrow(
      "central_identity_consumer_mismatch",
    );
  });

  it("rejects a shared human and status client", () => {
    const values: Record<string, string> = {
      NEXTAUTH_URL: "https://reviewrouter.example",
      AUTH_SECRET: "a-secure-nextauth-secret-with-at-least-32-characters",
      IDENTITY_ENDPOINT: "https://identity.example/api",
      IDENTITY_ISSUER: "https://identity.example/realms/shared",
      IDENTITY_AUTHORITY_ID: "shared-identity",
      IDENTITY_AUTHORITY_INCARNATION: "reviewed-incarnation",
      IDENTITY_CONSUMER_ID: "reviewrouter",
      IDENTITY_ACCEPTED_POLICY_ID: "reviewrouter-web",
      IDENTITY_REQUEST_TIMEOUT_MS: "5000",
      IDENTITY_MAXIMUM_STATUS_AGE_MS: "60000",
      IDENTITY_CLOCK_UNCERTAINTY_MS: "1000",
      IDENTITY_LOCAL_SESSION_MAX_AGE_MS: "300000",
      IDENTITY_MAXIMUM_LIVE_SESSIONS: "10000",
      IDENTITY_WEB_CLIENT_ID: "same-client",
      IDENTITY_WEB_CLIENT_SECRET: "human-secret",
      IDENTITY_WEB_STATUS_CLIENT_ID: "same-client",
      IDENTITY_WEB_STATUS_CLIENT_SECRET: "status-secret",
    };
    for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);

    expect(() => createProductionCentralWebAuth()).toThrow(
      "central_identity_client_separation_invalid",
    );
  });

});
