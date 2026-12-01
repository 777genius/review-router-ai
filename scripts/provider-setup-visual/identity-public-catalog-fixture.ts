// TEST-only transport boundary for the two public, unauthenticated catalogs.
import assert from "node:assert/strict";
import { lstatSync, readFileSync } from "node:fs";

export function offlineCatalogTarget(
  input: Parameters<typeof fetch>[0],
  init?: RequestInit,
): "models-dev" | "openrouter" | null {
  if (typeof input !== "string" && !(input instanceof URL)) return null;
  const url = String(input);
  const target =
    url === "https://models.dev/api.json"
      ? "models-dev"
      : url === "https://openrouter.ai/api/v1/models"
        ? "openrouter"
        : null;
  if (
    target === null ||
    (init?.method !== undefined && init.method !== "GET") ||
    init?.body != null ||
    init?.redirect !== "error" ||
    init.credentials !== "omit"
  )
    return null;
  const headers = new Headers(init.headers);
  let count = 0;
  headers.forEach(() => {
    count += 1;
  });
  return count === 2 &&
    headers.get("accept") === "application/json" &&
    headers.get("user-agent") === "ReviewRouter public-model-catalog/1.0"
    ? target
    : null;
}

/** Separate from the network-violation log: no remote transport is invoked. */
export function parseOfflineCatalogReceipts(raw: string) {
  assert.ok(Buffer.byteLength(raw) <= 16_384);
  const result = { "models-dev": 0, openrouter: 0 };
  if (raw === "") return result;
  assert.ok(raw.endsWith("\n"));
  for (const line of raw.slice(0, -1).split("\n")) {
    assert.ok(line === "models-dev" || line === "openrouter");
    result[line] += 1;
  }
  return result;
}

export function readOfflineCatalogReceipts(path: string) {
  const stat = lstatSync(path);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 16_384);
  return parseOfflineCatalogReceipts(readFileSync(path, "utf8"));
}
