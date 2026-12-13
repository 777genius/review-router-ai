import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import {
  isCentralConsentSessionId,
  isNativeConsentSessionId,
} from "@reviewrouter/features-auth/github-connection";
import type { ScmConsentActor } from "@reviewrouter/features-auth/gitlab-connection";
import { assertDashboardSignedInMutationActor } from "../../../workspace-access/server";
import { webAuth } from "../../../auth/server";

/** The same admitted local session generation owns both product consent flows. */
export function createScmConnectionPrincipals(
  request: NextRequest,
  secret: string,
): { read(): Promise<ScmConsentActor | null> } {
  return {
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
  };
}
