import assert from "node:assert/strict";
import test from "node:test";
import {
  isTransientLoopbackDisconnect,
  SERVER_RECOVERY_TIMEOUT_MS,
  warmAccountsRoutes,
} from "./warm-accounts-routes.ts";
import { navigateWithNextRestartRecovery } from "./tests/support.ts";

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

test("warms both account routes with the exact unauthenticated fixture response", async () => {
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
});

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

test("recovers from a Node fetch TypeError with an explicit socket cause and retries only the read", async () => {
  const originalFetch = globalThis.fetch;
  const requested: string[] = [];
  let accessAttempts = 0;
  globalThis.fetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const path = requestUrl(input).pathname;
    requested.push(path);
    if (path === "/api/health") assert.equal(init?.redirect, "error");
    if (path === "/api/dashboard/accounts/access" && accessAttempts++ === 0)
      throw new TypeError("fetch failed", {
        cause: Object.assign(new Error("socket closed"), { code: "ECONNRESET" }),
      });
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
});

test("reports the final transient error as the cause after the bounded retries", async () => {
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
});

test("shares transient loopback classification across fetch and browser navigation", () => {
  assert.equal(
    isTransientLoopbackDisconnect(new Error("net::ERR_CONNECTION_CLOSED")),
    true,
  );
  assert.equal(
    isTransientLoopbackDisconnect(
      Object.assign(new Error("socket closed"), { code: "ECONNRESET" }),
    ),
    true,
  );
  assert.equal(
    isTransientLoopbackDisconnect(new TypeError("Failed to fetch")),
    false,
  );
  assert.equal(
    isTransientLoopbackDisconnect(
      new TypeError("fetch failed: invalid credentials"),
    ),
    false,
  );
  assert.equal(
    isTransientLoopbackDisconnect(
      new TypeError("fetch failed: server returned 500"),
    ),
    false,
  );
  assert.equal(
    isTransientLoopbackDisconnect(
      new TypeError("fetch failed: ECONNRESET"),
    ),
    true,
  );
  assert.equal(
    isTransientLoopbackDisconnect(
      new TypeError("fetch failed", {
        cause: Object.assign(new Error("certificate validation failed"), {
          code: "ERR_TLS_CERT_ALTNAME_INVALID",
        }),
      }),
    ),
    false,
  );
  assert.equal(
    isTransientLoopbackDisconnect(new TypeError("invalid response shape")),
    false,
  );
  assert.equal(
    isTransientLoopbackDisconnect(
      new TypeError("fetch response is not JSON"),
    ),
    false,
  );
});

test("recovers a read-only browser navigation after the loopback server restarts", async () => {
  const originalBaseUrl = process.env.ACCOUNTS_REFERENCE_E2E_BASE_URL;
  const originalFetch = globalThis.fetch;
  process.env.ACCOUNTS_REFERENCE_E2E_BASE_URL = "http://127.0.0.1:43127";
  let navigationAttempts = 0;
  let healthChecks = 0;
  globalThis.fetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    assert.equal(requestUrl(input).pathname, "/api/health");
    assert.equal(init?.redirect, "error");
    healthChecks += 1;
    return jsonResponse({ status: "ok" });
  }) as typeof fetch;
  try {
    await navigateWithNextRestartRecovery(async () => {
      navigationAttempts += 1;
      if (navigationAttempts === 1)
        throw new Error("net::ERR_CONNECTION_RESET");
    });
    assert.equal(navigationAttempts, 2);
    assert.equal(healthChecks, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalBaseUrl === undefined)
      delete process.env.ACCOUNTS_REFERENCE_E2E_BASE_URL;
    else process.env.ACCOUNTS_REFERENCE_E2E_BASE_URL = originalBaseUrl;
  }
});

test("does not accept browser health after the per-restart recovery deadline", async () => {
  const originalBaseUrl = process.env.ACCOUNTS_REFERENCE_E2E_BASE_URL;
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let now = 1_000;
  let navigationAttempts = 0;
  let healthChecks = 0;
  process.env.ACCOUNTS_REFERENCE_E2E_BASE_URL = "http://127.0.0.1:43127";
  Date.now = () => now;
  globalThis.fetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    assert.equal(requestUrl(input).pathname, "/api/health");
    assert.equal(init?.redirect, "error");
    healthChecks += 1;
    now += SERVER_RECOVERY_TIMEOUT_MS + 1;
    return jsonResponse({ status: "ok" });
  }) as typeof fetch;
  try {
    await assert.rejects(
      navigateWithNextRestartRecovery(async () => {
        navigationAttempts += 1;
        throw new Error("net::ERR_CONNECTION_RESET");
      }),
      /accounts_reference_e2e_next_restart_recovery_timeout/,
    );
    assert.equal(navigationAttempts, 1);
    assert.equal(healthChecks, 1);
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
    if (originalBaseUrl === undefined)
      delete process.env.ACCOUNTS_REFERENCE_E2E_BASE_URL;
    else process.env.ACCOUNTS_REFERENCE_E2E_BASE_URL = originalBaseUrl;
  }
});

test("does not retry a non-transient browser navigation failure", async () => {
  const originalBaseUrl = process.env.ACCOUNTS_REFERENCE_E2E_BASE_URL;
  const originalFetch = globalThis.fetch;
  process.env.ACCOUNTS_REFERENCE_E2E_BASE_URL = "http://127.0.0.1:43127";
  let navigationAttempts = 0;
  let healthChecks = 0;
  globalThis.fetch = (async () => {
    healthChecks += 1;
    return jsonResponse({ status: "ok" });
  }) as typeof fetch;
  try {
    await assert.rejects(
      navigateWithNextRestartRecovery(async () => {
        navigationAttempts += 1;
        throw new Error("application route returned an invalid response");
      }),
      /application route returned an invalid response/,
    );
    assert.equal(navigationAttempts, 1);
    assert.equal(healthChecks, 0);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalBaseUrl === undefined)
      delete process.env.ACCOUNTS_REFERENCE_E2E_BASE_URL;
    else process.env.ACCOUNTS_REFERENCE_E2E_BASE_URL = originalBaseUrl;
  }
});

test("bounds both route warmups, retries and health polling by one deadline", async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let now = 1_000;
  let accessAttempts = 0;
  let limitsAttempts = 0;
  let healthAttempts = 0;
  Date.now = () => now;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = requestUrl(input).pathname;
    if (path === "/api/health") {
      healthAttempts += 1;
      now += 25_000;
      return jsonResponse({ status: "ok" });
    }
    if (path.endsWith("/access")) {
      accessAttempts += 1;
      now += 5_000;
      if (accessAttempts < 3)
        throw new TypeError("fetch failed: ECONNRESET");
      return jsonResponse({ status: "invalid" });
    }
    limitsAttempts += 1;
    now += 5_000;
    throw new TypeError("fetch failed: ECONNRESET");
  }) as typeof fetch;
  try {
    await assert.rejects(
      warmAccountsRoutes("http://127.0.0.1:43127"),
      /accounts_reference_e2e_route_warmup_deadline_exceeded/,
    );
    assert.equal(accessAttempts, 3);
    assert.equal(limitsAttempts, 2);
    assert.equal(healthAttempts, 4);
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
  }
});

test("does not accept a health response after the per-restart recovery deadline", async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let now = 1_000;
  let healthAttempts = 0;
  Date.now = () => now;
  globalThis.fetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    if (requestUrl(input).pathname === "/api/health") {
      assert.equal(init?.redirect, "error");
      healthAttempts += 1;
      now += 31_000;
      return jsonResponse({ status: "ok" });
    }
    throw new TypeError("fetch failed: ECONNRESET");
  }) as typeof fetch;
  try {
    await assert.rejects(
      warmAccountsRoutes("http://127.0.0.1:43127"),
      /accounts_reference_e2e_next_restart_recovery_timeout/,
    );
    assert.equal(healthAttempts, 1);
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
  }
});

test("does not accept a successful route response after the shared warmup deadline", async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let now = 1_000;
  let accessAttempts = 0;
  let limitsAttempts = 0;
  Date.now = () => now;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = requestUrl(input).pathname;
    if (path.endsWith("/access")) {
      accessAttempts += 1;
      return jsonResponse({ status: "invalid" });
    }
    if (path.endsWith("/limits")) {
      limitsAttempts += 1;
      now += 120_001;
      return jsonResponse({ status: "invalid" });
    }
    throw new Error("unexpected_health_request");
  }) as typeof fetch;
  try {
    await assert.rejects(
      warmAccountsRoutes("http://127.0.0.1:43127"),
      /accounts_reference_e2e_route_warmup_deadline_exceeded/,
    );
    assert.equal(accessAttempts, 1);
    assert.equal(limitsAttempts, 1);
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
  }
});

test("does not retry non-transient route failures", async () => {
  const originalFetch = globalThis.fetch;
  const failure = new TypeError("fetch failed", {
    cause: Object.assign(new Error("certificate validation failed"), {
      code: "ERR_TLS_CERT_ALTNAME_INVALID",
    }),
  });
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

test("does not retry an application error that wraps a socket failure", async () => {
  const originalFetch = globalThis.fetch;
  const socket = Object.assign(new Error("socket closed"), {
    code: "ECONNRESET",
  });
  const failure = new Error("application rejected", { cause: socket });
  let attempts = 0;
  globalThis.fetch = (async () => {
    attempts += 1;
    throw failure;
  }) as typeof fetch;
  try {
    assert.equal(isTransientLoopbackDisconnect(failure), false);
    assert.equal(
      isTransientLoopbackDisconnect(
        new TypeError("fetch failed", { cause: socket }),
      ),
      true,
    );
    await assert.rejects(
      warmAccountsRoutes("http://127.0.0.1:43127"),
      (error: unknown) => error === failure,
    );
    assert.equal(attempts, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
