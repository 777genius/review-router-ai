import { GitHubConnectionFailure } from "@reviewrouter/features-auth/github-connection";
import { readBoundedRequestText } from "../../../../platform/http-guards/bounded-request-body";
import { resolveReviewRouterPublicWebUrl } from "../../../workflow-provisioning/server";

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

export { readGitHubConnectionCallback } from "../../../auth/server";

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
    "/account/repositories",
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
  logGitHubConnectionFailure(error, code);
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

/**
 * Operators need the failure class. Provider bodies, tokens and codes never enter
 * the line; a relying-party validation error adds only its first clause.
 */
function logGitHubConnectionFailure(error: unknown, code: string): void {
  const cause = error instanceof Error ? error.cause : undefined;
  const source = cause instanceof Error ? cause : error;
  const name = source instanceof Error ? source.name : typeof source;
  const reason =
    source instanceof Error && name === "RPError"
      ? (source.message.split(",")[0] ?? "").slice(0, 80)
      : undefined;
  process.stderr.write(
    `${JSON.stringify({ githubConnection: "failed", code, cause: name.slice(0, 64), reason })}\n`,
  );
}
