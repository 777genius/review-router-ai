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

/** Reuse the host App's authentication and guarded transport; credentials never cross this port. */
export async function createInstallationTransport(
  host: Pick<PrMonitorHost, "createInstallationOctokit">,
  scope: Pick<PrMonitorScope, "repository">,
): Promise<GitHubTransport> {
  let client:
    | ReturnType<PrMonitorHost["createInstallationOctokit"]>
    | undefined;
  const prefix = `/repos/${scope.repository.owner}/${scope.repository.name}/`;
  return async (request) => {
    if (!request.path.startsWith(prefix) || !isGitHubReadPath(request.path))
      throw new Error("PR Monitor repository boundary violated");
    const signal = request.signal
      ? AbortSignal.any([request.signal, AbortSignal.timeout(20_000)])
      : AbortSignal.timeout(20_000);
    try {
      return await withAbort(signal, async () => {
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
      });
    } catch (error) {
      signal.throwIfAborted();
      return providerFailure(error);
    }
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
