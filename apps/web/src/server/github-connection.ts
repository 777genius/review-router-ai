import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import {
  GitHubConnectionFailure,
  OpenIdGitHubConnectionOAuth,
  PrismaGitHubConnectionStore,
  type GitHubConnectionDependencies,
} from "@reviewrouter/features-auth/github-connection";
import { resolveGitHubUserAuthorizationAppSlug } from "@reviewrouter/features-auth";
import { assertDashboardSignedInMutationActor } from "./dashboard-mutations";
import { resolveReviewRouterPublicWebUrl } from "./codex-seed-script-url";
import { getPrisma } from "./prisma";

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
    principals: {
      async read() {
        const actor = await assertDashboardSignedInMutationActor();
        if (actor.sourceProvider === null) {
          // The selected central reader just re-read SQL and live authority.
          // Its opaque session is not a legacy JWT and is never decoded as one.
          const principal = actor.localPrincipal;
          return principal.centralBinding !== null && principal.sessionId
            ? { userId: principal.userId, sessionId: principal.sessionId }
            : null;
        }
        // Decode afresh after waits. jti changes on rolling JWT encoding; this
        // explicit generation changes only after a new successful sign-in.
        const token = await getToken({ req: request, secret });
        if (
          !token ||
          typeof token.scmSessionId !== "string" ||
          token.sourceProvider !== actor.sourceProvider ||
          token.externalUserId !== actor.externalUserId ||
          (actor.sourceProvider === "gitlab" &&
            token.sourceInstance !==
              actor.localPrincipal?.nativeIdentity?.instance)
        )
          return null;
        return { userId: actor.userId, sessionId: token.scmSessionId };
      },
    },
  };
}
