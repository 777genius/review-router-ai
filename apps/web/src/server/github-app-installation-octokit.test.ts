import { generateKeyPairSync } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGitHubAppInstallationOctokit } from "./github-app-installation-octokit";
import type { PrMonitorScope } from "./pr-monitor/adapters/access";
import { createInstallationTransport } from "./pr-monitor/adapters/installation-transport";

const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();
const permissions = {
  actions: "read",
  checks: "read",
  pull_requests: "read",
  statuses: "read",
} as const;
const host = { createInstallationOctokit: createGitHubAppInstallationOctokit };
const readPath = "/repos/example/project/pulls";
type Call = { url: string; init: RequestInit };
let calls: Call[];
let respond: (call: Call) => Response | Promise<Response>;

function scope(repositoryId = 19n, installationId = 7n) {
  return {
    repository: {
      id: "selected-repository",
      owner: "example",
      name: "project",
      selected: true,
      archived: false,
      githubRepositoryId: repositoryId,
      installation: { status: "active", githubInstallationId: installationId },
    },
  } satisfies Pick<PrMonitorScope, "repository">;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function payload(call: Call) {
  const value: unknown =
    call.init.body === undefined ? {} : JSON.parse(String(call.init.body));
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Fixture expected a JSON object");
  }
  return value as Record<string, unknown>;
}

function tokenBody(extra: Readonly<Record<string, unknown>> = {}) {
  return {
    token: "TEST_REPOSITORY_TOKEN",
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    repository_selection: "selected",
    repositories: [{ id: 19 }],
    permissions: { ...permissions, metadata: "read" },
    ...extra,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  calls = [];
  vi.stubEnv("GITHUB_APP_ID", "990001");
  vi.stubEnv("GITHUB_APP_PRIVATE_KEY", privateKey);
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("REVIEW_ROUTER_SKILLS_E2E", "1");
  vi.stubEnv(
    "DATABASE_URL",
    "postgres://fixture@127.0.0.1/review_router_accounts_reference_e2e_test",
  );
  vi.stubEnv("REVIEW_ROUTER_GITHUB_APP_TEST_ORIGIN", "http://127.0.0.1:32123");
  respond = (call) =>
    call.init.method === "POST" ? json(tokenBody(), 201) : json([]);
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const call = { url: String(input), init: init ?? {} };
      calls.push(call);
      return respond(call);
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("real Octokit repository-scoped installation reads", () => {
  it("mints one exact read grant through the existing guarded transport, then reuses it for this reader", async () => {
    const transport = await createInstallationTransport(host, scope());
    expect(calls).toHaveLength(0);
    const firstController = new AbortController();
    await transport({
      path: readPath,
      headers: {},
      signal: firstController.signal,
    });
    firstController.abort();
    await transport({
      path: "/repos/example/project/actions/runs/91/attempts/1/jobs",
      headers: {},
    });
    const posts = calls.filter((call) => call.init.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.url).toBe(
      "http://127.0.0.1:32123/app/installations/7/access_tokens",
    );
    expect(payload(posts[0]!)).toEqual({ repository_ids: [19], permissions });
    expect(new Headers(posts[0]?.init.headers).get("authorization")).toMatch(
      /^bearer [^.]+\.[^.]+\.[^.]+$/u,
    );
    for (const call of calls) {
      expect(call.init.redirect).toBe("error");
      expect(call.init.signal).toBeInstanceOf(AbortSignal);
    }
    expect(calls.filter((call) => call.init.method === "GET")).toHaveLength(2);
    expect(calls.at(-1)?.init.signal?.aborted).toBe(false);
  });

  it.each([
    "/repos/example/project/actions/runs/91/attempts/1/jobs",
    `/repos/example/project/commits/${"a".repeat(40)}/check-runs`,
  ])(
    "cannot read a renamed replacement repository through %s",
    async (path) => {
      let grant: readonly number[] = [];
      let currentRepositoryId = 19;
      respond = (call) => {
        if (call.init.method === "POST") {
          const requested = payload(call).repository_ids;
          grant = Array.isArray(requested) ? requested : [19, 20];
          return json(
            tokenBody({ repositories: grant.map((id) => ({ id })) }),
            201,
          );
        }
        return grant.includes(currentRepositoryId)
          ? json({ privateRepository: currentRepositoryId })
          : json({ message: "Not Found" }, 404);
      };
      const transport = await createInstallationTransport(host, scope());
      expect((await transport({ path: readPath, headers: {} })).status).toBe(
        200,
      );
      currentRepositoryId = 20;
      expect(await transport({ path, headers: {} })).toEqual({
        status: 404,
        headers: {},
        body: null,
      });
    },
  );

  it.each([
    { repositories: undefined },
    { repositories: [{ id: 20 }] },
    { repositories: [{ id: 19 }, { id: 20 }] },
    { permissions: { ...permissions, actions: "write" } },
    { permissions: { ...permissions, contents: "write" } },
    { permissions: { actions: "read" } },
  ])(
    "refuses a provider token response outside the exact requested authority: %j",
    async (extra) => {
      respond = (call) =>
        call.init.method === "POST" ? json(tokenBody(extra), 201) : json([]);
      const transport = await createInstallationTransport(host, scope());
      await expect(transport({ path: readPath, headers: {} })).rejects.toThrow(
        /installation_token_(repository_scope|permissions)_mismatch/u,
      );
      expect(calls.every((call) => call.init.method === "POST")).toBe(true);
    },
  );

  it.each([0n, -1n, 9_007_199_254_740_993n])(
    "rejects an invalid or unsafe repository ID %s before any provider request",
    async (id) => {
      const transport = await createInstallationTransport(host, scope(id));
      await expect(transport({ path: readPath, headers: {} })).rejects.toThrow(
        "github_repository_id_invalid",
      );
      expect(calls).toHaveLength(0);
    },
  );

  it("preserves the existing lazy broad factory for unrelated legacy callers", async () => {
    const legacy = await createGitHubAppInstallationOctokit("7");
    expect(calls).toHaveLength(0);
    await legacy.request(`GET ${readPath}`);
    expect(payload(calls[0]!)).not.toHaveProperty("repository_ids");
  });

  it("does not reuse a rejected oversized grant through the SDK's response-eliding auth cache", async () => {
    let oversized = true;
    respond = (call) =>
      call.init.method === "POST"
        ? json(
            tokenBody({
              repositories: oversized ? [{ id: 19 }, { id: 20 }] : [{ id: 19 }],
            }),
            201,
          )
        : json([]);
    const denied = await createInstallationTransport(host, scope());
    await expect(denied({ path: readPath, headers: {} })).rejects.toThrow(
      "installation_token_repository_scope_mismatch",
    );
    oversized = false;
    expect((await denied({ path: readPath, headers: {} })).status).toBe(200);
    expect(calls.filter((call) => call.init.method === "POST")).toHaveLength(2);
    expect(calls.filter((call) => call.init.method === "GET")).toHaveLength(1);
  });

  it("cancels the caller wait but leaves the shared token POST available to another reader", async () => {
    const entered = deferred<AbortSignal | null | undefined>();
    const release = deferred<Response>();
    respond = async (call) => {
      if (call.init.method !== "POST") return json([]);
      entered.resolve(call.init.signal);
      return new Promise<Response>((resolve, reject) => {
        const signal = call.init.signal;
        const aborted = () => reject(signal?.reason);
        signal?.addEventListener("abort", aborted, { once: true });
        release.promise
          .then(resolve, reject)
          .finally(() => signal?.removeEventListener("abort", aborted));
      });
    };
    const controller = new AbortController();
    const transport = await createInstallationTransport(host, scope());
    const pending = transport({
      path: readPath,
      headers: {},
      signal: controller.signal,
    });
    let outcome: unknown = "pending";
    const settled = pending.then(
      () => {
        outcome = "fulfilled";
      },
      (error: unknown) => {
        outcome = error;
      },
    );
    const tokenSignal = await Promise.race([
      entered.promise,
      pending.then(() => {
        throw new Error("Transport settled before the fixture token request");
      }),
    ]);
    const second = await createInstallationTransport(host, scope());
    const secondPending = second({ path: readPath, headers: {} });
    await setImmediate();
    controller.abort(new DOMException("Caller stopped", "AbortError"));
    await setImmediate();
    try {
      expect(tokenSignal?.aborted).toBe(false);
      expect(outcome).toBe(controller.signal.reason);
      expect(calls.some((call) => call.init.method === "GET")).toBe(false);
    } finally {
      release.resolve(json(tokenBody(), 201));
      await settled;
      expect((await secondPending).status).toBe(200);
    }
    expect(calls.filter((call) => call.init.method === "POST")).toHaveLength(1);
    expect(calls.filter((call) => call.init.method === "GET")).toHaveLength(1);
  });

  it("bounds a second auth-cache waiter without aborting the first caller's token request", async () => {
    const entered = deferred<AbortSignal | null | undefined>();
    const release = deferred<Response>();
    respond = (call) => {
      if (call.init.method !== "POST") return json([]);
      entered.resolve(call.init.signal);
      return release.promise;
    };
    const firstController = new AbortController();
    const first = await createInstallationTransport(host, scope());
    const firstPending = first({
      path: readPath,
      headers: {},
      signal: firstController.signal,
    });
    const tokenSignal = await Promise.race([
      entered.promise,
      firstPending.then(() => {
        throw new Error("Transport settled before the fixture token request");
      }),
    ]);
    const secondController = new AbortController();
    const second = await createInstallationTransport(host, scope());
    let outcome: unknown = "pending";
    const secondPending = second({
      path: readPath,
      headers: {},
      signal: secondController.signal,
    }).then(
      () => {
        outcome = "fulfilled";
      },
      (error: unknown) => {
        outcome = error;
      },
    );
    await setImmediate();
    secondController.abort(
      new DOMException("Second caller stopped", "AbortError"),
    );
    await setImmediate();
    try {
      expect(outcome).toBe(secondController.signal.reason);
      expect(tokenSignal?.aborted).toBe(false);
      expect(calls.filter((call) => call.init.method === "POST")).toHaveLength(
        1,
      );
    } finally {
      release.resolve(json(tokenBody(), 201));
      await Promise.all([firstPending, secondPending]);
    }
    expect(calls.filter((call) => call.init.method === "GET")).toHaveLength(1);
  });

  it("does not issue a token for an already cancelled read", async () => {
    const controller = new AbortController();
    controller.abort(new DOMException("Already stopped", "AbortError"));
    const transport = await createInstallationTransport(host, scope());
    await expect(
      transport({ path: readPath, headers: {}, signal: controller.signal }),
    ).rejects.toBe(controller.signal.reason);
    expect(calls).toHaveLength(0);
  });

  it("applies the operation's 20-second deadline while the real token POST is still pending", async () => {
    const deadline = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(deadline.signal);
    const entered = deferred<AbortSignal | null | undefined>();
    const release = deferred<Response>();
    respond = (call) => {
      if (call.init.method !== "POST") return json([]);
      entered.resolve(call.init.signal);
      return release.promise;
    };
    const transport = await createInstallationTransport(host, scope());
    const pending = transport({ path: readPath, headers: {} });
    const tokenSignal = await Promise.race([
      entered.promise,
      pending.then(() => {
        throw new Error("Transport settled before the fixture token request");
      }),
    ]);
    const reason = new DOMException("Read deadline exceeded", "TimeoutError");
    const rejected = expect(pending).rejects.toBe(reason);
    deadline.abort(reason);
    // Observe the settled operation before releasing the deliberately delayed provider.
    try {
      await rejected;
      expect(timeout).toHaveBeenCalledWith(20_000);
      expect(tokenSignal?.aborted).toBe(true);
      expect(calls.some((call) => call.init.method === "GET")).toBe(false);
    } finally {
      release.resolve(json(tokenBody(), 201));
      await setImmediate();
    }
  });

  it("bounds a delayed GET, removes its abort listener and withholds its late private response", async () => {
    const entered = deferred<AbortSignal | null | undefined>();
    const release = deferred<Response>();
    respond = (call) => {
      if (call.init.method === "POST") return json(tokenBody(), 201);
      entered.resolve(call.init.signal);
      return release.promise;
    };
    const controller = new AbortController();
    const transport = await createInstallationTransport(host, scope());
    const pending = transport({
      path: readPath,
      headers: {},
      signal: controller.signal,
    });
    const signal = await Promise.race([
      entered.promise,
      pending.then(() => {
        throw new Error("Transport settled before the fixture GET request");
      }),
    ]);
    if (!signal) throw new Error("SDK GET must receive the caller signal");
    const remove = vi.spyOn(signal, "removeEventListener");
    let outcome: unknown = "pending";
    const settled = pending.then(
      (value) => {
        outcome = value;
      },
      (error: unknown) => {
        outcome = error;
      },
    );
    controller.abort(new DOMException("Stopped GET", "AbortError"));
    await setImmediate();
    try {
      expect(outcome).toBe(controller.signal.reason);
      expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
    } finally {
      release.resolve(json({ private: "LATE_PRIVATE_PAYLOAD" }));
      await settled;
      await setImmediate();
    }
    expect(outcome).toBe(controller.signal.reason);
  });
});
