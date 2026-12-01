import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { NextAuthOptions } from "next-auth";
import Keycloak from "next-auth/providers/keycloak";
import { createAdapter } from "./adapter.ts";
import { resolveAdmission } from "./admission.ts";
import { clientId, issuer, origin, required, sessionCookie } from "./config.ts";
import type { CallbackTransaction } from "./transaction.ts";
import type { LiveProofs } from "./live-proof.ts";

export function authOptions(
  owner: CallbackTransaction,
  proofs: LiveProofs,
): NextAuthOptions {
  return {
    secret: required("RR_R0_AUTH_SECRET"),
    useSecureCookies: false,
    adapter: createAdapter(owner),
    session: {
      strategy: "database",
      maxAge: 120,
      updateAge: 0,
      generateSessionToken: () => randomBytes(32).toString("base64url"),
    },
    cookies: {
      sessionToken: {
        name: sessionCookie,
        options: { httpOnly: true, sameSite: "lax", path: "/", secure: false },
      },
    },
    providers: [
      Keycloak({
        clientId,
        clientSecret: required("RR_R0_CLIENT_SECRET"),
        issuer,
        checks: ["pkce", "state", "nonce"],
        authorization: {
          params: { scope: "openid profile identity.resolve:self" },
        },
        async profile(profile, tokens) {
          assert.equal(
            profile.email,
            undefined,
            "Real OIDC evidence must omit email",
          );
          assert.ok(
            typeof tokens.access_token === "string" &&
              tokens.access_token.length > 0,
          );
          // All provider and Identity IO completes before the first SQL BEGIN.
          const proof = await resolveAdmission(tokens.access_token, proofs);
          await owner.admit(proof);
          return {
            id: proof.accountId,
            name: "R0 fixture person",
            email: null,
          };
        },
      }),
    ],
    callbacks: {
      async redirect() {
        return origin;
      },
      async session({ session, user }) {
        assert.equal(user.email, "");
        return {
          expires: session.expires,
          user: { name: user.name ?? null, email: null, image: null },
        };
      },
    },
    logger: {
      error(code) {
        process.stderr.write(JSON.stringify({ r0NextAuthError: code }) + "\n");
      },
      warn(code) {
        process.stderr.write(
          JSON.stringify({ r0NextAuthWarning: code }) + "\n",
        );
      },
      debug() {},
    },
  };
}
