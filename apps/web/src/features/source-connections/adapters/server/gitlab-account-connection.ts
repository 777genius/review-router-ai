import type { NextRequest } from "next/server";
import {
  OpenIdGitLabConnectionOAuth,
  PrismaGitLabConnectionStore,
  type GitLabConnectionDependencies,
  type GitLabConnectionConfiguration,
  type GitLabConnectionStatus,
} from "@reviewrouter/features-auth/gitlab-connection";
import { getTokenEncryptionStatus } from "@reviewrouter/features-auth";
import { resolveReviewRouterPublicWebUrl } from "../../../workflow-provisioning/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { createScmConnectionPrincipals } from "./scm-connection-principals";

/** Separate GitLab.com product registration, not the sign-in OAuth client. */
function gitLabAccountConfiguration(): {
  configuration: GitLabConnectionConfiguration;
  clientSecret: string;
  secret: string;
} | null {
  const clientId = process.env.GITLAB_CONNECTION_CLIENT_ID;
  const clientSecret = process.env.GITLAB_CONNECTION_CLIENT_SECRET;
  const secret = process.env.AUTH_SECRET;
  if (
    !clientId ||
    !/^[^\s]{1,256}$/u.test(clientId) ||
    !clientSecret?.trim() ||
    !secret?.trim() ||
    !getTokenEncryptionStatus().configured ||
    (process.env.GITLAB_OAUTH_BASE_URL &&
      process.env.GITLAB_OAUTH_BASE_URL.replace(/\/+$/u, "") !==
        "https://gitlab.com")
  ) {
    return null;
  }
  return {
    configuration: {
      sourceBaseUrl: "https://gitlab.com",
      clientId,
      callbackUrl:
        resolveReviewRouterPublicWebUrl() + "/api/connections/gitlab/callback",
    },
    clientSecret,
    secret,
  };
}

/** Expose availability without exposing registration credentials. */
export function isGitLabAccountConnectionConfigured(): boolean {
  try {
    return gitLabAccountConfiguration() !== null;
  } catch {
    return false;
  }
}

/** Status only: no provider IO or credential returned to account settings. */
export async function readGitLabAccountConnection(
  userId: string,
): Promise<GitLabConnectionStatus | null> {
  const registered = gitLabAccountConfiguration();
  if (registered === null) return null;
  return new PrismaGitLabConnectionStore(getPrisma()).read(
    userId,
    registered.configuration,
  );
}

export function createGitLabAccountConnectionDependencies(
  request: NextRequest,
): GitLabConnectionDependencies {
  const registered = gitLabAccountConfiguration();
  if (registered === null) throw new Error("gitlab_connection_unavailable");
  const { configuration, clientSecret, secret } = registered;
  return {
    configuration,
    store: new PrismaGitLabConnectionStore(getPrisma()),
    oauth: new OpenIdGitLabConnectionOAuth(configuration, clientSecret),
    principals: createScmConnectionPrincipals(request, secret),
  };
}
