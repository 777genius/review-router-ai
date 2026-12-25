import { randomBytes } from "node:crypto";
import type { NextAuthOptions } from "next-auth";
import Keycloak from "next-auth/providers/keycloak";
import type { CentralSessionAuthorityPort } from "@reviewrouter/features-auth/central-session";
import { createCentralNextAuthAdapter } from "./central-nextauth-adapter";
import {
  centralCallbackUrl,
  type CentralWebAuthConfiguration,
} from "./central-auth-configuration";
import type { CentralSessionRequest } from "./central-session-request";

/** Browsers keep a cookie at most 400 days; Identity decides when a sign-in ends. */
const persistentCookieMaxAgeSeconds = 400 * 24 * 60 * 60;

export interface CentralRedirectTarget {
  value: string;
}

export function createCentralAuthOptions(
  configuration: CentralWebAuthConfiguration,
  authority: CentralSessionAuthorityPort,
  owner: CentralSessionRequest,
  target: CentralRedirectTarget,
  brokerHint?: string,
): NextAuthOptions {
  const secure = new URL(configuration.origin).protocol === "https:";
  return {
    secret: configuration.secret,
    useSecureCookies: secure,
    adapter: createCentralNextAuthAdapter(owner),
    session: {
      strategy: "database",
      maxAge: configuration.persistentSignIn
        ? persistentCookieMaxAgeSeconds
        : configuration.sessionMaxAgeSeconds,
      updateAge: 0,
      generateSessionToken: () => randomBytes(32).toString("base64url"),
    },
    cookies: {
      sessionToken: {
        name: configuration.sessionCookie,
        options: { httpOnly: true, sameSite: "lax", path: "/", secure },
      },
    },
    pages: { signIn: "/auth/signin", error: "/auth/signin" },
    providers: [
      Keycloak({
        id: "identity",
        name: "Identity",
        clientId: configuration.clientId,
        clientSecret: configuration.clientSecret,
        issuer: configuration.issuer,
        checks: ["pkce", "state", "nonce"],
        authorization: {
          params: {
            scope:
              "openid profile identity.resolve:self" +
              (configuration.persistentSignIn ? " offline_access" : ""),
            response_mode: "query",
            ...(brokerHint === undefined ? {} : { kc_idp_hint: brokerHint }),
          },
        },
        async profile(_profile, tokens) {
          if (configuration.persistentSignIn && tokens.refresh_token)
            owner.holdRefreshToken(tokens.refresh_token);
          if (typeof tokens.access_token !== "string" || !tokens.access_token)
            throw new Error("central_access_token_unavailable");
          // Resolver/provider IO ends before the request opens a SQL transaction.
          const proof = await authority.resolve(tokens.access_token);
          await owner.admit(proof);
          return {
            id: proof.facts.accountId,
            name: null,
            email: null,
            image: null,
          };
        },
      }),
    ],
    callbacks: {
      async redirect({ url }) {
        target.value = centralCallbackUrl(url, configuration.origin);
        return target.value;
      },
      async session() {
        // The local principal is server-only and is read from the same adapter
        // operation. Email, provider subjects and proof material are not projected.
        return {
          expires: owner.presentedSessionExpiry(),
          user: { name: "Your account", email: null, image: null },
        };
      },
    },
    logger: {
      error() {
        process.stderr.write('{"webCentralAuth":"library-failure"}\n');
      },
      warn() {
        process.stderr.write('{"webCentralAuth":"library-warning"}\n');
      },
      debug() {},
    },
  };
}
