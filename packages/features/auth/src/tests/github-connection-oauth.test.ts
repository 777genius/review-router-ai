import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createConnectionOAuthFixture } from "./github-connection-oauth-fixture";

describe("GitHub consent through the pinned public OAuth client", () => {
  let provider: Awaited<ReturnType<typeof createConnectionOAuthFixture>>;
  beforeEach(async () => {
    provider = await createConnectionOAuthFixture();
  });
  afterEach(async () => {
    await provider?.close();
  });

  const exchangeInput = async () => {
    const start = provider.client.begin();
    const authorization = await provider.authorize(start.authorizationUrl);
    return {
      state: authorization.state,
      code: authorization.result.code,
      claim: {
        stateDigest: createHash("sha256").update(start.state).digest("hex"),
        actor: {
          userId: "TEST_consent_owner",
          sessionId: "TEST_browser_generation",
        },
        configuration: provider.configuration,
        expectedRevision: null,
        verifier: start.verifier,
      },
    };
  };

  it.each([
    { shape: "expiring", seconds: 3_600 },
    { shape: "non-expiring", seconds: undefined },
  ])(
    "accepts a valid $shape GitHub App token response",
    async ({ seconds }) => {
      provider.setAccessTokenLifetime(seconds);
      const startedAt = Date.now();
      const grant = await provider.client.exchange(await exchangeInput());
      expect(grant).toMatchObject({
        githubUserId: "123",
        login: "consent-owner",
      });
      expect(grant.accessToken).toMatch(/^TEST_access_/u);
      expect(provider.calls).toEqual({ token: 1, user: 1 });
      if (seconds === undefined) {
        expect(grant.accessTokenExpiresAt).toBeNull();
        expect(grant.refreshToken).toBeNull();
        expect(grant.refreshTokenExpiresAt).toBeNull();
      } else {
        expect(grant.accessTokenExpiresAt?.getTime()).toBeGreaterThan(
          startedAt + (seconds - 2) * 1_000,
        );
        expect(grant.accessTokenExpiresAt?.getTime()).toBeLessThanOrEqual(
          Date.now() + seconds * 1_000,
        );
        expect(grant.refreshToken).toMatch(/^TEST_refresh_/u);
      }
    },
  );

  it("rejects an absolute token expiry outside the representable Date range", async () => {
    provider.setAccessTokenLifetime(9_000_000_000_000);
    await expect(
      provider.client.exchange(await exchangeInput()),
    ).rejects.toMatchObject({ code: "provider-invalid" });
    expect(provider.calls).toEqual({ token: 1, user: 1 });
  });

  for (const endpoint of ["token", "user"] as const) {
    it(
      "closes a continuously dripping " +
        endpoint +
        " body at the request deadline",
      async () => {
        const input = await exchangeInput();
        const stalled = provider.stallNextBody(endpoint);
        const startedAt = performance.now();
        const pending = provider.client.exchange(input);
        let settled = false;
        void pending.then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          },
        );
        try {
          await expect
            .poll(stalled.hasEntered, { timeout: 2_000, interval: 10 })
            .toBe(true);
          expect(stalled.hasClosed()).toBe(false);
          await expect
            .poll(() => settled, { timeout: 8_000, interval: 25 })
            .toBe(true);
          await expect(pending).rejects.toMatchObject({
            code: "provider-unavailable",
          });
          // This peer close is observed before the fixture's cleanup can cause it.
          await expect
            .poll(stalled.hasClosed, { timeout: 1_000, interval: 10 })
            .toBe(true);
          const duration = performance.now() - startedAt;
          expect(duration).toBeGreaterThanOrEqual(4_000);
          expect(duration).toBeLessThan(8_000);
          expect(provider.calls).toEqual({
            token: 1,
            user: endpoint === "user" ? 1 : 0,
          });
        } finally {
          await provider.close();
          await Promise.allSettled([pending]);
        }
      },
    );
  }
});
