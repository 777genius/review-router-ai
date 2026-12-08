import { GitHubConnectionFailure } from "@reviewrouter/features-auth/github-connection";

export function readGitHubConnectionCallback(request: Request): {
  readonly state: string;
  readonly result:
    | { readonly kind: "code"; readonly code: string; readonly issuer?: string }
    | { readonly kind: "declined" }
    | { readonly kind: "failed" };
} {
  if (request.method !== "GET" || request.url.length > 8_192)
    throw new GitHubConnectionFailure("intent-unavailable");
  const params = new URL(request.url).searchParams;
  const allowed = new Set([
    "state",
    "code",
    "iss",
    "error",
    "error_description",
    "error_uri",
  ]);
  for (const key of params.keys())
    if (!allowed.has(key) || params.getAll(key).length !== 1)
      throw new GitHubConnectionFailure("intent-unavailable");
  const state = params.get("state");
  if (state === null || !/^[A-Za-z0-9_-]{43}$/u.test(state))
    throw new GitHubConnectionFailure("intent-unavailable");
  const code = params.get("code");
  const error = params.get("error");
  if (error !== null) {
    if (code !== null) throw new GitHubConnectionFailure("intent-unavailable");
    return {
      state,
      result: { kind: error === "access_denied" ? "declined" : "failed" },
    };
  }
  if (
    !code ||
    code.length > 2_048 ||
    /\s/u.test(code) ||
    [...code].some((character) => character.charCodeAt(0) < 0x20)
  )
    throw new GitHubConnectionFailure("intent-unavailable");
  const issuer = params.get("iss");
  return {
    state,
    result: { kind: "code", code, ...(issuer === null ? {} : { issuer }) },
  };
}
