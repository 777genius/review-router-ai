// TEST-only preload. Public HTTP clients may reach only literal loopback hosts.
// The controlled consent page is fulfilled in Chromium, never by GitHub.
import { appendFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import {
  classifyServerNetworkOwner,
  classifyServerNetworkTarget,
} from "../identity-r0-e2e/src/actual-web-evidence.ts";
import { offlineCatalogTarget } from "./identity-public-catalog-fixture.ts";

const loopback = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);
const networkLog = process.env.IDENTITY_CONNECTIONS_UI_NETWORK_LOG;
if (!networkLog)
  throw new Error("identity_connections_ui_network_log_required");

function refuse(
  developmentProbe: boolean,
  transport: "fetch" | "http",
  target: ReturnType<typeof classifyServerNetworkTarget>,
): never {
  appendFileSync(
    networkLog!,
    JSON.stringify({
      kind: developmentProbe ? "next-development-probe" : "external-request",
      transport,
      target,
      owner: classifyServerNetworkOwner(new Error().stack),
    }) + "\n",
    { mode: 0o600 },
  );
  throw new Error("identity_connections_ui_external_http_blocked");
}

const catalogFixtureLog =
  process.env.IDENTITY_CONNECTIONS_UI_CATALOG_FIXTURE_LOG;
const originalFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  // Actual-host qualification exercises the genuine catalog fallback. This
  // exact read-only TEST response never calls the underlying network client.
  const catalog = catalogFixtureLog ? offlineCatalogTarget(input, init) : null;
  if (catalog !== null && catalogFixtureLog) {
    try {
      init?.signal?.throwIfAborted();
      appendFileSync(catalogFixtureLog, catalog + "\n", { mode: 0o600 });
      return Promise.resolve(new Response(null, { status: 503 }));
    } catch (error) {
      return Promise.reject(error);
    }
  }
  const url = new URL(
    typeof input === "string" || input instanceof URL ? input : input.url,
  );
  if (!loopback.has(url.hostname)) {
    const probe =
      url.href === "https://registry.npmjs.org/-/package/next/dist-tags" &&
      (init?.method ?? (input instanceof Request ? input.method : "GET")) ===
        "GET";
    try {
      refuse(probe, "fetch", classifyServerNetworkTarget(url.hostname, probe));
    } catch (error) {
      return Promise.reject(error);
    }
  }
  return originalFetch(input, init);
};

function field(value: unknown, name: string): unknown {
  return value !== null && typeof value === "object"
    ? Reflect.get(value, name)
    : undefined;
}

function allowHttp(arguments_: readonly unknown[]): void {
  const first = arguments_[0];
  const url =
    typeof first === "string" || first instanceof URL ? new URL(first) : null;
  const options = url === null ? first : arguments_[1];
  if (field(options, "socketPath") !== undefined)
    refuse(false, "http", "unix-socket");
  const hostname =
    field(options, "hostname") ??
    field(options, "host") ??
    url?.hostname ??
    "localhost";
  if (typeof hostname !== "string" || !loopback.has(hostname))
    refuse(false, "http", classifyServerNetworkTarget(hostname));
}

function guard<T extends (...values: never[]) => unknown>(original: T): T {
  return new Proxy(original, {
    apply(target, receiver: unknown, arguments_: unknown[]) {
      allowHttp(arguments_);
      return Reflect.apply(target, receiver, arguments_);
    },
  });
}

http.request = guard(http.request);
http.get = guard(http.get);
https.request = guard(https.request);
https.get = guard(https.get);
syncBuiltinESMExports();
