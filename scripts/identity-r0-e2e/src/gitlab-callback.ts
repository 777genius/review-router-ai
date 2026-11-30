/**
 * One exact loopback sink for native provider protocol negatives. It is separate
 * from the product callback and never establishes a ReviewRouter principal.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { gitLabTestProfile } from "./gitlab-profile.ts";

export interface GitLabProtocolCallback {
  readonly code: Promise<string>;
  close(): Promise<void>;
}

/** Admit exactly one matching state/code return within the original finite wait. */
export async function startGitLabProtocolCallback(
  state: string,
  signal: AbortSignal,
): Promise<GitLabProtocolCallback> {
  assert.match(state, /^[A-Za-z0-9_-]{43}$/u);
  signal.throwIfAborted();
  let resolveCode: (value: string) => void = () => undefined;
  let rejectCode: (error: Error) => void = () => undefined;
  let settled = false;
  const code = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  // The browser operation can fail before its caller awaits the callback.
  void code.catch(() => undefined);
  const fail = (): void => {
    if (!settled) {
      settled = true;
      rejectCode(new Error("gitlab_fixture_callback_refused"));
    }
  };
  const timeout = setTimeout(fail, 30_000);
  timeout.unref();
  signal.addEventListener("abort", fail, { once: true });
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; frame-ancestors 'none'",
    );
    try {
      assert.equal(request.method, "GET");
      assert.equal(request.headers.host, "127.0.0.1:18186");
      assert.ok(request.url !== undefined && request.url.length <= 8_192);
      const target = new URL(
        request.url,
        gitLabTestProfile.protocolCallbackUrl,
      );
      assert.equal(target.origin, "http://127.0.0.1:18186");
      if (target.pathname === "/favicon.ico") {
        response.writeHead(404).end();
        return;
      }
      assert.equal(target.pathname, "/gitlab-native-callback");
      assert.ok(!settled && !signal.aborted);
      const keys = [...target.searchParams.keys()].sort();
      assert.deepEqual(keys, ["code", "state"]);
      assert.equal(target.searchParams.get("state"), state);
      const value = target.searchParams.get("code");
      assert.ok(
        value !== null &&
          value.length >= 16 &&
          value.length <= 8_000 &&
          /^[A-Za-z0-9_-]+$/u.test(value),
      );
      settled = true;
      clearTimeout(timeout);
      signal.removeEventListener("abort", fail);
      response.writeHead(200).end("GitLab protocol return received.");
      resolveCode(value);
    } catch {
      fail();
      response.writeHead(400).end("GitLab protocol return refused.");
    }
  });
  server.requestTimeout = 5_000;
  server.headersTimeout = 5_000;
  server.keepAliveTimeout = 1_000;
  server.maxConnections = 4;
  server.on("error", fail);
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> =>
    (closing ??= (async () => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", fail);
      fail();
      server.closeAllConnections();
      if (!server.listening) return;
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    })());
  try {
    await new Promise<void>((resolve, reject) => {
      const failed = (error: Error): void => {
        reject(error);
      };
      server.once("error", failed);
      server.listen(18186, "127.0.0.1", () => {
        server.removeListener("error", failed);
        resolve();
      });
    });
    signal.throwIfAborted();
    return { code, close };
  } catch (error) {
    const primary = new Error("gitlab_fixture_callback_start_failed", {
      cause: error,
    });
    try {
      await close();
    } catch (cleanup) {
      throw new AggregateError(
        [primary, cleanup],
        "gitlab_fixture_callback_start_cleanup_failed",
        { cause: cleanup },
      );
    }
    throw primary;
  }
}
