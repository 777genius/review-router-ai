import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  PrismaCentralSessionStore,
  type CentralSessionAuthorityPort,
} from "@reviewrouter/features-auth/central-session";
import {
  OpenIdGitHubConnectionOAuth,
  PrismaGitHubConnectionStore,
} from "@reviewrouter/features-auth/github-connection";
import { Issuer } from "openid-client";
import { createCentralWebAuth } from "../../../apps/web/src/features/auth/application/central-composition.ts";
import { getPrisma } from "../../../apps/web/src/platform/database/prisma.ts";
import { createIdentitySessionAuthority } from "@reviewrouter/identity-integration/session";
import { lifecycleWorkloadClientId } from "./lifecycle-wire.ts";
import {
  authorityId,
  clientId,
  clockUncertaintyMilliseconds,
  consumerId,
  databaseUrl,
  identityOrigin,
  identitySource,
  incarnation,
  issuer,
  localSessionMilliseconds,
  origin,
  policyId,
  required,
  sessionCookie,
} from "./config.ts";

function createTestAuthority(): CentralSessionAuthorityPort {
  return createIdentitySessionAuthority({
    endpoint: identityOrigin,
    issuer,
    transportSecurity: "loopback-test",
    authorityId,
    authorityIncarnation: incarnation,
    consumerId,
    policyId,
    requestTimeoutMs: 5_000,
    maximumStatusAgeMs: 60_000,
    clockUncertaintyMs: clockUncertaintyMilliseconds,
    localSessionMaxAgeMs: localSessionMilliseconds,
    maximumLiveSessions: 32,
    statusCredential: {
      clientId: lifecycleWorkloadClientId,
      clientSecret: required("RR_R5_STATUS_CLIENT_SECRET"),
    },
  });
}

/**
 * Selected only by a reviewed source materialization of auth-deployment.ts
 * inside the isolated TEST checkout. It does not select a production profile.
 */
export function createActualWebTestAuth() {
  const database = databaseUrl(
    "RR_R0_DATABASE_URL",
    "review_router_identity_r0_test",
  );
  assert.equal(process.env.DATABASE_URL, database);
  assert.equal(process.env.NEXTAUTH_URL, origin);
  const secret = required("RR_R0_AUTH_SECRET");
  const clientSecret = required("RR_R0_CLIENT_SECRET");
  const adoptionOrigin = process.env.RR_R0_ADOPTION_ORIGIN;
  if (adoptionOrigin !== undefined) {
    const address = new URL(adoptionOrigin);
    assert.equal(address.protocol, "http:");
    assert.equal(address.hostname, "127.0.0.1");
    assert.equal(address.origin, adoptionOrigin);
  }
  const socialProfile = process.env.RR_R0_SOCIAL_PROFILE ?? "none";
  assert.ok(
    socialProfile === "none" ||
      socialProfile === "github" ||
      socialProfile === "google" ||
      socialProfile === "github-gitlab-google",
  );
  assert.equal(process.env.AUTH_SECRET, secret);
  const authorityConfigurationIdentity = createHash("sha256")
    .update(
      JSON.stringify({
        kind: "review-router-actual-web-test-v1",
        identitySource,
        database,
        identityOrigin,
        authorityId,
        incarnation,
        consumerId,
        policyId,
        localSessionMilliseconds,
        clockUncertaintyMilliseconds,
        maximumStatusAgeMilliseconds: 60_000,
        maximumLiveSessions: 32,
        issuer,
        clientId,
        clientSecret,
        statusClientSecret: required("RR_R5_STATUS_CLIENT_SECRET"),
        adoption:
          adoptionOrigin === undefined
            ? null
            : {
                origin: adoptionOrigin,
                clientId: required("RR_R0_ADOPTION_CLIENT_ID"),
                clientSecret: required("RR_R0_ADOPTION_CLIENT_SECRET"),
              },
        secret,
      }),
    )
    .digest("hex");
  const databaseOwner = getPrisma();
  const store = new PrismaCentralSessionStore(databaseOwner, { consumerId });
  return createCentralWebAuth({
    configuration: {
      origin,
      issuer,
      clientId,
      clientSecret,
      secret,
      sessionCookie,
      sessionMaxAgeSeconds: localSessionMilliseconds / 1_000,
      intentMaxAgeSeconds: 300,
      maximumIntents: 32,
      brokerHints:
        socialProfile === "none"
          ? {}
          : socialProfile === "google"
            ? { google: "google" }
            : {
                github: "github",
                ...(socialProfile === "github-gitlab-google"
                  ? { gitlab: "gitlab", google: "google" }
                  : {}),
              },
    },
    authorityConfigurationIdentity,
    createAuthority: createTestAuthority,
    store,
    ...(adoptionOrigin === undefined
      ? {}
      : {
          adoption: {
            configuration: {
              policy: "dual-session-control" as const,
              intentMaxAgeSeconds: 300,
              nativeProofMaxAgeSeconds: 120,
            },
            store,
            oauth: new OpenIdGitHubConnectionOAuth(
              {
                appSlug: "reviewrouter-adoption-test",
                clientId: required("RR_R0_ADOPTION_CLIENT_ID"),
                callbackUrl: origin + "/api/auth/callback/github",
              },
              required("RR_R0_ADOPTION_CLIENT_SECRET"),
              new Issuer({
                issuer: adoptionOrigin,
                authorization_endpoint: adoptionOrigin + "/authorize",
                token_endpoint: adoptionOrigin + "/token",
              }),
              adoptionOrigin + "/user",
            ),
          },
        }),
    cancelConsent: (sessionId) =>
      new PrismaGitHubConnectionStore(databaseOwner).cancelSession(sessionId),
  });
}
