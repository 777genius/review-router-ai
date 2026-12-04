import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { clearInterval, setInterval } from "node:timers";
import { Issuer } from "openid-client";
import { OpenIdGitHubConnectionOAuth } from "../infrastructure/github/openid-github-connection-oauth";

export const connectionTestEnvironment = {
  GITHUB_APP_CLIENT_ID: "consent-client",
  GITHUB_APP_CLIENT_SECRET: "TEST_disposable_consent_secret",
  GITHUB_APP_SLUG: "reviewrouter-consent-test",
  REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY:
    "TEST_consent_encryption_key_0123456789abcdef",
};

export function connectionTestGate() {
  let open = (): void => {
    throw new Error("gate_not_initialized");
  };
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** A real loopback HTTP peer exercises the public OAuth client's wire protocol. */
export async function createConnectionOAuthFixture(
  input: {
    readonly callbackUrl?: string;
  } = {},
) {
  let account = { id: 123, login: "consent-owner" };
  const codes = new Map<
    string,
    { challenge: string; account: typeof account }
  >();
  const tokens = new Map<string, typeof account>();
  let nextExchange: (() => Promise<void>) | undefined;
  let tokenLifetimeSeconds: number | undefined = 3_600;
  let closePromise: Promise<void> | undefined;
  let nextBodyStall:
    | { endpoint: "token" | "user"; entered(): void; closed(): void }
    | undefined;
  const calls = { token: 0, user: 0 };
  const configuration = {
    appSlug: connectionTestEnvironment.GITHUB_APP_SLUG,
    clientId: connectionTestEnvironment.GITHUB_APP_CLIENT_ID,
    callbackUrl:
      input.callbackUrl ??
      "http://127.0.0.1:18000/api/connections/github/callback",
  };
  const callback = new URL(configuration.callbackUrl);
  assert.equal(callback.protocol, "http:");
  assert.equal(callback.hostname, "127.0.0.1");
  assert.equal(
    callback.search + callback.hash + callback.username + callback.password,
    "",
  );
  assert.ok(
    ["/api/connections/github/callback", "/api/auth/callback/github"].includes(
      callback.pathname,
    ),
  );
  const send = (
    response: ServerResponse,
    value: unknown,
    status = 200,
  ): void => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(value));
  };
  const serveBody = (
    endpoint: "token" | "user",
    response: ServerResponse,
    value: unknown,
    status = 200,
  ): void => {
    const stalled = nextBodyStall;
    if (stalled?.endpoint !== endpoint || status !== 200) {
      send(response, value, status);
      return;
    }
    nextBodyStall = undefined;
    const socket = response.socket;
    assert.ok(socket);
    response.writeHead(200, { "content-type": "application/json" });
    response.write("{");
    // Continuous body bytes prevent an inactivity timeout from passing the test.
    const drip = setInterval(() => {
      if (!response.destroyed) response.write(" ");
    }, 100);
    socket.once("close", () => {
      clearInterval(drip);
      stalled.closed();
    });
    stalled.entered();
  };
  async function handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (request.method === "GET" && url.pathname === "/authorize") {
      assert.equal(url.searchParams.get("client_id"), configuration.clientId);
      assert.equal(
        url.searchParams.get("redirect_uri"),
        configuration.callbackUrl,
      );
      assert.equal(url.searchParams.get("response_type"), "code");
      assert.equal(url.searchParams.get("code_challenge_method"), "S256");
      assert.equal(url.searchParams.has("scope"), false);
      const state = url.searchParams.get("state"),
        challenge = url.searchParams.get("code_challenge");
      assert.ok(state && challenge);
      const code = randomUUID();
      codes.set(code, { challenge, account: { ...account } });
      const destination = new URL(configuration.callbackUrl);
      destination.searchParams.set("state", state);
      destination.searchParams.set("code", code);
      response.writeHead(303, { location: destination.href });
      response.end();
      return;
    }
    if (request.method === "POST" && url.pathname === "/token") {
      calls.token += 1;
      let body = "";
      for await (const chunk of request) {
        assert.ok(typeof chunk === "string" || Buffer.isBuffer(chunk));
        body += chunk.toString();
        assert.ok(body.length <= 4_096);
      }
      const form = new URLSearchParams(body);
      assert.equal(form.get("client_id"), configuration.clientId);
      assert.equal(
        form.get("client_secret"),
        connectionTestEnvironment.GITHUB_APP_CLIENT_SECRET,
      );
      const wait = nextExchange;
      nextExchange = undefined;
      await wait?.();
      let owner: typeof account | undefined;
      if (form.get("grant_type") === "authorization_code") {
        assert.equal(form.get("redirect_uri"), configuration.callbackUrl);
        const code = form.get("code") ?? "";
        const issued = codes.get(code);
        codes.delete(code);
        const challenge = createHash("sha256")
          .update(form.get("code_verifier") ?? "")
          .digest("base64url");
        if (issued?.challenge === challenge) owner = issued.account;
      } else if (form.get("grant_type") === "refresh_token") {
        owner = tokens.get(form.get("refresh_token") ?? "");
      }
      if (!owner) {
        send(response, { error: "invalid_grant" }, 400);
        return;
      }
      const access = "TEST_access_" + randomUUID(),
        refresh = "TEST_refresh_" + randomUUID();
      tokens.set(access, owner);
      tokens.set(refresh, owner);
      serveBody("token", response, {
        access_token: access,
        token_type: "bearer",
        ...(tokenLifetimeSeconds === undefined
          ? {}
          : {
              refresh_token: refresh,
              expires_in: tokenLifetimeSeconds,
              refresh_token_expires_in: 86_400,
            }),
      });
      return;
    }
    if (request.method === "GET" && url.pathname === "/user") {
      calls.user += 1;
      const owner = tokens.get(
        request.headers.authorization?.replace(/^Bearer /iu, "") ?? "",
      );
      serveBody(
        "user",
        response,
        owner ?? { error: "unauthorized" },
        owner ? 200 : 401,
      );
      return;
    }
    send(response, { error: "not_found" }, 404);
  }
  const server = createServer((request, response) => {
    void handle(request, response).catch(() => response.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const client = new OpenIdGitHubConnectionOAuth(
    configuration,
    connectionTestEnvironment.GITHUB_APP_CLIENT_SECRET,
    new Issuer({
      issuer: origin,
      authorization_endpoint: origin + "/authorize",
      token_endpoint: origin + "/token",
    }),
    origin + "/user",
  );
  return {
    origin,
    configuration,
    client,
    calls,
    setAccount(id: number, login: string): void {
      account = { id, login };
    },
    setAccessTokenLifetime(seconds: number | undefined): void {
      tokenLifetimeSeconds = seconds;
    },
    stallNextBody(endpoint: "token" | "user") {
      const entered = connectionTestGate(),
        closed = connectionTestGate();
      let observed = false,
        disconnected = false;
      nextBodyStall = {
        endpoint,
        entered() {
          observed = true;
          entered.open();
        },
        closed() {
          disconnected = true;
          closed.open();
        },
      };
      return {
        entered: entered.promise,
        closed: closed.promise,
        hasEntered: () => observed,
        hasClosed: () => disconnected,
      };
    },
    pauseExchange() {
      const entered = connectionTestGate(),
        released = connectionTestGate();
      let observed = false;
      nextExchange = async () => {
        observed = true;
        entered.open();
        await released.promise;
      };
      return {
        entered: entered.promise,
        hasEntered: () => observed,
        release: released.open,
      };
    },
    async authorize(url: string) {
      const response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(2_000),
      });
      assert.equal(response.status, 303);
      const location = response.headers.get("location");
      assert.ok(location);
      await response.body?.cancel();
      const destination = new URL(location);
      const state = destination.searchParams.get("state"),
        code = destination.searchParams.get("code");
      assert.ok(state && code);
      return { state, result: { kind: "code" as const, code } };
    },
    refreshTransport: ((input, init) => {
      const url = new URL(
        typeof input === "string" || input instanceof URL ? input : input.url,
      );
      assert.equal(url.href, "https://github.com/login/oauth/access_token");
      return fetch(origin + "/token", init);
    }) satisfies typeof fetch,
    close(): Promise<void> {
      closePromise ??= new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      });
      return closePromise;
    },
  };
}
