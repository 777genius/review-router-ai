import type { NextRequest } from "next/server";
import {
  OpenIdGitLabConnectionOAuth,
  PrismaGitLabConnectionStore,
  type GitLabConnectionDependencies,
} from "@reviewrouter/features-auth/gitlab-connection";
import { resolveReviewRouterPublicWebUrl } from "../../../workflow-provisioning/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { createScmConnectionPrincipals } from "./scm-connection-principals";

/** Separate GitLab.com product registration, not the sign-in OAuth client. */
export function createGitLabAccountConnectionDependencies(
  request: NextRequest,
): GitLabConnectionDependencies {
  const clientId = process.env.GITLAB_CONNECTION_CLIENT_ID;
  const clientSecret = process.env.GITLAB_CONNECTION_CLIENT_SECRET;
  const secret = process.env.AUTH_SECRET;
  if (
    !clientId?.trim() || !clientSecret?.trim() || !secret?.trim() ||
    (process.env.GITLAB_OAUTH_BASE_URL &&
      process.env.GITLAB_OAUTH_BASE_URL.replace(/\/+$/u, "") !== "https://gitlab.com")
  ) {
    throw new Error("gitlab_connection_unavailable");
  }
  const configuration = {
    sourceBaseUrl: "https://gitlab.com" as const,
    clientId,
    callbackUrl: resolveReviewRouterPublicWebUrl() + "/api/connections/gitlab/callback",
  };
  return {
    configuration,
    store: new PrismaGitLabConnectionStore(getPrisma()),
    oauth: new OpenIdGitLabConnectionOAuth(configuration, clientSecret),
    principals: createScmConnectionPrincipals(request, secret),
  };
}
