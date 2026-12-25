import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import type { CentralSessionAuthorityPort } from "@reviewrouter/features-auth/central-session";
import { createCentralAuthOptions } from "./central-auth-options";
import {
  centralRequestOriginMatches,
  validateCentralWebAuthConfiguration,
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
  brokerHints: { github: "github", gitlab: "gitlab" },
  accountCreation: "closed",
};

function authorizationParams(
  brokerHint?: string,
  selected = configuration,
): Record<string, unknown> {
  const options = createCentralAuthOptions(
    selected,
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
  it.each(["github", "gitlab"])(
    "forwards the selected %s broker hint",
    (hint) => {
      expect(authorizationParams(hint).kc_idp_hint).toBe(hint);
    },
  );

  it("keeps ordinary central sign-in independent of optional brokers", () => {
    expect(authorizationParams().kc_idp_hint).toBeUndefined();
    expect(
      validateCentralWebAuthConfiguration({
        ...configuration,
        brokerHints: {},
      }).brokerHints,
    ).toEqual({});
  });

  it("asks for offline access only when persistent sign-in is enabled", () => {
    // Identity refuses the whole sign-in when the client may not request it.
    expect(authorizationParams().scope).not.toContain("offline_access");
    expect(
      authorizationParams(undefined, {
        ...configuration,
        persistentSignIn: true,
      }).scope,
    ).toBe("openid profile identity.resolve:self offline_access");
  });

  it("preserves deployment-owned aliases in immutable configuration", () => {
    const hints = { github: "github-app", gitlab: "gitlab-com" };
    const selected = validateCentralWebAuthConfiguration({
      ...configuration,
      brokerHints: hints,
    });
    hints.gitlab = "changed-after-construction";
    expect(selected.brokerHints).toEqual({
      github: "github-app",
      gitlab: "gitlab-com",
    });
    expect(Object.isFrozen(selected.brokerHints)).toBe(true);
  });
});

describe("central Identity request origin", () => {
  it("matches the normalized Next loopback origin without accepting a different wire host", () => {
    const request = (url: string, host?: string) =>
      new NextRequest(url + "/api/auth/providers", {
        headers: host === undefined ? {} : { host },
      });

    const loopback = configuration.origin;
    const wireHost = "127.0.0.1:18184";
    const matching = request(loopback, wireHost);
    expect(matching.nextUrl.origin).toBe("http://localhost:18184");
    expect(centralRequestOriginMatches(matching, loopback)).toBe(true);

    const differentHosts = [
      "localhost:18184",
      "127.0.0.2:18184",
      "127.0.0.1:18185",
      undefined,
    ];
    for (const host of differentHosts) {
      const wrongHost = request(loopback, host);
      expect(centralRequestOriginMatches(wrongHost, loopback)).toBe(false);
    }
    const wrongScheme = request("https://127.0.0.1:18184", wireHost);
    expect(centralRequestOriginMatches(wrongScheme, loopback)).toBe(false);

    const ipv6 = "http://[::1]:18184";
    const ipv6Request = request(ipv6, "[::1]:18184");
    expect(centralRequestOriginMatches(ipv6Request, ipv6)).toBe(true);

    const publicOrigin = "https://reviewrouter.example";
    const publicHost = "reviewrouter.example";
    const publicReq = request(publicOrigin, publicHost);
    const publicMatch = centralRequestOriginMatches(publicReq, publicOrigin);
    expect(publicMatch).toBe(true);
    const wrongOrigin = request(publicOrigin, "other.example");
    expect(centralRequestOriginMatches(wrongOrigin, publicOrigin)).toBe(false);

    // Behind the TLS proxy the standalone server sees HTTP; the proxy's
    // forwarded scheme decides, and a plain-HTTP public request is refused.
    const proxied = new NextRequest(
      "http://reviewrouter.example/api/auth/providers",
      {
        headers: { host: publicHost, "x-forwarded-proto": "https" },
      },
    );
    expect(centralRequestOriginMatches(proxied, publicOrigin)).toBe(true);
    const plain = new NextRequest(
      "http://reviewrouter.example/api/auth/providers",
      {
        headers: { host: publicHost },
      },
    );
    expect(centralRequestOriginMatches(plain, publicOrigin)).toBe(false);
  });
});
