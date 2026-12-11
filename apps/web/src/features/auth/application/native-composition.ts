import { getServerSession, type NextAuthOptions } from "next-auth";
import { cache } from "react";
import {
  getAuthEnvironmentStatus,
  isGitHubAuthConfigured,
  isGitLabAuthConfigured,
} from "./auth-env";
import { handleAuthRoute } from "./auth-route";
import type { WebAuthComposition, WebAuthSession } from "./composition";

/** The existing provider/JWT composition remains the ordinary checked-in root. */
export function createNativeWebAuth(
  options: NextAuthOptions,
): WebAuthComposition {
  const readSession = cache(async (): Promise<WebAuthSession> => {
    let sessionId: string | null = null;
    let expiresAtMilliseconds: number | undefined;
    const session = await getServerSession({
      ...options,
      callbacks: {
        ...options.callbacks,
        async session(input) {
          // The real getServerSession RSC path removes public body.expires.
          // Keep the original verified JWT deadline before that projection;
          // the native JWT callback preserves this decoded exp on session reads.
          const expiry = "token" in input ? input.token.exp : undefined;
          if (
            typeof expiry === "number" &&
            Number.isSafeInteger(expiry) &&
            expiry > 0 &&
            Number.isSafeInteger(expiry * 1_000)
          )
            expiresAtMilliseconds = expiry * 1_000;
          if (
            "token" in input &&
            typeof input.token.scmSessionId === "string" &&
            input.token.scmSessionId.length > 0
          )
            sessionId = input.token.scmSessionId;
          return options.callbacks?.session
            ? await options.callbacks.session(input)
            : input.session;
        },
      },
    });
    return {
      session,
      sessionId,
      central: null,
      authority:
        session === null
          ? null
          : {
              valid: () =>
                expiresAtMilliseconds !== undefined &&
                expiresAtMilliseconds > Date.now(),
            },
    };
  });
  return {
    environment: getAuthEnvironmentStatus,
    publicConfiguration: () => ({
      kind: "native",
      github: isGitHubAuthConfigured(),
      gitlab: isGitLabAuthConfigured(),
    }),
    handleRoute: (request, context) =>
      handleAuthRoute(request, context, options),
    readSession,
    canSignInSilently: async () => false,
  };
}
