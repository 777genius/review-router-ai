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
import {
  CentralSignInIntentExpired,
  CentralSignInIntents,
} from "./central-signin-intents";
import {
  centralSilentSignInAllowed,
  centralSilentSignInCookies,
} from "./central-silent-sign-in";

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
      // NextAuth merges the request query into the authorization parameters.
      for (const name of ["kc_idp_hint", "prompt"]) {
        const value = request.nextUrl.searchParams.get(name);
        if (value !== null) url.searchParams.set(name, value);
      }
      return Response.json({ url: url.href });
    }
    if (action === "signout") return Response.json({ url: origin });
    const provider = options.providers[0] as unknown as {
      options: {
        profile: (profile: object, tokens: object) => Promise<unknown>;
      };
    };
    try {
      await provider.options.profile(
        {},
        { access_token: "TEST_access", refresh_token: "TEST_refresh" },
      );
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
  endSignIn: vi.fn<(refreshToken: string) => Promise<void>>(),
} satisfies CentralSessionAuthorityPort;

function compose(
  accountCreation: CentralAccountCreation,
  persistentSignIn = false,
) {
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
      persistentSignIn,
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
  it("publishes the hosted Identity pages for managing the account", () => {
    expect(compose("closed").publicConfiguration()).toMatchObject({
      kind: "central",
      accountManagement: {
        linkedAccounts: issuer + "/account/account-security/linked-accounts",
        signingIn: issuer + "/account/account-security/signing-in",
        deviceActivity: issuer + "/account/account-security/device-activity",
      },
    });
  });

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

  it("ends a persistent sign-in at Identity when its callback fails", async () => {
    const attempt = async (persistentSignIn: boolean) => {
      const auth = compose("closed", persistentSignIn);
      await route(auth, "signin/identity", "POST");
      await route(auth, "callback/identity?code=TEST&state=" + state);
    };
    await attempt(false);
    expect(authority.endSignIn).not.toHaveBeenCalled();
    await attempt(true);
    authority.resolve.mockRejectedValueOnce(new Error("identity_refused"));
    await attempt(true);
    expect(authority.endSignIn.mock.calls).toEqual([
      ["TEST_refresh"],
      ["TEST_refresh"],
    ]);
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

describe("silent return after an ended Identity session", () => {
  const seen = "__Host-rr-return";
  const attempt = "__Host-rr-return-attempt";

  /** The browser's cookie jar after applying a response's Set-Cookie headers. */
  function apply(jar: Set<string>, response: Response): Set<string> {
    const next = new Set(jar);
    for (const header of response.headers.getSetCookie()) {
      const [pair = ""] = header.split(";");
      const [name = "", value = ""] = pair.split("=");
      if (/Max-Age=0(;|$)/.test(header) || value === "") next.delete(name);
      else next.add(name);
    }
    return next;
  }
  const allowed = (jar: Set<string>) =>
    centralSilentSignInAllowed(jar, "__Host-rr-session", origin);

  it("starts one prompt=none attempt per navigation and never names a broker", async () => {
    const auth = compose("closed");
    let jar = new Set([seen]);
    expect(allowed(jar)).toBe(true);

    const started = await route(auth, "signin/identity?prompt=none", "POST");
    expect(started.status).toBe(200);
    const { url } = (await started.json()) as { url: string };
    expect(new URL(url).searchParams.get("prompt")).toBe("none");
    expect(new URL(url).searchParams.has("kc_idp_hint")).toBe(false);
    jar = apply(jar, started);
    // The attempt guard stops a second silent attempt, so a return that still
    // lands signed out cannot loop through Identity.
    expect(jar).toEqual(new Set([seen, attempt]));
    expect(allowed(jar)).toBe(false);

    for (const query of [
      "prompt=login",
      "prompt=none&kc_idp_hint=github-app",
      "prompt=none&prompt=none",
    ]) {
      const refused = await route(auth, "signin/identity?" + query, "POST");
      expect(refused.status).toBe(400);
      expect(refused.headers.getSetCookie()).toEqual([]);
    }
  });

  it("lands login_required on the plain sign-in page and stops silent returns", async () => {
    const auth = compose("closed");
    let jar = apply(
      new Set([seen]),
      await route(auth, "signin/identity?prompt=none", "POST"),
    );

    const callback = await route(
      auth,
      "callback/identity?error=login_required&state=" + state,
    );
    expect(callback.status).toBe(303);
    // No error message: the visitor simply sees the sign-in page.
    expect(callback.headers.get("location")).toBe(
      origin +
        "/auth/signin?callbackUrl=" +
        encodeURIComponent(origin + "/connections"),
    );
    jar = apply(jar, callback);
    expect(jar.has(seen)).toBe(false);
    expect(allowed(jar)).toBe(false);
    // An interactive attempt keeps its error message and the marker.
    await route(auth, "signin/identity?kc_idp_hint=github-app", "POST");
    const interactive = await route(
      auth,
      "callback/identity?error=access_denied&state=" + state,
    );
    expect(
      new URL(interactive.headers.get("location") ?? "").searchParams.get(
        "error",
      ),
    ).not.toBeNull();
    expect(interactive.headers.getSetCookie()).toEqual([]);
  });

  it("never names a cookie that NextAuth would read as part of the session token", () => {
    // NextAuth joins every cookie whose name starts with the session cookie's
    // name into the session token; a marker named that way would sign the
    // visitor out.
    for (const header of Object.values(
      centralSilentSignInCookies("__Host-rr-identity", origin),
    ))
      expect(header.startsWith("__Host-rr-identity")).toBe(false);
    expect(() => centralSilentSignInCookies("__Host-rr", origin)).toThrow(
      "central_silent_cookie_conflict",
    );
  });

  it("keeps an expired silent return quiet, with its destination", async () => {
    const now = vi.spyOn(performance, "now");
    try {
      now.mockReturnValue(1_000);
      const auth = compose("closed");
      // The attempt is resumed after the intent's 300 seconds.
      const interactive = await route(
        auth,
        "signin/identity?kc_idp_hint=github-app",
        "POST",
      );
      now.mockReturnValue(1_000 + 301_000);
      const expired = await route(
        auth,
        "callback/identity?error=login_required&state=" + state,
      );
      // An interactive attempt keeps its expiry notice and the marker.
      expect(
        new URL(expired.headers.get("location") ?? "").searchParams.get(
          "error",
        ),
      ).toBe("SignInExpired");
      expect(expired.headers.getSetCookie()).toEqual([]);
      expect(interactive.status).toBe(200);

      now.mockReturnValue(2_000_000);
      await route(auth, "signin/identity?prompt=none", "POST");
      now.mockReturnValue(2_000_000 + 301_000);
      const callback = await route(
        auth,
        "callback/identity?error=login_required&state=" + state,
      );
      expect(callback.status).toBe(303);
      expect(callback.headers.get("location")).toBe(
        origin +
          "/auth/signin?callbackUrl=" +
          encodeURIComponent(origin + "/connections"),
      );
      expect(apply(new Set([seen]), callback).has(seen)).toBe(false);
      // The expired state stays one-use and refused.
      const replay = await route(
        auth,
        "callback/identity?error=login_required&state=" + state,
      );
      expect(
        new URL(replay.headers.get("location") ?? "").searchParams.get("error"),
      ).toBe("SignInExpired");
    } finally {
      now.mockRestore();
    }
  });

  it("remembers an expired intent after a later sign-in sweeps it, within the bound", () => {
    const now = vi.spyOn(performance, "now");
    try {
      const intents = new CentralSignInIntents(2, 300);
      now.mockReturnValue(0);
      intents.register("a".repeat(43), origin + "/dashboard", true);
      intents.register("b".repeat(43), origin + "/connections");
      now.mockReturnValue(301_000);
      intents.register("c".repeat(43), origin);
      intents.register("d".repeat(43), origin);
      now.mockReturnValue(602_000);
      // Sweeping c and d forgets a and b, the oldest expired intents.
      intents.register("e".repeat(43), origin);
      const caught = (state: string): unknown => {
        try {
          intents.take(state);
        } catch (error) {
          return error;
        }
      };
      const forgotten = caught("a".repeat(43));
      expect(forgotten).toBeInstanceOf(Error);
      expect(forgotten).not.toBeInstanceOf(CentralSignInIntentExpired);
      const expired = caught("c".repeat(43));
      expect(expired).toBeInstanceOf(CentralSignInIntentExpired);
      expect(expired).toMatchObject({ callbackUrl: origin, silent: false });
      expect(intents.take("e".repeat(43)).callbackUrl).toBe(origin);
    } finally {
      now.mockRestore();
    }
  });

  it("forgets the marker on sign-out", async () => {
    const auth = compose("closed");
    const signedOut = await route(auth, "signout", "POST");
    expect(signedOut.status).toBe(200);
    expect(apply(new Set([seen]), signedOut).has(seen)).toBe(false);
  });
});
