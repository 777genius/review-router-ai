import assert from "node:assert/strict";
import test from "node:test";
import { warmAccountsRoutes } from "./warm-accounts-routes.ts";

function requestUrl(input: RequestInfo | URL): URL {
  if (input instanceof URL) return input;
  if (typeof input === "string") return new URL(input);
  return new URL(input.url);
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test(
  "warms both account routes with the exact unauthenticated fixture response",
  async () => {
    const originalFetch = globalThis.fetch;
    const requested: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requested.push(requestUrl(input).pathname);
      return jsonResponse({ status: "invalid" });
    }) as typeof fetch;
    try {
      assert.deepEqual(await warmAccountsRoutes("http://127.0.0.1:43127"), [
        "accounts-access-route-warmed",
        "accounts-limits-route-warmed",
      ]);
      assert.deepEqual(requested, [
        "/api/dashboard/accounts/access",
        "/api/dashboard/accounts/limits",
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  },
);

test("rejects non-loopback origins before issuing a request", async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = (async () => {
    requests += 1;
    return jsonResponse({ status: "invalid" });
  }) as typeof fetch;
  try {
    await assert.rejects(
      warmAccountsRoutes("https://example.com"),
      /accounts_reference_e2e_route_warmup_requires_loopback/,
    );
    assert.equal(requests, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test(
  "recovers from a plain Node fetch TypeError and retries only the read",
  async () => {
    const originalFetch = globalThis.fetch;
    const requested: string[] = [];
    let accessAttempts = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const path = requestUrl(input).pathname;
      requested.push(path);
      if (path === "/api/dashboard/accounts/access" && accessAttempts++ === 0)
        throw new TypeError("fetch failed");
      return jsonResponse(
        path === "/api/health" ? { status: "ok" } : { status: "invalid" },
      );
    }) as typeof fetch;
    try {
      assert.deepEqual(await warmAccountsRoutes("http://127.0.0.1:43127"), [
        "accounts-access-route-warmed",
        "accounts-limits-route-warmed",
      ]);
      assert.deepEqual(requested, [
        "/api/dashboard/accounts/access",
        "/api/health",
        "/api/dashboard/accounts/access",
        "/api/dashboard/accounts/limits",
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  },
);

test(
  "reports the final transient error as the cause after the bounded retries",
  async () => {
    const originalFetch = globalThis.fetch;
    let attempts = 0;
    let lastError: TypeError | undefined;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const path = requestUrl(input).pathname;
      if (path === "/api/health") return jsonResponse({ status: "ok" });
      attempts += 1;
      lastError = new TypeError("fetch failed: ECONNRESET");
      throw lastError;
    }) as typeof fetch;
    try {
      await assert.rejects(
        warmAccountsRoutes("http://127.0.0.1:43127"),
        (error: unknown) =>
          error instanceof Error &&
          error.message ===
            "accounts_reference_e2e_access_route_warmup_retries_exhausted" &&
          error.cause === lastError,
      );
      assert.equal(attempts, 3);
    } finally {
      globalThis.fetch = originalFetch;
    }
  },
);

test("does not retry non-transient route failures", async () => {
  const originalFetch = globalThis.fetch;
  const failure = new TypeError("fetch failed: certificate validation failed");
  let attempts = 0;
  globalThis.fetch = (async () => {
    attempts += 1;
    throw failure;
  }) as typeof fetch;
  try {
    await assert.rejects(
      warmAccountsRoutes("http://127.0.0.1:43127"),
      (error: unknown) => error === failure,
    );
    assert.equal(attempts, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
