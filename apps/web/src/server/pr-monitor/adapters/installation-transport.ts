import {
  isGitHubReadPath,
  type GitHubResponse,
  type GitHubTransport,
} from "@pr-monitor/github";
import type { PrMonitorHost } from "./host";
import type { PrMonitorScope } from "./access";

const responseHeaders = [
  "etag",
  "link",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
  "retry-after",
] as const;

function providerHeaders(value: unknown): Readonly<Record<string, string>> {
  const result: Record<string, string> = {};
  if (typeof value !== "object" || value === null) return result;
  for (const name of responseHeaders) {
    if (name in value && typeof Reflect.get(value, name) === "string")
      result[name] = Reflect.get(value, name) as string;
  }
  return result;
}

function providerFailure(error: unknown): GitHubResponse {
  if (
    typeof error !== "object" ||
    error === null ||
    !("status" in error) ||
    typeof error.status !== "number" ||
    error.status < 300 ||
    error.status > 599
  )
    throw error;
  const response = "response" in error ? error.response : null;
  const headers =
    typeof response === "object" && response !== null && "headers" in response
      ? providerHeaders(response.headers)
      : {};
  const data =
    typeof response === "object" && response !== null && "data" in response
      ? response.data
      : null;
  const message =
    typeof data === "object" && data !== null && "message" in data
      ? data.message
      : "message" in error
        ? error.message
        : null;
  const secondaryLimit =
    error.status === 403 &&
    typeof message === "string" &&
    /secondary rate limit|abuse detection/i.test(message);
  return { status: secondaryLimit ? 429 : error.status, headers, body: null };
}

// Only provider retry deadlines, never credentials or observations, survive a
// reader request. The host instance owns the metadata; authorization still
// runs before any transport is constructed.
const cooldowns = new WeakMap<object, Map<string, number>>();

function activeDeadline(entries: Map<string, number>, key: string): number {
  const now = Date.now();
  for (const [id, deadline] of entries)
    if (deadline <= now) entries.delete(id);
  return entries.get(key) ?? 0;
}

function retryDeadline(response: GitHubResponse): number {
  const headers = response.headers;
  const exhausted = headers["x-ratelimit-remaining"] === "0";
  const retry = headers["retry-after"];
  if (
    response.status !== 429 &&
    !(response.status === 403 && (exhausted || retry !== undefined))
  )
    return 0;
  const now = Date.now();
  const seconds = Number(retry);
  const retryAt =
    Number.isFinite(seconds) && seconds > 0
      ? now + seconds * 1000
      : retry && Number.isNaN(seconds)
        ? Date.parse(retry)
        : 0;
  const resetAt = exhausted ? Number(headers["x-ratelimit-reset"]) * 1000 : 0;
  const deadline = Math.max(
    Number.isFinite(retryAt) && retryAt < 8.64e15 ? retryAt : 0,
    Number.isFinite(resetAt) && resetAt < 8.64e15 ? resetAt : 0,
  );
  // Match the pinned reader's fallback when GitHub omits a usable deadline.
  return deadline > now ? deadline : now + 60_000;
}

function blockedResponse(deadlines: Map<string, number>, key: string) {
  const remaining = activeDeadline(deadlines, key) - Date.now();
  return remaining > 0
    ? {
        status: 429,
        headers: { "retry-after": String(Math.ceil(remaining / 1000)) },
        body: null,
      }
    : null;
}

/** Reuse the host App's authentication and guarded transport; credentials never cross this port. */
export async function createInstallationTransport(
  host: Pick<PrMonitorHost, "createInstallationOctokit">,
  scope: Pick<PrMonitorScope, "repository">,
): Promise<GitHubTransport> {
  let client:
    | ReturnType<PrMonitorHost["createInstallationOctokit"]>
    | undefined;
  const prefix = `/repos/${scope.repository.owner}/${scope.repository.name}/`;
  const key = `${scope.repository.installation.githubInstallationId}:${scope.repository.githubRepositoryId}`;
  let entries = cooldowns.get(host);
  if (!entries) {
    entries = new Map();
    cooldowns.set(host, entries);
  }
  const deadlines = entries;
  return async (request) => {
    if (!request.path.startsWith(prefix) || !isGitHubReadPath(request.path))
      throw new Error("PR Monitor repository boundary violated");
    const signal = request.signal
      ? AbortSignal.any([request.signal, AbortSignal.timeout(20_000)])
      : AbortSignal.timeout(20_000);
    return withAbort(signal, async () => {
      const blocked = blockedResponse(deadlines, key);
      if (blocked) return blocked;
      client ??= host
        .createInstallationOctokit(
          scope.repository.installation.githubInstallationId.toString(),
          {
            repositoryId: scope.repository.githubRepositoryId.toString(),
            signal: AbortSignal.timeout(20_000),
          },
        )
        .catch((error: unknown) => {
          client = undefined;
          throw error;
        });
      const octokit = await client;
      signal.throwIfAborted();
      // A concurrent reader can learn a deadline during the token exchange.
      const blockedAfterAuthentication = blockedResponse(deadlines, key);
      if (blockedAfterAuthentication) return blockedAfterAuthentication;
      try {
        const response = await octokit.request(`GET ${request.path}`, {
          headers: request.headers,
          request: { signal, redirect: "error" },
        });
        signal.throwIfAborted();
        return {
          status: response.status,
          headers: providerHeaders(response.headers),
          body: response.data,
        };
      } catch (error) {
        signal.throwIfAborted();
        const response = providerFailure(error);
        const deadline = retryDeadline(response);
        if (deadline > Date.now())
          deadlines.set(key, Math.max(deadlines.get(key) ?? 0, deadline));
        return response;
      }
    });
  };
}

/** Bound the whole await, including an SDK token promise shared with another caller. */
async function withAbort<T>(
  signal: AbortSignal,
  operation: () => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const result = await Promise.race([
      aborted,
      Promise.resolve().then(() => {
        signal.throwIfAborted();
        return operation();
      }),
    ]);
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
