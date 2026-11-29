import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import {
  GitHubConnectionFailure,
  OpenIdGitHubConnectionOAuth,
  PrismaGitHubConnectionStore,
  type GitHubConnectionDependencies,
} from "@reviewrouter/features-auth/github-connection";
import { resolveGitHubUserAuthorizationAppSlug } from "@reviewrouter/features-auth";
import { readOptionalAuthEnv } from "../auth/auth-env";
import { assertDashboardSignedInMutationActor } from "./dashboard-mutations";
import { resolveReviewRouterPublicWebUrl } from "./codex-seed-script-url";
import { getPrisma } from "./prisma";

export function createGitHubConnectionDependencies(
  request: NextRequest,
): GitHubConnectionDependencies {
  const clientId = readOptionalAuthEnv("GITHUB_APP_CLIENT_ID");
  const clientSecret = readOptionalAuthEnv("GITHUB_APP_CLIENT_SECRET");
  const secret = readOptionalAuthEnv("AUTH_SECRET");
  if (!clientId || !clientSecret || !secret)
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
    principals: {
      async read() {
        const actor = await assertDashboardSignedInMutationActor();
        // Decode afresh after waits. jti changes on rolling JWT encoding; this
        // explicit generation changes only after a new successful sign-in.
        const token = await getToken({ req: request, secret });
        if (
          !token ||
          typeof token.scmSessionId !== "string" ||
          token.sourceProvider !== actor.sourceProvider ||
          token.externalUserId !== actor.externalUserId
        )
          return null;
        return { userId: actor.userId, sessionId: token.scmSessionId };
      },
    },
  };
}
