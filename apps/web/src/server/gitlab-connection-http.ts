import {
  GitLabConnectionFailure,
  type GitLabResumeContext,
} from "@reviewrouter/features-auth/gitlab-connection";
import { readBoundedRequestText } from "./bounded-request-body";
import { resolveReviewRouterPublicWebUrl } from "./codex-seed-script-url";

export async function readGitLabConnectionForm(
  request: Request,
  keys: readonly string[],
): Promise<URLSearchParams> {
  if (
    request.method !== "POST" ||
    request.headers.get("origin") !== resolveReviewRouterPublicWebUrl() ||
    request.headers.get("content-type")?.split(";")[0]?.trim() !==
      "application/x-www-form-urlencoded" ||
    (request.headers.has("sec-fetch-site") &&
      request.headers.get("sec-fetch-site") !== "same-origin")
  )
    throw new GitLabConnectionFailure("intent-unavailable");
  const body = new URLSearchParams(
    await readBoundedRequestText(request, 16_384),
  );
  if (
    [...body.keys()].length !== keys.length ||
    keys.some((key) => body.getAll(key).length !== 1)
  )
    throw new GitLabConnectionFailure("intent-unavailable");
  return body;
}

export function gitLabRevision(value: string | null): number | null {
  if (value === "absent") return null;
  if (
    value === null ||
    !/^(0|[1-9][0-9]{0,9})$/u.test(value) ||
    Number(value) > 2_147_483_645
  )
    throw new GitLabConnectionFailure("connection-changed");
  return Number(value);
}

export function gitLabConsentState(value: string | null): string {
  if (value === null || !/^[A-Za-z0-9_-]{43}$/u.test(value))
    throw new GitLabConnectionFailure("intent-unavailable");
  return value;
}

export function readGitLabConnectionCallback(request: Request): {
  readonly state: string;
  readonly code?: string;
  readonly issuer?: string;
  readonly declined: boolean;
} {
  if (request.method !== "GET" || request.url.length > 8192)
    throw new GitLabConnectionFailure("intent-unavailable");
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
      throw new GitLabConnectionFailure("intent-unavailable");
  const state = gitLabConsentState(params.get("state"));
  const code = params.get("code");
  const error = params.get("error");
  if (error !== null) {
    if (code !== null) throw new GitLabConnectionFailure("intent-unavailable");
    return { state, declined: error === "access_denied" };
  }
  if (
    !code ||
    code.length > 2048 ||
    /\s/u.test(code) ||
    [...code].some((c) => c.charCodeAt(0) < 32)
  )
    throw new GitLabConnectionFailure("intent-unavailable");
  const issuer = params.get("iss");
  return {
    state,
    code,
    declined: false,
    ...(issuer === null ? {} : { issuer }),
  };
}

export function gitLabConnectionRedirect(
  result: string,
  resume?: GitLabResumeContext,
  state?: string,
): Response {
  const url = new URL(
    resume?.workspaceId ? "/setup/gitlab" : "/connections/gitlab",
    resolveReviewRouterPublicWebUrl(),
  );
  if (resume?.workspaceId)
    url.searchParams.set("workspaceId", resume.workspaceId);
  url.searchParams.set("gitlabResult", result);
  if (state !== undefined)
    url.searchParams.set("consent", gitLabConsentState(state));
  return new Response(null, {
    status: 303,
    headers: {
      Location: url.href,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export function gitLabConnectionFailureResponse(error: unknown): Response {
  const code =
    error instanceof GitLabConnectionFailure
      ? error.code
      : "connection-unavailable";
  return gitLabConnectionRedirect(
    code === "sign-in-required"
      ? "sign-in"
      : code === "owner-conflict"
        ? "conflict"
        : [
              "connection-changed",
              "intent-unavailable",
              "setup-expired",
            ].includes(code)
          ? "expired"
          : code === "permission-required"
            ? "permissions"
            : code === "reconnect-required"
              ? "reconnect"
              : code === "connection-busy"
                ? "busy"
                : "unavailable",
  );
}

export function assertGitLabJsonMutation(request: Request): void {
  if (
    request.method !== "POST" ||
    request.headers.get("origin") !== resolveReviewRouterPublicWebUrl() ||
    request.headers.get("content-type")?.split(";")[0]?.trim() !==
      "application/json" ||
    (request.headers.has("sec-fetch-site") &&
      request.headers.get("sec-fetch-site") !== "same-origin")
  )
    throw new GitLabConnectionFailure("intent-unavailable");
}
