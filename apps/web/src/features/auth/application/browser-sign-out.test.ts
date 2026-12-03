import assert from "node:assert/strict";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

type Reply =
  | { status: number; body: Record<string, string> }
  | { disconnect: true };

const csrf = "TEST_owned_sign_out_csrf";
const navigate = vi.fn();
const calls: { path: string; form: URLSearchParams | null }[] = [];
const serverFailures: unknown[] = [];
let origin: string;
let reply: Reply;
let endSession: (typeof import("./browser-sign-out"))["endBrowserSession"];
const actualFetch = globalThis.fetch;

async function handle(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (request.method === "GET" && request.url === "/api/auth/csrf") {
    calls.push({ path: request.url, form: null });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ csrfToken: csrf }));
    return;
  }
  assert.equal(request.method, "POST");
  assert.equal(request.url, "/api/auth/signout");
  assert.equal(
    request.headers["content-type"],
    "application/x-www-form-urlencoded",
  );
  let body = "";
  for await (const chunk of request) {
    assert.ok(typeof chunk === "string" || Buffer.isBuffer(chunk));
    body += chunk.toString();
    assert.ok(body.length <= 4_096);
  }
  const form = new URLSearchParams(body);
  assert.equal(form.get("csrfToken"), csrf);
  assert.equal(form.get("callbackUrl"), "/");
  assert.equal(form.get("json"), "true");
  calls.push({ path: request.url, form });
  if ("disconnect" in reply) {
    response.destroy();
    return;
  }
  response.writeHead(reply.status, { "content-type": "application/json" });
  response.end(JSON.stringify(reply.body));
}

const server = createServer((request, response) => {
  void handle(request, response).catch((error: unknown) => {
    serverFailures.push(error);
    response.destroy();
  });
});

beforeAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = `http://127.0.0.1:${address.port}`;
  vi.stubEnv("NEXTAUTH_URL", origin + "/api/auth");
  vi.stubGlobal("window", {
    location: { origin, href: origin + "/connections", assign: navigate },
  });
  // Resolve browser-relative URLs; every response still comes from owned TCP.
  vi.stubGlobal("fetch", ((input, init) => {
    const url = new URL(
      typeof input === "string" || input instanceof URL ? input : input.url,
      origin,
    );
    assert.equal(url.origin, origin);
    return actualFetch(url, { ...init, signal: AbortSignal.timeout(2_000) });
  }) satisfies typeof fetch);
  ({ endBrowserSession: endSession } = await import("./browser-sign-out"));
});

beforeEach(() => {
  navigate.mockClear();
  calls.length = 0;
  serverFailures.length = 0;
});

afterAll(async () => {
  try {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

describe.sequential("public NextAuth browser sign-out HTTP handling", () => {
  it("does not navigate after actual HTTP 503 or a lost response", async () => {
    reply = { status: 503, body: { error: "sign_out_unavailable" } };
    await expect(endSession("/")).rejects.toThrow("sign_out_unavailable");
    reply = { disconnect: true };
    await expect(endSession("/")).rejects.toThrow();
    expect(navigate).not.toHaveBeenCalled();
    expect(calls.map((call) => call.path)).toEqual([
      "/api/auth/csrf",
      "/api/auth/signout",
      "/api/auth/csrf",
      "/api/auth/signout",
    ]);
    expect(serverFailures).toEqual([]);
  });

  it("navigates only for a successful same-origin return", async () => {
    reply = { status: 200, body: { url: origin + "/" } };
    await endSession("/");
    expect(navigate).toHaveBeenCalledExactlyOnceWith(origin + "/");
    reply = { status: 200, body: { url: "https://foreign.example.test/" } };
    await expect(endSession("/")).rejects.toThrow(
      "sign_out_destination_invalid",
    );
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(4);
    expect(serverFailures).toEqual([]);
  });
});
