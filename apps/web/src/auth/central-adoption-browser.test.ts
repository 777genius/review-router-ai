import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { getServerSession } from "next-auth";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";
import { CentralAdoptionBrowser } from "./central-adoption-browser";
import type { CentralAdoptionStorePort } from "@reviewrouter/features-auth/central-session";
import * as callbacks from "../server/github-connection-http";

const origin = "https://reviewrouter.example";
const state = "a".repeat(43);
const intentDigest = createHash("sha256").update(state).digest("hex");
function fixture(maximumIntents = 128, sessionCookie = "rr-session") {
  const nativeProven = new Map<string, string>();
  const store: CentralAdoptionStorePort = {
    beginAdoption: vi.fn(async () => undefined),
    proveNativeAdoption: vi.fn(async (proof) => {
      const userId = "owner-" + proof.githubUserId;
      nativeProven.set(proof.intentDigest, userId);
      return {
        userId,
        expiresAt: new Date(Date.now() + 60_000),
      };
    }),
    readAdoption: vi.fn(async (reference) => {
      const userId = nativeProven.get(reference.intentDigest);
      return userId === undefined
        ? null
        : { userId, expiresAt: new Date(Date.now() + 60_000) };
    }),
    withAdoption: async () => false,
  };
  const oauth = {
    begin: vi.fn(() => ({
      state,
      verifier: "v".repeat(43),
      authorizationUrl: `https://github.com/login/oauth/authorize?state=${state}`,
    })),
    proveIdentity: vi.fn(async () => ({ githubUserId: "12345" })),
  };
  return {
    store,
    oauth,
    flow: new CentralAdoptionBrowser(
      origin,
      "TEST_".repeat(10),
      sessionCookie,
      {
        configuration: {
          policy: "dual-session-control",
          intentMaxAgeSeconds: 300,
          nativeProofMaxAgeSeconds: 120,
        },
        store,
        oauth,
      },
      maximumIntents,
    ),
  };
}

function request(path: string, cookie?: string): NextRequest {
  return new NextRequest(origin + path, { headers: cookie ? { cookie } : {} });
}

function startRequest(callbackUrl?: string): NextRequest {
  return new NextRequest(origin + "/api/auth/adoption", {
    method: "POST",
    headers: { origin, "sec-fetch-site": "same-origin" },
    ...(callbackUrl === undefined
      ? {}
      : { body: new URLSearchParams({ callbackUrl }) }),
  });
}

function gate() {
  let open = (): void => {
    throw new Error("gate_not_initialized");
  };
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe("existing owner browser intent", () => {
  it("carries native proof only with the same encrypted browser cookie", async () => {
    const sessionCookie = "__Host-rr-session";
    const { flow, oauth, store } = fixture(1, sessionCookie);
    const failedState = "b".repeat(43);
    oauth.begin.mockReturnValueOnce({
      state: failedState,
      verifier: "v".repeat(43),
      authorizationUrl: `https://github.com/login/oauth/authorize?state=${failedState}`,
    });
    const declined = await flow.begin(startRequest());
    expect(
      (
        await flow.callback(
          request(
            `/api/auth/callback/github?state=${failedState}&error=access_denied`,
            declined.headers.get("set-cookie")?.split(";")[0],
          ),
        )
      ).headers.get("location"),
    ).toContain("adoption=unavailable");
    expect(oauth.proveIdentity).not.toHaveBeenCalled();
    const destination = "/setup?repo=owner/name#configure";
    const started = await flow.begin(startRequest(destination));
    expect(started.status).toBe(303);
    const setCookie = started.headers.get("set-cookie") ?? "";
    const adoptionCookieName = setCookie.slice(0, setCookie.indexOf("="));
    expect(adoptionCookieName).toMatch(/^__Host-/u);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).not.toContain("Domain=");
    expect(setCookie).not.toContain("v".repeat(43));
    const cookie = setCookie.split(";")[0];
    await expect(
      flow.admission(
        request("/api/auth/signin/identity", cookie),
        intentDigest,
      ),
    ).rejects.toThrow("native_proof_required");
    const callbackPath = `/api/auth/callback/github?state=${state}&code=TEST_code`;
    expect(
      (await flow.callback(request(callbackPath))).headers.get("location"),
    ).toContain("adoption=unavailable");
    expect(oauth.proveIdentity).not.toHaveBeenCalled();
    expect(
      (
        await flow.callback(
          request(
            `/api/auth/callback/github?state=${failedState}&code=TEST_code`,
            cookie,
          ),
        )
      ).headers.get("location"),
    ).toContain("adoption=unavailable");
    const accepted = await flow.callback(request(callbackPath, cookie));
    const location = new URL(accepted.headers.get("location") ?? "");
    expect(location.searchParams.get("adoption")).toBe("ready");
    expect(location.searchParams.get("adoptionIntent")).toBe(intentDigest);
    expect(location.searchParams.get("callbackUrl")).toBe(origin + destination);
    expect(accepted.headers.has("set-cookie")).toBe(false);
    const repeated = await flow.callback(request(callbackPath, cookie));
    expect(repeated.headers.get("location")).toBe(location.href);
    expect(repeated.headers.has("set-cookie")).toBe(false);
    expect(oauth.proveIdentity).toHaveBeenCalledExactlyOnceWith({
      state,
      code: "TEST_code",
      verifier: "v".repeat(43),
    });
    expect(store.proveNativeAdoption).toHaveBeenCalledWith(
      expect.objectContaining({ githubUserId: "12345" }),
    );
    expect(store.proveNativeAdoption).toHaveBeenCalledTimes(1);

    // A normal session read must leave the separate native proof untouched.
    const socket = new Socket();
    const sessionRequest = Object.assign(new IncomingMessage(socket), {
      cookies: Object.fromEntries(
        request("/api/auth/session", cookie)
          .cookies.getAll()
          .map(({ name, value }) => [name, value] as const),
      ),
    });
    const sessionResponse = new ServerResponse(sessionRequest);
    const getSessionAndUser = vi.fn(async () => null);
    const previousNextAuthUrl = process.env.NEXTAUTH_URL;
    process.env.NEXTAUTH_URL = origin;
    try {
      await expect(
        getServerSession(sessionRequest, sessionResponse, {
          providers: [],
          secret: "TEST_".repeat(10),
          session: { strategy: "database" },
          cookies: {
            sessionToken: {
              name: sessionCookie,
              options: {
                httpOnly: true,
                sameSite: "lax",
                path: "/",
                secure: true,
              },
            },
          },
          adapter: { getSessionAndUser },
        }),
      ).resolves.toBeNull();
      expect(getSessionAndUser).not.toHaveBeenCalled();
      expect(sessionResponse.getHeader("Set-Cookie") ?? []).not.toContainEqual(
        expect.stringMatching(`^${adoptionCookieName}=`),
      );
    } finally {
      if (previousNextAuthUrl === undefined) delete process.env.NEXTAUTH_URL;
      else process.env.NEXTAUTH_URL = previousNextAuthUrl;
      socket.destroy();
    }

    const admission = await flow.admission(
      request("/api/auth/signin/identity", cookie),
      intentDigest,
    );
    expect(admission.reference.intentDigest).toMatch(/^[0-9a-f]{64}$/u);
    expect(admission.reference.browserDigest).toMatch(/^[0-9a-f]{64}$/u);
    expect(admission.store).toBe(store);
    expect(admission.valid()).toBe(true);
    await expect(
      flow.admission(request("/api/auth/signin/identity"), intentDigest),
    ).rejects.toThrow("intent_unavailable");
    vi.mocked(store.readAdoption).mockClear();
    const wrongBrowserToken = await encode({
      token: {
        purpose: "reviewrouter-central-owner-adoption-v1",
        state,
        browser: "x".repeat(43),
        verifier: "w".repeat(43),
        deadline: Date.now() + 60_000,
        callbackUrl: origin + destination,
      },
      secret: "TEST_".repeat(10),
      salt: "reviewrouter-central-owner-adoption-v1",
      maxAge: 300,
    });
    const wrongBrowserCookie = `${adoptionCookieName}=${wrongBrowserToken}`;
    await expect(
      flow.admission(
        request("/api/auth/signin/identity", wrongBrowserCookie),
        intentDigest,
      ),
    ).rejects.toThrow("native_proof_required");
    expect(store.readAdoption).not.toHaveBeenCalled();
    const elapsed = vi
      .spyOn(performance, "now")
      .mockReturnValue(performance.now() + 121_000);
    try {
      expect(admission.valid()).toBe(false);
      await expect(
        flow.admission(
          request("/api/auth/signin/identity", cookie),
          intentDigest,
        ),
      ).rejects.toThrow("native_proof_required");
    } finally {
      elapsed.mockRestore();
    }
  });

  it("shares an in-flight native exchange without clearing or renewing the accepted proof", async () => {
    const { flow, oauth, store } = fixture();
    const started = await flow.begin(startRequest("/setup"));
    const cookie = started.headers.get("set-cookie")?.split(";")[0];
    const entered = gate(),
      release = gate();
    oauth.proveIdentity.mockImplementationOnce(async () => {
      entered.open();
      await release.promise;
      return { githubUserId: "12345" };
    });
    const path = `/api/auth/callback/github?state=${state}&code=TEST_code`;
    const first = flow.callback(request(path, cookie));
    const pending = [first];
    const secondParsed = gate();
    const secondRequest = request(path, cookie);
    const parse = callbacks.readGitHubConnectionCallback;
    const parsed = vi
      .spyOn(callbacks, "readGitHubConnectionCallback")
      .mockImplementation((incoming) => {
        const result = parse(incoming);
        if (incoming === secondRequest) secondParsed.open();
        return result;
      });
    try {
      await Promise.race([
        entered.promise,
        first.then(() => {
          throw new Error("native_callback_completed_before_exchange");
        }),
      ]);
      let secondCompleted = false;
      const second = flow.callback(secondRequest).then((response) => {
        secondCompleted = true;
        return response;
      });
      pending.push(second);
      await Promise.race([
        secondParsed.promise,
        second.then(() => {
          throw new Error("duplicate_completed_before_parsing");
        }),
      ]);
      // Parsing follows cookie decoding. There is no await from this parser to
      // the pending-proof wait, so the duplicate must now be waiting for proof.
      expect(secondCompleted).toBe(false);
      await expect(
        flow.admission(
          request("/api/auth/signin/identity", cookie),
          intentDigest,
        ),
      ).rejects.toThrow("native_proof_required");
      release.open();
      for (const response of await Promise.all(pending)) {
        expect(response.headers.get("location")).toContain("adoption=ready");
        expect(response.headers.has("set-cookie")).toBe(false);
      }
      expect(oauth.proveIdentity).toHaveBeenCalledTimes(1);
      expect(store.proveNativeAdoption).toHaveBeenCalledTimes(1);
      const admission = await flow.admission(
        request("/api/auth/signin/identity", cookie),
        intentDigest,
      );
      expect(admission.valid()).toBe(true);
      flow.discard(admission.reference.intentDigest);
      expect(admission.valid()).toBe(false);
      await expect(
        flow.admission(
          request("/api/auth/signin/identity", cookie),
          intentDigest,
        ),
      ).rejects.toThrow("native_proof_required");
    } finally {
      parsed.mockRestore();
      release.open();
      await Promise.allSettled(pending);
    }
  });

  it("keeps a newer tab's intent through a mismatched callback, capacity refusal and late owned failure", async () => {
    const { flow, oauth } = fixture(2);
    const firstStart = await flow.begin(
      startRequest("https://other.example/setup"),
    );
    const firstCookie = firstStart.headers.get("set-cookie")?.split(";")[0];
    const entered = gate(),
      release = gate();
    oauth.proveIdentity.mockImplementationOnce(async () => {
      entered.open();
      await release.promise;
      throw new Error("controlled_exchange_failure");
    });
    const oldPath = `/api/auth/callback/github?state=${state}&code=TEST_old`;
    const oldCallback = flow.callback(request(oldPath, firstCookie));
    try {
      await Promise.race([
        entered.promise,
        oldCallback.then(() => {
          throw new Error("native_callback_completed_before_exchange");
        }),
      ]);
      const nextState = "b".repeat(43);
      oauth.begin.mockReturnValueOnce({
        state: nextState,
        verifier: "w".repeat(43),
        authorizationUrl: `https://github.com/login/oauth/authorize?state=${nextState}`,
      });
      const nextStart = await flow.begin(startRequest("/setup/new"));
      const nextCookie = nextStart.headers.get("set-cookie")?.split(";")[0];
      const mismatch = await flow.callback(request(oldPath, nextCookie));
      expect(mismatch.headers.get("location")).toContain(
        "adoption=unavailable",
      );
      expect(mismatch.headers.has("set-cookie")).toBe(false);
      const capacity = await flow.begin(startRequest());
      expect(capacity.headers.get("location")).toContain(
        "adoption=unavailable",
      );
      expect(capacity.headers.has("set-cookie")).toBe(false);
      release.open();
      const failed = await oldCallback;
      expect(failed.headers.has("set-cookie")).toBe(false);
      expect(
        new URL(failed.headers.get("location") ?? "").searchParams.get(
          "callbackUrl",
        ),
      ).toBe(origin + "/dashboard");
      const next = await flow.callback(
        request(
          `/api/auth/callback/github?state=${nextState}&code=TEST_new`,
          nextCookie,
        ),
      );
      expect(next.headers.get("location")).toContain("adoption=ready");
      expect(
        new URL(next.headers.get("location") ?? "").searchParams.get(
          "callbackUrl",
        ),
      ).toBe(origin + "/setup/new");
      expect(
        (
          await flow.admission(
            request("/api/auth/signin/identity", nextCookie),
            new URL(next.headers.get("location") ?? "").searchParams.get(
              "adoptionIntent",
            ) ?? "",
          )
        ).valid(),
      ).toBe(true);
      await expect(
        flow.admission(
          request("/api/auth/signin/identity", firstCookie),
          intentDigest,
        ),
      ).rejects.toThrow("native_proof_required");
      expect(oauth.proveIdentity).toHaveBeenCalledTimes(2);
    } finally {
      release.open();
      await oldCallback;
    }
  });

  it("binds a ready page to its own native proof when another tab completes a different owner", async () => {
    const { flow, oauth, store } = fixture();
    const firstStart = await flow.begin(startRequest("/setup"));
    const firstCookie = firstStart.headers.get("set-cookie")?.split(";")[0];
    const firstReady = await flow.callback(
      request(
        `/api/auth/callback/github?state=${state}&code=TEST_A`,
        firstCookie,
      ),
    );
    const firstIntent =
      new URL(firstReady.headers.get("location") ?? "").searchParams.get(
        "adoptionIntent",
      ) ?? "";
    expect(firstIntent).toBe(intentDigest);
    const secondState = "b".repeat(43);
    oauth.begin.mockReturnValueOnce({
      state: secondState,
      verifier: "w".repeat(43),
      authorizationUrl: `https://github.com/login/oauth/authorize?state=${secondState}`,
    });
    oauth.proveIdentity.mockResolvedValueOnce({ githubUserId: "67890" });
    const secondStart = await flow.begin(startRequest("/setup"));
    const secondCookie = secondStart.headers.get("set-cookie")?.split(";")[0];
    const secondReady = await flow.callback(
      request(
        `/api/auth/callback/github?state=${secondState}&code=TEST_B`,
        secondCookie,
      ),
    );
    const secondIntent =
      new URL(secondReady.headers.get("location") ?? "").searchParams.get(
        "adoptionIntent",
      ) ?? "";
    expect(secondIntent).toMatch(/^[0-9a-f]{64}$/u);
    expect(secondIntent).not.toBe(firstIntent);
    for (const stale of [firstIntent, ""])
      await expect(
        flow.admission(
          request("/api/auth/signin/identity", secondCookie),
          stale,
        ),
      ).rejects.toThrow("intent_mismatch");
    expect(store.readAdoption).not.toHaveBeenCalled();
    const second = await flow.admission(
      request("/api/auth/signin/identity", secondCookie),
      secondIntent,
    );
    expect(second.valid()).toBe(true);
    expect(await store.readAdoption(second.reference)).toMatchObject({
      userId: "owner-67890",
    });
    const first = await flow.admission(
      request("/api/auth/signin/identity", firstCookie),
      firstIntent,
    );
    expect(first.valid()).toBe(true);
    expect(await store.readAdoption(first.reference)).toMatchObject({
      userId: "owner-12345",
    });
  });

  it.each([undefined, "https://other.example"])(
    "refuses a start with origin %s before creating an intent",
    async (requestOrigin) => {
      const { flow, oauth, store } = fixture();
      const result = await flow.begin(
        new NextRequest(origin + "/api/auth/adoption", {
          method: "POST",
          headers: requestOrigin === undefined ? {} : { origin: requestOrigin },
        }),
      );
      expect(result.status).toBe(400);
      expect(oauth.begin).not.toHaveBeenCalled();
      expect(store.beginAdoption).not.toHaveBeenCalled();
    },
  );
});
