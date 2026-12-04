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

describe("existing owner browser intent", () => {
  it("carries native proof only with the same encrypted browser cookie", async () => {
    const { flow, oauth, store } = fixture(1);
    const failedState = "b".repeat(43);
    oauth.begin.mockReturnValueOnce({
      state: failedState,
      verifier: "v".repeat(43),
      authorizationUrl: `https://github.com/login/oauth/authorize?state=${failedState}`,
    });
    const declined = await flow.begin(
      new NextRequest(origin + "/api/auth/adoption", {
        method: "POST",
        headers: { origin, "sec-fetch-site": "same-origin" },
      }),
    );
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
    const started = await flow.begin(
      new NextRequest(origin + "/api/auth/adoption", {
        method: "POST",
        headers: { origin, "sec-fetch-site": "same-origin" },
      }),
    );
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
    expect(
      (await flow.callback(request(callbackPath, cookie))).headers.get(
        "location",
      ),
    ).toContain("adoption=ready");
    expect(oauth.proveIdentity).toHaveBeenCalledExactlyOnceWith({
      state,
      code: "TEST_code",
      verifier: "v".repeat(43),
    });
    expect(store.proveNativeAdoption).toHaveBeenCalledWith(
      expect.objectContaining({ githubUserId: "12345" }),
    );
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
