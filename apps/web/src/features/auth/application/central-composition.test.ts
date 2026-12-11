import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { NextAuthOptions } from "next-auth";
import {
  CentralSessionFailure,
  type CentralAdmissionFacts,
  type CentralSessionAuthorityPort,
  type CentralSessionStorePort,
} from "@reviewrouter/features-auth/central-session";
import type { CentralAccountCreation } from "./central-auth-configuration";
import { createCentralWebAuth } from "./central-composition";

// The process-wide runtime leaf is emitted JavaScript; each composition here
// owns its own authority.
vi.mock("@reviewrouter/features-auth/native/central-session-runtime", () => ({
  prepareCentralSessionRuntime: (
    _identity: string,
    create: () => CentralSessionAuthorityPort,
  ) => create(),
}));

const origin = "https://reviewrouter.example";
const issuer = "https://identity.example/realms/identity";
const state = "s".repeat(43);

// Stands in for NextAuth: sign-in returns the provider URL, the callback runs
// the real provider `profile` (resolver + admission) the way NextAuth does.
vi.mock("./auth-route", () => ({
  handleAuthRoute: async (
    request: NextRequest,
    context: { params: Promise<{ nextauth: string[] }> },
    options: NextAuthOptions,
  ) => {
    const [action] = (await context.params).nextauth;
    if (action === "signin") {
      await options.callbacks?.redirect?.({
        url: "/connections",
        baseUrl: origin,
      });
      const url = new URL(issuer + "/protocol/openid-connect/auth");
      url.searchParams.set("client_id", "reviewrouter-web");
      url.searchParams.set(
        "redirect_uri",
        origin + "/api/auth/callback/identity",
      );
      url.searchParams.set("state", state);
      const hint = request.nextUrl.searchParams.get("kc_idp_hint");
      if (hint !== null) url.searchParams.set("kc_idp_hint", hint);
      return Response.json({ url: url.href });
    }
    const provider = options.providers[0] as unknown as {
      options: {
        profile: (profile: object, tokens: object) => Promise<unknown>;
      };
    };
    try {
      await provider.options.profile({}, { access_token: "TEST_access" });
    } catch {
      return new Response(null, {
        status: 302,
        headers: { location: origin + "/auth/signin?error=OAuthCallback" },
      });
    }
    throw new Error("test_unexpected_admission");
  },
}));

vi.stubEnv("NEXTAUTH_URL", origin);
afterAll(() => {
  vi.unstubAllEnvs();
});

const choices: string[] = [];
const store = {
  hasBinding: vi.fn(),
  withLogin: vi.fn(async (_facts: CentralAdmissionFacts, choice: string) => {
    choices.push(choice);
    // An unbound account under `existing-bound` is refused before any write.
    throw new CentralSessionFailure("migration-required");
  }),
  withSession: vi.fn(),
  recordClosureFence: vi.fn(),
} satisfies CentralSessionStorePort;
const authority = {
  resolve: vi.fn(async () => ({
    facts: { accountId: "account-1" } as CentralAdmissionFacts,
    valid: () => true,
    reserve: vi.fn(),
  })),
  use: vi.fn(),
  forget: vi.fn(),
} satisfies CentralSessionAuthorityPort;

function compose(accountCreation: CentralAccountCreation) {
  return createCentralWebAuth({
    configuration: {
      origin,
      issuer,
      clientId: "reviewrouter-web",
      clientSecret: "TEST_client_secret",
      secret: "TEST_".repeat(8),
      sessionCookie: "__Host-rr-session",
      sessionMaxAgeSeconds: 300,
      intentMaxAgeSeconds: 300,
      maximumIntents: 8,
      brokerHints: { github: "github-app", gitlab: "gitlab-com" },
      accountCreation,
    },
    authorityConfigurationIdentity: "a".repeat(64),
    createAuthority: () => authority,
    store,
    cancelConsent: async () => undefined,
  });
}

function route(
  auth: ReturnType<typeof compose>,
  path: string,
  method = "GET",
): Promise<Response> {
  const request = new NextRequest(origin + "/api/auth/" + path, {
    method,
    headers: { host: "reviewrouter.example", "x-forwarded-proto": "https" },
  });
  const nextauth = request.nextUrl.pathname.slice("/api/auth/".length);
  return auth.handleRoute(request, {
    params: Promise.resolve({ nextauth: nextauth.split("/") }),
  });
}

function expectSignInPage(response: Response, query: string): void {
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe(
    origin + "/auth/signin?" + query,
  );
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.getSetCookie()).toEqual([]);
}

beforeEach(() => {
  choices.length = 0;
  vi.clearAllMocks();
});

describe("central sign-in admission", () => {
  it("refuses an unbound account while creation is closed and opens it only when configured", async () => {
    for (const [mode, expected] of [
      ["closed", "existing-bound"],
      ["automatic", "automatic"],
    ] as const) {
      const auth = compose(mode);
      const started = await route(
        auth,
        "signin/identity?kc_idp_hint=github-app",
        "POST",
      );
      expect(started.status).toBe(200);
      const callback = await route(
        auth,
        "callback/identity?code=TEST&state=" + state,
      );
      expect(choices.at(-1)).toBe(expected);
      expectSignInPage(
        callback,
        "error=AccountNotLinked&callbackUrl=" +
          encodeURIComponent(origin + "/connections"),
      );
    }
    expect(store.hasBinding).not.toHaveBeenCalled();
  });

  it("returns a failed callback to the sign-in page without a session cookie", async () => {
    const auth = compose("closed");
    for (const [path, error] of [
      ["callback/identity?code=TEST&state=" + state, "SignInExpired"],
      ["callback/identity?state=" + state + "&state=x", "SignInFailed"],
      ["callback/identity?code=TEST&admission=explicit-new", "SignInFailed"],
      // The former adoption callback is no longer part of sign-in.
      ["callback/github?code=TEST&state=" + state, "SignInFailed"],
    ] as const)
      expectSignInPage(await route(auth, path), "error=" + error);
    expect(store.withLogin).not.toHaveBeenCalled();
    expect(store.withSession).not.toHaveBeenCalled();
    expect(authority.resolve).not.toHaveBeenCalled();
  });

  it("refuses removed admissions and unknown brokers before sign-in starts", async () => {
    const auth = compose("automatic");
    for (const query of [
      "admission=explicit-new",
      "admission=adopt-existing&adoptionIntent=" + "a".repeat(64),
      "kc_idp_hint=google",
      "kc_idp_hint=github-app&kc_idp_hint=gitlab-com",
    ]) {
      const response = await route(auth, "signin/identity?" + query, "POST");
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: "central_auth_unavailable",
        url: origin + "/auth/signin?error=SignInFailed",
      });
      expect(response.headers.getSetCookie()).toEqual([]);
    }
  });
});
