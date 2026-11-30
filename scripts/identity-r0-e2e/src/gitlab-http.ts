/**
 * Bounded local HTTP observations for the disposable GitLab fixture. Provider
 * bodies and bearer credentials remain in memory and are never log material.
 */
import assert from "node:assert/strict";
import { gitLabTestProfile } from "./gitlab-profile.ts";

/** Require an ordinary JSON record before observing native response fields. */
export function record(value: unknown): Record<string, unknown> {
  assert.ok(
    value !== null && typeof value === "object" && !Array.isArray(value),
    "gitlab_fixture_json_object_required",
  );
  return value as Record<string, unknown>;
}

/** Preserve exact positive native numeric identifiers without accepting coercion. */
export function positiveId(value: unknown): string {
  assert.ok(
    typeof value === "number" && Number.isSafeInteger(value) && value > 0,
    "gitlab_fixture_positive_id_required",
  );
  return String(value);
}

/** Keep bounded nonempty credentials private and reject transport-breaking characters. */
export function secret(value: unknown): string {
  assert.ok(
    typeof value === "string" &&
      value.length >= 16 &&
      value.length <= 16_384 &&
      !/[\r\n]/u.test(value),
    "gitlab_fixture_credential_required",
  );
  return value;
}

/** Read one fixed local endpoint without redirects or unbounded response bodies. */
export async function gitLabRequest(input: {
  readonly path: string;
  readonly method?: "GET" | "POST" | "PUT" | "DELETE";
  readonly token?: {
    readonly kind: "private-token" | "bearer";
    readonly value: string;
  };
  readonly body?: Readonly<Record<string, unknown>> | URLSearchParams;
  readonly signal: AbortSignal;
}): Promise<{ readonly status: number; readonly value: unknown }> {
  assert.ok(
    input.path.startsWith("/") &&
      !input.path.startsWith("//") &&
      !input.path.includes("#"),
    "gitlab_fixture_local_path_required",
  );
  const url = new URL(input.path, gitLabTestProfile.providerInstance);
  assert.equal(url.origin, gitLabTestProfile.providerInstance);
  assert.ok(
    ["/api/v4/", "/oauth/"].some((prefix) => url.pathname.startsWith(prefix)),
    "gitlab_fixture_endpoint_refused",
  );
  input.signal.throwIfAborted();
  const signal = AbortSignal.any([
    input.signal,
    AbortSignal.timeout(gitLabTestProfile.requestMilliseconds),
  ]);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (input.token !== undefined)
    headers[
      input.token.kind === "private-token" ? "PRIVATE-TOKEN" : "Authorization"
    ] =
      input.token.kind === "private-token"
        ? input.token.value
        : "Bearer " + input.token.value;
  let body: string | undefined;
  if (input.body instanceof URLSearchParams) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = input.body.toString();
  } else if (input.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(input.body);
  }
  let response: Response;
  try {
    response = await fetch(url, {
      method: input.method ?? "GET",
      headers,
      ...(body === undefined ? {} : { body }),
      redirect: "error",
      signal,
    });
  } catch (cause) {
    throw new Error("gitlab_fixture_local_request_failed", { cause });
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  try {
    if (reader !== undefined) {
      while (true) {
        const item = await reader.read();
        if (item.done) break;
        size += item.value.byteLength;
        assert.ok(
          size <= gitLabTestProfile.responseBytes,
          "gitlab_fixture_response_limit",
        );
        chunks.push(item.value);
      }
    }
    signal.throwIfAborted();
    const bytes = Buffer.concat(chunks);
    const value: unknown =
      bytes.length === 0 ? null : JSON.parse(bytes.toString("utf8"));
    return { status: response.status, value };
  } catch (cause) {
    throw new Error("gitlab_fixture_response_invalid", { cause });
  } finally {
    await reader?.cancel().catch(() => undefined);
    reader?.releaseLock();
  }
}
