import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { generators } from "openid-client";
import { OpenIdGitLabConnectionOAuth } from "../infrastructure/gitlab/openid-gitlab-connection-oauth";
import type {
  GitLabConnectionPurpose,
  GitLabConsentClaim,
} from "../domain/gitlab-connection";

type Fixture = Awaited<ReturnType<typeof createWireFixture>>;
let fixture: Fixture | undefined;
afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});

describe("GitLab product OAuth public client boundary", () => {
  it("uses S256 and the exact callback, then witnesses omitted exchange scope through token information and /user", async () => {
    fixture = await createWireFixture();
    const start = fixture.oauth.begin("inventory"),
      url = new URL(start.authorizationUrl);
    expect(url.searchParams.get("scope")).toBe("read_api");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(
      generators.codeChallenge(start.verifier),
    );
    expect(url.searchParams.get("redirect_uri")).toBe(
      fixture.configuration.callbackUrl,
    );
    const grant = await fixture.exchange(start);
    expect(grant).toMatchObject({
      nativeUserId: "123",
      scopes: ["read_api"],
      login: "test-owner",
    });
    expect(fixture.calls.tokenForm?.get("code_verifier")).toBe(start.verifier);
    expect(fixture.calls.tokenForm?.get("redirect_uri")).toBe(
      fixture.configuration.callbackUrl,
    );
    expect(fixture.calls.infoAuthorization).toBe("Bearer TEST_access");
    expect(fixture.calls.userAuthorization).toBe("Bearer TEST_access");
    expect(fixture.calls.privateToken).toBe(false);
  });

  it.each(["/oauth/token", "/oauth/token/info", "/api/v4/user"])(
    "refuses a real redirect response at %s without forwarding a credential",
    async (path) => {
      fixture = await createWireFixture();
      fixture.behavior.redirectAt = path;
      await expect(
        fixture.exchange(fixture.oauth.begin("inventory")),
      ).rejects.toMatchObject({ name: "GitLabConnectionFailure" });
      expect(fixture.calls.redirectTarget).toBe(0);
    },
  );

  it.each(["scope", "application", "owner"] as const)(
    "refuses an authenticated token-information %s mismatch",
    async (field) => {
      fixture = await createWireFixture();
      if (field === "scope") fixture.behavior.scope = ["api"];
      if (field === "application")
        fixture.behavior.clientId = "TEST_other_application";
      if (field === "owner") fixture.behavior.ownerId = 456;
      await expect(
        fixture.exchange(fixture.oauth.begin("inventory")),
      ).rejects.toMatchObject({ code: "provider-invalid" });
    },
  );

  it("refuses a null provider expiry instead of inventing the documented default lifetime", async () => {
    fixture = await createWireFixture();
    fixture.behavior.expiresIn = null;
    await expect(
      fixture.exchange(fixture.oauth.begin("inventory")),
    ).rejects.toMatchObject({ code: "provider-invalid" });
  });

  it("binds the callback state to the already-claimed digest before any token exchange", async () => {
    fixture = await createWireFixture();
    const start = fixture.oauth.begin("inventory"),
      claim = fixture.claim(start);
    await expect(
      fixture.oauth.exchange({
        state: generators.state(),
        code: "TEST_code",
        claim,
      }),
    ).rejects.toMatchObject({ code: "intent-unavailable" });
    expect(fixture.calls.token).toBe(0);
  });

  it("discards the setup refresh token and keeps its access expiry bounded by the actual provider response", async () => {
    fixture = await createWireFixture();
    fixture.behavior.scope = ["api"];
    fixture.behavior.expiresIn = 12;
    const before = Date.now();
    const grant = await fixture.exchange(fixture.oauth.begin("setup"), "setup");
    expect(grant).toMatchObject({ scopes: ["api"], refreshToken: null });
    expect(grant.accessTokenExpiresAt.getTime()).toBeLessThanOrEqual(
      Date.now() + 12_000,
    );
    expect(grant.accessTokenExpiresAt.getTime()).toBeGreaterThan(before);
  });

  it("uses the public refresh exchange body with the same exact callback and rejects an owner change", async () => {
    fixture = await createWireFixture();
    const claim = {
      authorizationId: "TEST_grant",
      revision: 0,
      attemptId: randomUUID(),
      nativeUserId: "123",
      refreshToken: "TEST_old_refresh",
    };
    await fixture.oauth.refresh(claim);
    expect(fixture.calls.tokenForm?.get("grant_type")).toBe("refresh_token");
    expect(fixture.calls.tokenForm?.get("refresh_token")).toBe(
      "TEST_old_refresh",
    );
    expect(fixture.calls.tokenForm?.get("redirect_uri")).toBe(
      fixture.configuration.callbackUrl,
    );
    fixture.behavior.ownerId = 456;
    fixture.behavior.profileId = 456;
    await expect(fixture.oauth.refresh(claim)).rejects.toMatchObject({
      code: "provider-invalid",
    });
  });
});

/** Controlled HTTP negatives for the actual public client; not live GitLab qualification. */
async function createWireFixture() {
  const behavior: {
    redirectAt: string | null;
    scope: string[];
    expiresIn: number | null;
    clientId: string;
    ownerId: number;
    profileId: number;
  } = {
    redirectAt: null,
    scope: ["read_api"],
    expiresIn: 60,
    clientId: "TEST_gitlab_product",
    ownerId: 123,
    profileId: 123,
  };
  const calls: {
    token: number;
    redirectTarget: number;
    tokenForm: URLSearchParams | undefined;
    infoAuthorization: string | undefined;
    userAuthorization: string | undefined;
    privateToken: boolean;
  } = {
    token: 0,
    redirectTarget: 0,
    privateToken: false,
    tokenForm: undefined,
    infoAuthorization: undefined,
    userAuthorization: undefined,
  };
  const server = createServer((request, response) => {
    void handle(request, response).catch(() => {
      response.writeHead(500, { "content-type": "application/json" });
      response.end('{"error":"TEST_fixture_failure"}');
    });
  });
  const trap = createServer((_request, response) => {
    calls.redirectTarget += 1;
    response.end("{}");
  });
  async function listen(value: typeof server): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      value.once("error", reject);
      value.listen(0, "127.0.0.1", () => {
        value.off("error", reject);
        resolve();
      });
    });
    const address = value.address();
    assert.ok(address !== null && typeof address === "object");
    return address.port;
  }
  const trapPort = await listen(trap);
  let port: number;
  try {
    port = await listen(server);
  } catch (error) {
    await new Promise<void>((resolve) => trap.close(() => resolve()));
    throw error;
  }
  const configuration = {
    providerInstance: "http://localhost:" + port,
    clientId: "TEST_gitlab_product",
    callbackUrl: "http://127.0.0.1:18184/api/connections/gitlab/callback",
  };
  const oauth = new OpenIdGitLabConnectionOAuth(
    configuration,
    "TEST_confidential_secret",
  );
  function claim(
    start: ReturnType<typeof oauth.begin>,
    purpose: GitLabConnectionPurpose = "inventory",
  ): GitLabConsentClaim {
    const deadline = new Date(Date.now() + 30_000);
    return {
      stateDigest: createHash("sha256").update(start.state).digest("hex"),
      configuration,
      actor: {
        userId: "TEST_owner",
        sessionId: randomUUID(),
        sessionExpiresAt: deadline,
        valid: () => Date.now() < deadline.getTime(),
        centralBinding: null,
        nativeIdentity: null,
      },
      purpose,
      expectedRevision: null,
      verifier: start.verifier,
      expiresAt: deadline,
      resume: { workspaceId: null, sourceUrl: null, projectIds: [] },
    };
  }
  async function handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const path = new URL(request.url ?? "/", configuration.providerInstance)
      .pathname;
    calls.privateToken ||= request.headers["private-token"] !== undefined;
    if (path === behavior.redirectAt) {
      response.writeHead(302, {
        location:
          "http://127.0.0.1:" + trapPort + "/must-not-receive-credentials",
      });
      response.end();
      return;
    }
    let body: unknown;
    if (request.method === "POST" && path === "/oauth/token") {
      calls.token += 1;
      let text = "";
      for await (const chunk of request) {
        assert.ok(Buffer.isBuffer(chunk) || typeof chunk === "string");
        text += chunk.toString();
        assert.ok(text.length <= 8_192);
      }
      calls.tokenForm = new URLSearchParams(text);
      assert.equal(calls.tokenForm.get("client_id"), configuration.clientId);
      assert.equal(
        calls.tokenForm.get("client_secret"),
        "TEST_confidential_secret",
      );
      assert.equal(request.headers.authorization, undefined);
      body = {
        access_token: "TEST_access",
        token_type: "Bearer",
        expires_in: 60,
        refresh_token: "TEST_replacement_refresh",
      };
    } else if (request.method === "GET" && path === "/oauth/token/info") {
      calls.infoAuthorization = request.headers.authorization;
      body = {
        resource_owner_id: behavior.ownerId,
        scope: behavior.scope,
        expires_in: behavior.expiresIn,
        application: { uid: behavior.clientId },
        created_at: Math.floor(Date.now() / 1_000),
      };
    } else if (request.method === "GET" && path === "/api/v4/user") {
      calls.userAuthorization = request.headers.authorization;
      body = { id: behavior.profileId, username: "test-owner" };
    } else {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  }
  return {
    configuration,
    oauth,
    behavior,
    calls,
    claim,
    exchange: (
      start: ReturnType<typeof oauth.begin>,
      purpose: GitLabConnectionPurpose = "inventory",
    ) =>
      oauth.exchange({
        state: start.state,
        code: "TEST_code",
        claim: claim(start, purpose),
      }),
    async close() {
      const closed = [server, trap].map(
        (value) =>
          new Promise<void>((resolve, reject) => {
            value.close((error) => (error ? reject(error) : resolve()));
            value.closeAllConnections();
          }),
      );
      await Promise.all(closed);
    },
  };
}
