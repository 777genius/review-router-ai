const f = "apps/web/src/features/workspace-access";
export default {
  source: `${f}/adapters/server/dashboard-mutations.ts`,
  moves: [
    { target: `${f}/adapters/server/github-user-token-requester.ts`, names: ["GitHubRequester", "GitHubUserTokenRequester", "buildGitHubRequest", "encodeGitHubRoutePathValue", "readGitHubResponseBody", "githubUserTokenStatusToDashboardError", "GitHubUserTokenRequestError"] },
  ],
};
