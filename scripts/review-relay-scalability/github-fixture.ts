import type { createActionFixture } from "./action-fixture";
import type { FakeGitHubTransport } from "../review-action-v2-production-e2e/support/fake-github";
import type { HttpPhaseObservation } from "./phase-observation";

export type Scope = {
  index: number;
  workspace: number;
  workspaceId: string;
  repositoryConnectionId: string;
  github: FakeGitHubTransport;
  publishedAt?: number;
  phaseObservation?: HttpPhaseObservation;
  httpFailures: Array<{
    httpStatus: number;
    code: string;
    effect: string | null;
    at: number;
  }>;
  httpFailuresOmittedCount?: number;
};

/** Keep bounded diagnostics, but never let truncation prove a no-effect outcome. */
export function recordHttpFailure(
  scope: Pick<Scope, "httpFailures" | "httpFailuresOmittedCount">,
  failure: Omit<Scope["httpFailures"][number], "at">,
  at: number,
): void {
  if (scope.httpFailures.length < 16) {
    scope.httpFailures.push({ ...failure, at });
    return;
  }
  scope.httpFailuresOmittedCount = (scope.httpFailuresOmittedCount ?? 0) + 1;
}

/** External SCM only. All API and worker callers share this registry. */
export function createGitHubFixture(
  scopes: readonly Scope[],
  repository: Awaited<ReturnType<typeof createActionFixture>>["repository"],
  nativeOrigin: string,
  networkFetch: typeof fetch,
): typeof fetch {
  const issuedTokens = new Map<string, number>();
  return async (input, init) => {
    const request =
      input instanceof Request ? input : new Request(String(input), init);
    const url = new URL(request.url);
    if (url.origin === nativeOrigin) return networkFetch(input, init);
    const body =
      request.method === "POST" && url.pathname === "/graphql"
        ? ((await request.clone().json()) as {
            query?: string;
            variables?: { owner?: string; repo?: string; name?: string };
          })
        : undefined;
    const scope =
      url.hostname === "api.github.com"
        ? scopes.find(({ github }) => {
            const identity = github.options;
            return (
              url.pathname === `/repos/${identity.owner}/${identity.repo}` ||
              url.pathname.startsWith(
                `/repos/${identity.owner}/${identity.repo}/`,
              ) ||
              url.pathname ===
                `/app/installations/${identity.installationId}/access_tokens` ||
              (body?.variables?.owner === identity.owner &&
                (body.variables.repo ?? body.variables.name) === identity.repo)
            );
          })
        : undefined;
    const globalRead =
      request.method === "GET" &&
      ((url.hostname === "api.github.com" && url.pathname === "/app") ||
        (url.hostname === "token.actions.githubusercontent.com" &&
          url.pathname === "/.well-known/jwks"));
    if (!scope && !globalRead)
      return Response.json(
        { message: "fixture_scope_unknown" },
        { status: 404 },
      );
    const selected = scope ?? scopes[0]!;
    const github = selected.github;
    if (
      request.method === "GET" &&
      url.pathname === `/repos/${github.options.owner}/${github.options.repo}`
    )
      return Response.json({
        id: Number(github.options.repositoryId),
        name: github.options.repo,
        full_name: `${github.options.owner}/${github.options.repo}`,
        owner: { login: github.options.owner },
        default_branch: "main",
        private: true,
      });
    const mutation =
      ["POST", "PATCH", "PUT", "DELETE"].includes(request.method) &&
      !url.pathname.endsWith("/access_tokens") &&
      (url.pathname !== "/graphql" || /\bmutation\b/u.test(body?.query ?? ""));
    if (
      mutation &&
      issuedTokens.get(
        request.headers
          .get("authorization")
          ?.replace(/^(?:Bearer|token) /iu, "") ?? "",
      ) !== selected.index
    )
      return Response.json(
        { message: "fixture_app_token_required" },
        { status: 403 },
      );
    if (body?.query?.includes("ReviewRouterThreadInventory"))
      return Response.json({
        data: {
          repository: {
            pullRequest: {
              headRefOid: repository.headSha,
              reviewThreads: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [],
              },
            },
          },
        },
      });
    if (request.method === "POST" && url.pathname.endsWith("/access_tokens")) {
      const response = await github.fetch(request);
      const result = (await response.json()) as Record<string, unknown>;
      const token = `disposable-load-app-${selected.index}`;
      issuedTokens.set(token, selected.index);
      return Response.json({ ...result, token }, { status: response.status });
    }
    if (request.method === "GET" && url.pathname.endsWith("/pulls/42/files"))
      return Response.json([
        {
          filename: "tax.js",
          status: "modified",
          additions: 1,
          deletions: 1,
          changes: 2,
          patch: repository.patch,
        },
      ]);
    const commentsBefore = github.comments.length;
    const createsComment =
      request.method === "POST" &&
      url.pathname ===
        `/repos/${github.options.owner}/${github.options.repo}/issues/${github.options.pullRequestNumber}/comments`;
    const response = await github.fetch(request);
    if (request.method === "GET" && url.pathname.endsWith("/pulls/42"))
      return Response.json({
        ...((await response.json()) as object),
        title: "Disposable relay load review",
        body: "Review the change",
        html_url: `https://github.com/${github.options.owner}/${github.options.repo}/pull/42`,
        user: { login: "fixture-owner" },
      });
    if (
      createsComment &&
      response.ok &&
      github.comments.length > commentsBefore
    )
      selected.publishedAt ??= performance.now();
    return response;
  };
}
