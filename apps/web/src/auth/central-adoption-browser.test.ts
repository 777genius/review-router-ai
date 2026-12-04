import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { CentralAdoptionBrowser } from "./central-adoption-browser";
import type { CentralAdoptionStorePort } from "@reviewrouter/features-auth/central-session";

const origin = "https://reviewrouter.example";
const state = "a".repeat(43);
function fixture(maximumIntents = 128) {
  let nativeProven = false;
  const store: CentralAdoptionStorePort = {
    beginAdoption: vi.fn(async () => undefined),
    proveNativeAdoption: vi.fn(async () => {
      nativeProven = true;
      return {
        userId: "original-user",
        expiresAt: new Date(Date.now() + 60_000),
      };
    }),
    readAdoption: vi.fn(async () =>
      nativeProven
        ? { userId: "original-user", expiresAt: new Date(Date.now() + 60_000) }
        : null,
    ),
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
      "rr-session",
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
    const { flow, oauth, store } = fixture(1);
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
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).not.toContain("v".repeat(43));
    const cookie = setCookie.split(";")[0];
    await expect(
      flow.admission(request("/api/auth/signin/identity", cookie)),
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
    const admission = await flow.admission(
      request("/api/auth/signin/identity", cookie),
    );
    expect(admission.reference.intentDigest).toMatch(/^[0-9a-f]{64}$/u);
    expect(admission.reference.browserDigest).toMatch(/^[0-9a-f]{64}$/u);
    expect(admission.store).toBe(store);
    expect(admission.valid()).toBe(true);
    await expect(
      flow.admission(request("/api/auth/signin/identity")),
    ).rejects.toThrow("intent_unavailable");
    const elapsed = vi
      .spyOn(performance, "now")
      .mockReturnValue(performance.now() + 121_000);
    try {
      expect(admission.valid()).toBe(false);
      await expect(
        flow.admission(request("/api/auth/signin/identity", cookie)),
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
    try {
      await Promise.race([
        entered.promise,
        first.then(() => {
          throw new Error("native_callback_completed_before_exchange");
        }),
      ]);
      pending.push(flow.callback(request(path, cookie)));
      await expect(
        flow.admission(request("/api/auth/signin/identity", cookie)),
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
      );
      expect(admission.valid()).toBe(true);
      flow.discard(admission.reference.intentDigest);
      expect(admission.valid()).toBe(false);
      await expect(
        flow.admission(request("/api/auth/signin/identity", cookie)),
      ).rejects.toThrow("native_proof_required");
    } finally {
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
          await flow.admission(request("/api/auth/signin/identity", nextCookie))
        ).valid(),
      ).toBe(true);
      await expect(
        flow.admission(request("/api/auth/signin/identity", firstCookie)),
      ).rejects.toThrow("native_proof_required");
      expect(oauth.proveIdentity).toHaveBeenCalledTimes(2);
    } finally {
      release.open();
      await oldCallback;
    }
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
