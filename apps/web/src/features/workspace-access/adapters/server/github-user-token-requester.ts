import type { getValidGitHubUserAccessToken } from "./github-user-authorization";
import { repositoryAccessRefreshErrorCode } from "../../../dashboard-mutations/server";

export type GitHubRequester = {
  request: (
    route: string,
    parameters?: Record<string, unknown>,
  ) => Promise<{ data: unknown }>;
};

export class GitHubUserTokenRequester implements GitHubRequester {
  constructor(private readonly accessToken: string) {}

  async request(
    route: string,
    parameters: Record<string, unknown> = {},
  ): Promise<{ data: unknown }> {
    const request = buildGitHubRequest(route, parameters);
    const response = await fetch(request.url, {
      method: request.method,
      cache: "no-store",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.accessToken}`,
        "User-Agent": "ReviewRouter",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(request.body ? { "Content-Type": "application/json" } : {}),
      },
      ...(request.body ? { body: request.body } : {}),
    });
    const data = await readGitHubResponseBody(response);
    if (!response.ok) {
      throw new GitHubUserTokenRequestError(response.status, data);
    }

    return { data };
  }
}

function buildGitHubRequest(
  route: string,
  parameters: Record<string, unknown>,
): { readonly method: string; readonly url: URL; readonly body?: string } {
  const [method, pathTemplate] = route.split(" ", 2);
  if (!method || !pathTemplate) {
    throw new Error("invalid_github_route");
  }

  const usedPathParameters = new Set<string>();
  const path = pathTemplate.replace(/\{([^}]+)\}/g, (_match, rawName) => {
    const name = String(rawName);
    const value = parameters[name];
    if (value === undefined || value === null) {
      throw new Error(`missing_github_route_parameter:${name}`);
    }
    usedPathParameters.add(name);
    return encodeGitHubRoutePathValue(String(value));
  });
  const url = new URL(path, "https://api.github.com");
  const bodyParameters = Object.fromEntries(
    Object.entries(parameters).filter(
      ([name, value]) =>
        !usedPathParameters.has(name) && value !== undefined && value !== null,
    ),
  );

  if (method.toUpperCase() === "GET") {
    for (const [name, value] of Object.entries(bodyParameters)) {
      url.searchParams.set(name, String(value));
    }
    return { method, url };
  }

  return {
    method,
    url,
    ...(Object.keys(bodyParameters).length > 0
      ? { body: JSON.stringify(bodyParameters) }
      : {}),
  };
}

function encodeGitHubRoutePathValue(value: string): string {
  return value.split("/").map(encodeURIComponent).join("/");
}

async function readGitHubResponseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return null;

  const text = await response.text();
  if (!text) return null;

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("json")) {
    return JSON.parse(text) as unknown;
  }

  return text;
}

export function githubUserTokenStatusToDashboardError(
  status: Exclude<
    Awaited<ReturnType<typeof getValidGitHubUserAccessToken>>["status"],
    "ready"
  >,
  errorCode?: string,
): string {
  switch (status) {
    case "missing":
      return "repository_access_token_missing";
    case "revoked":
      return "repository_access_token_revoked";
    case "expired":
      return "repository_access_token_expired";
    case "refresh_failed":
      return repositoryAccessRefreshErrorCode({
        status: "token_refresh_failed",
        ...(errorCode ? { errorCode } : {}),
      });
    case "token_decryption_failed":
      return "repository_access_token_decryption_failed";
    case "token_encryption_misconfigured":
      return "repository_access_token_encryption_misconfigured";
  }
}

class GitHubUserTokenRequestError extends Error {
  constructor(
    readonly status: number,
    readonly data: unknown,
  ) {
    super(`github_user_token_request_failed:${status}`);
  }
}
