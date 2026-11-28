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
  return { status: error.status, headers, body: null };
}

/** Reuse the host App's authentication and guarded transport; credentials never cross this port. */
export async function createInstallationTransport(
  host: Pick<PrMonitorHost, "createInstallationOctokit">,
  scope: PrMonitorScope,
): Promise<GitHubTransport> {
  const octokit = await host.createInstallationOctokit(
    scope.repository.installation.githubInstallationId.toString(),
  );
  const prefix = `/repos/${scope.repository.owner}/${scope.repository.name}/`;
  return async (request) => {
    if (!request.path.startsWith(prefix) || !isGitHubReadPath(request.path))
      throw new Error("PR Monitor repository boundary violated");
    const signal = request.signal
      ? AbortSignal.any([request.signal, AbortSignal.timeout(20_000)])
      : AbortSignal.timeout(20_000);
    try {
      const response = await octokit.request(`GET ${request.path}`, {
        headers: request.headers,
        request: { signal, redirect: "error" },
      });
      return {
        status: response.status,
        headers: providerHeaders(response.headers),
        body: response.data,
      };
    } catch (error) {
      return providerFailure(error);
    }
  };
}
