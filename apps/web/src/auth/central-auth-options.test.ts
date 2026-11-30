import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import type { CentralSessionAuthorityPort } from "@reviewrouter/features-auth/central-session";
import { createCentralAuthOptions } from "./central-auth-options";
import {
  centralRequestOriginMatches,
  type CentralWebAuthConfiguration,
} from "./central-auth-configuration";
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

describe("central Identity request origin", () => {
  it("matches the normalized Next loopback origin without accepting a different wire host", () => {
    const request = (url: string, host?: string) =>
      new NextRequest(url + "/api/auth/providers", {
        headers: host === undefined ? {} : { host },
      });

    const loopback = configuration.origin;
    expect(request(loopback, "127.0.0.1:18184").nextUrl.origin).toBe(
      "http://localhost:18184",
    );
    expect(
      centralRequestOriginMatches(
        request(loopback, "127.0.0.1:18184"),
        loopback,
      ),
    ).toBe(true);
    for (const host of [
      "localhost:18184",
      "127.0.0.2:18184",
      "127.0.0.1:18185",
      undefined,
    ])
      expect(
        centralRequestOriginMatches(request(loopback, host), loopback),
      ).toBe(false);
    expect(
      centralRequestOriginMatches(
        request("https://127.0.0.1:18184", "127.0.0.1:18184"),
        loopback,
      ),
    ).toBe(false);
    const ipv6 = "http://[::1]:18184";
    expect(centralRequestOriginMatches(request(ipv6, "[::1]:18184"), ipv6)).toBe(
      true,
    );
    const publicOrigin = "https://reviewrouter.example";
    expect(
      centralRequestOriginMatches(
        request(publicOrigin, "reviewrouter.example"),
        publicOrigin,
      ),
    ).toBe(true);
    expect(
      centralRequestOriginMatches(
        request("https://other.example", "reviewrouter.example"),
        publicOrigin,
      ),
    ).toBe(false);
  });
});
