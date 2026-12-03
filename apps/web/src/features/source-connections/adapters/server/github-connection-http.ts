import { GitHubConnectionFailure } from "@reviewrouter/features-auth/github-connection";
import { readBoundedRequestText } from "../../../../platform/http-guards/bounded-request-body";
import { resolveReviewRouterPublicWebUrl } from "../../../workflow-provisioning/adapters/server/codex-seed-script-url";

export async function readGitHubConnectionMutation(
  request: Request,
): Promise<number | null> {
  const origin = resolveReviewRouterPublicWebUrl();
  if (
    request.method !== "POST" ||
    request.headers.get("origin") !== origin ||
    request.headers.get("content-type")?.split(";")[0]?.trim() !==
      "application/x-www-form-urlencoded" ||
    (request.headers.has("sec-fetch-site") &&
      request.headers.get("sec-fetch-site") !== "same-origin")
  )
    throw new GitHubConnectionFailure("connection-unavailable");
  const body = new URLSearchParams(
    await readBoundedRequestText(request, 1_024),
  );
  if ([...body.keys()].length !== 1 || body.getAll("revision").length !== 1)
    throw new GitHubConnectionFailure("connection-changed");
  const value = body.get("revision");
  if (value === "absent") return null;
  if (
    value === null ||
    !/^(0|[1-9][0-9]{0,9})$/u.test(value) ||
    Number(value) > 2_147_483_645
  )
    throw new GitHubConnectionFailure("connection-changed");
  return Number(value);
}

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

export function githubConnectionRedirect(
  result:
    | "connected"
    | "declined"
    | "disconnected"
    | "sign-in"
    | "conflict"
    | "expired"
    | "unavailable",
): Response {
  const destination = new URL(
    "/connections",
    resolveReviewRouterPublicWebUrl(),
  );
  destination.searchParams.set("result", result);
  return new Response(null, {
    status: 303,
    headers: {
      Location: destination.href,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export function githubConnectionFailureResponse(error: unknown): Response {
  const code =
    error instanceof GitHubConnectionFailure
      ? error.code
      : "connection-unavailable";
  const result =
    code === "sign-in-required"
      ? "sign-in"
      : code === "owner-conflict"
        ? "conflict"
        : code === "connection-changed" || code === "intent-unavailable"
          ? "expired"
          : "unavailable";
  return githubConnectionRedirect(result);
}
