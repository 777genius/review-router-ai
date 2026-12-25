import type { NextRequest } from "next/server";
import {
  beginGitLabConnection,
  completeGitLabConnection,
  disconnectGitLabConnection,
  withGitLabConnection,
} from "@reviewrouter/features-auth/gitlab-connection";
import {
  discoverGitLabAccountProjects,
  GitLabInstallationGateway,
} from "@reviewrouter/features-gitlab-integration";
import { resolveReviewRouterPublicWebUrl } from "../../../workflow-provisioning/server";
import { createGitLabAccountConnectionDependencies } from "../server/gitlab-account-connection";
import {
  readGitHubConnectionCallback,
  readGitHubConnectionMutation,
} from "../server/github-connection-http";
import {
  createGitLabInstanceProjectContext,
  dotComProjectContext,
  type GitLabInstanceRouteContext,
  type GitLabProjectContext,
} from "../server/gitlab-project-context";

const privateHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
} as const;

function redirect(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: { ...privateHeaders, Location: location },
  });
}

function outcome(result: string): Response {
  const url = new URL(
    "/account/repositories",
    resolveReviewRouterPublicWebUrl(),
  );
  url.searchParams.set("gitlabResult", result);
  return redirect(url.href);
}

export function gitLabConnectionErrorCode(error: unknown): string {
  // Explicit public allowlist: never serialize provider, DB or crypto errors.
  const message = error instanceof Error ? error.message : "";
  switch (message) {
    case "gitlab_connection_requires_sign_in":
    case "sign-in-required":
      return "sign-in";
    case "gitlab_connection_owner_conflict":
      return "conflict";
    case "gitlab_connection_intent_unavailable":
    case "gitlab_connection_changed":
    case "connection-changed":
    case "intent-unavailable":
      return "expired";
    case "gitlab_connection_reconnect_required":
      return "reconnect-required";
    case "gitlab_connection_busy":
      return "busy";
    case "gitlab_instance_version_unsupported":
      return message;
    case "gitlab_account_projects_query_invalid":
    case "gitlab_account_projects_search_required":
      return "invalid-query";
    default:
      return "unavailable";
  }
}

export async function handleGitLabConnectionBeginPost(
  request: NextRequest,
): Promise<Response> {
  try {
    // The existing same-origin, bounded revision parser is provider-neutral.
    const revision = await readGitHubConnectionMutation(request);
    const url = await beginGitLabConnection(
      revision,
      createGitLabAccountConnectionDependencies(request),
    );
    return redirect(url);
  } catch (error) {
    return outcome(gitLabConnectionErrorCode(error));
  }
}

/** A separate explicit action requests the provider-wide write scope. */
export async function handleGitLabSetupConsentBeginPost(
  request: NextRequest,
): Promise<Response> {
  try {
    const revision = await readGitHubConnectionMutation(request);
    const url = await beginGitLabConnection(
      revision,
      createGitLabAccountConnectionDependencies(request),
      "api",
    );
    return redirect(url);
  } catch (error) {
    return outcome(gitLabConnectionErrorCode(error));
  }
}

export async function handleGitLabConnectionCallbackGet(
  request: NextRequest,
): Promise<Response> {
  try {
    const input = readGitHubConnectionCallback(request);
    const issuer = new URL(request.url).searchParams.get("iss");
    if (issuer !== null && issuer !== "https://gitlab.com") {
      throw new Error("gitlab_connection_intent_unavailable");
    }
    const result = await completeGitLabConnection(
      input,
      createGitLabAccountConnectionDependencies(request),
    );
    return outcome(result.outcome);
  } catch (error) {
    return outcome(gitLabConnectionErrorCode(error));
  }
}

export async function handleGitLabConnectionDisconnectPost(
  request: NextRequest,
): Promise<Response> {
  try {
    const revision = await readGitHubConnectionMutation(request);
    await disconnectGitLabConnection(
      revision,
      createGitLabAccountConnectionDependencies(request),
    );
    return outcome("disconnected");
  } catch (error) {
    return outcome(gitLabConnectionErrorCode(error));
  }
}

function readCatalogQuery(request: Request) {
  if (
    request.url.length > 4_096 ||
    (request.headers.has("sec-fetch-site") &&
      !["same-origin", "none"].includes(
        request.headers.get("sec-fetch-site") ?? "",
      ))
  ) {
    throw new Error("gitlab_account_projects_query_invalid");
  }
  const params = new URL(request.url).searchParams;
  for (const key of params.keys()) {
    if (
      !["page", "perPage", "search"].includes(key) ||
      params.getAll(key).length !== 1
    ) {
      throw new Error("gitlab_account_projects_query_invalid");
    }
  }
  const integer = (key: string) => {
    const value = params.get(key);
    if (value === null) return undefined;
    if (!/^[1-9][0-9]{0,5}$/u.test(value)) {
      throw new Error("gitlab_account_projects_query_invalid");
    }
    return Number(value);
  };
  return {
    page: integer("page"),
    perPage: integer("perPage"),
    search: params.get("search") ?? undefined,
  };
}

/** Read-only personal catalogue. No workspace enrollment or CI mutation. */
export function handleGitLabAccountProjectsGet(
  request: NextRequest,
): Promise<Response> {
  return accountProjectsGet(request, () => dotComProjectContext(request));
}

export function handleGitLabInstanceProjectsGet(
  request: NextRequest,
  context: GitLabInstanceRouteContext,
): Promise<Response> {
  return accountProjectsGet(request, () =>
    createGitLabInstanceProjectContext(request, context),
  );
}

async function accountProjectsGet(
  request: NextRequest,
  projectContext: () => Promise<GitLabProjectContext>,
): Promise<Response> {
  try {
    const query = readCatalogQuery(request);
    const { connection, instance } = await projectContext();
    const result = await withGitLabConnection(
      connection,
      async (lease, assertCurrent) => {
        await assertCurrent();
        return discoverGitLabAccountProjects(query, {
          accountProjects: new GitLabInstallationGateway({
            token: lease.accessToken,
            tokenAuthMode: "bearer",
            instance,
          }),
        });
      },
    );
    return Response.json(result, { headers: privateHeaders });
  } catch (error) {
    const code = gitLabConnectionErrorCode(error);
    const status =
      code === "sign-in"
        ? 401
        : code === "reconnect-required" ||
            code === "busy" ||
            code === "conflict"
          ? 409
          : code === "invalid-query"
            ? 400
            : 503;
    return Response.json(
      { error: { code } },
      { status, headers: privateHeaders },
    );
  }
}
