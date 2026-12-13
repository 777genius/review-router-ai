import type { NextRequest } from "next/server";
import {
  GitHubConnectionFailure,
  OpenIdGitHubConnectionOAuth,
  PrismaGitHubConnectionStore,
  type GitHubConnectionDependencies,
} from "@reviewrouter/features-auth/github-connection";
import { resolveGitHubUserAuthorizationAppSlug } from "@reviewrouter/features-auth";
import { resolveReviewRouterPublicWebUrl } from "../../../workflow-provisioning/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { createScmConnectionPrincipals } from "./scm-connection-principals";

export function createGitHubConnectionDependencies(
  request: NextRequest,
): GitHubConnectionDependencies {
  const clientId = process.env.GITHUB_APP_CLIENT_ID;
  const clientSecret = process.env.GITHUB_APP_CLIENT_SECRET;
  const secret = process.env.AUTH_SECRET;
  if (!clientId?.trim() || !clientSecret?.trim() || !secret?.trim())
    throw new GitHubConnectionFailure("connection-unavailable");
  const configuration = {
    appSlug: resolveGitHubUserAuthorizationAppSlug(),
    clientId,
    callbackUrl: `${resolveReviewRouterPublicWebUrl()}/api/connections/github/callback`,
  };
  return {
    configuration,
    store: new PrismaGitHubConnectionStore(getPrisma()),
    oauth: new OpenIdGitHubConnectionOAuth(configuration, clientSecret),
    principals: createScmConnectionPrincipals(request, secret),
  };
}
