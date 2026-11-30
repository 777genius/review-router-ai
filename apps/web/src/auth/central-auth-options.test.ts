import { describe, expect, it } from "vitest";
import type { CentralSessionAuthorityPort } from "@reviewrouter/features-auth/central-session";
import { createCentralAuthOptions } from "./central-auth-options";
import type { CentralWebAuthConfiguration } from "./central-auth-configuration";
import type { CentralSessionRequest } from "./central-session-request";

const configuration: CentralWebAuthConfiguration = {
  origin: "http://127.0.0.1:18184",
  issuer: "http://127.0.0.1:18080/realms/reviewrouter-test",
  clientId: "reviewrouter-web-test",
  clientSecret: "test-client-secret",
  secret: "a".repeat(32),
  sessionCookie: "rr-central-test",
  sessionMaxAgeSeconds: 300,
  intentMaxAgeSeconds: 300,
  maximumIntents: 16,
  brokerHints: { github: "github" },
};

function authorizationParams(brokerHint?: string): Record<string, unknown> {
  const options = createCentralAuthOptions(
    configuration,
    {} as CentralSessionAuthorityPort,
    {} as CentralSessionRequest,
    { value: configuration.origin },
    brokerHint,
  );
  const provider = options.providers?.[0] as unknown as {
    options?: { authorization?: { params?: Record<string, unknown> } };
  };
  return provider.options?.authorization?.params ?? {};
}

describe("central Identity broker selection", () => {
  it("forwards only the configured GitHub broker hint", () => {
    expect(authorizationParams("github").kc_idp_hint).toBe("github");
    expect(authorizationParams().kc_idp_hint).toBeUndefined();
  });
});
