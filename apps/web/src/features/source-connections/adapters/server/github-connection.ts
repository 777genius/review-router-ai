import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import {
  GitHubConnectionFailure,
  isCentralConsentSessionId,
  isNativeConsentSessionId,
  OpenIdGitHubConnectionOAuth,
  PrismaGitHubConnectionStore,
  type GitHubConnectionDependencies,
} from "@reviewrouter/features-auth/github-connection";
import { resolveGitHubUserAuthorizationAppSlug } from "@reviewrouter/features-auth";
import { assertDashboardSignedInMutationActor } from "../../../workspace-access/server";
import { resolveReviewRouterPublicWebUrl } from "../../../workflow-provisioning/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { webAuth } from "../../../auth/server";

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
          const binding = principal.centralBinding;
          if (
            binding === null ||
            !isCentralConsentSessionId(principal.sessionId)
          )
            return null;
          const authenticated = await webAuth.readSession();
          const session = authenticated.central?.session;
          const authority = authenticated.authority;
          if (
            authenticated.central?.user.userId !== principal.userId ||
            session?.sessionId !== principal.sessionId ||
            session.bindingId !== binding.bindingId ||
            session.bindingRevision.toString() !== binding.bindingRevision ||
            session.accountRevision.toString() !== binding.accountRevision ||
            session.securityEpoch.toString() !== binding.securityEpoch ||
            session.attachmentGeneration.toString() !==
              binding.attachmentGeneration ||
            authority === null ||
            !authority.valid()
          )
            return null;
          return {
            userId: principal.userId,
            sessionId: principal.sessionId,
            centralAuthorityValid: authority.valid.bind(authority),
          };
        }
        // Decode afresh after waits. jti changes on rolling JWT encoding; this
        // explicit generation changes only after a new successful sign-in.
        const token = await getToken({ req: request, secret });
        if (
          !token ||
          !isNativeConsentSessionId(token.scmSessionId) ||
          token.sourceProvider !== actor.sourceProvider ||
          token.externalUserId !== actor.externalUserId
        )
          return null;
        return { userId: actor.userId, sessionId: token.scmSessionId };
      },
    },
  };
}
