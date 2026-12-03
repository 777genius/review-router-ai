import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  PrismaCentralSessionStore,
  type CentralSessionAuthorityPort,
} from "@reviewrouter/features-auth/central-session";
import { PrismaGitHubConnectionStore } from "@reviewrouter/features-auth/github-connection";
import { createCentralWebAuth } from "../../../apps/web/src/features/auth/application/central-composition.ts";
import { getPrisma } from "../../../apps/web/src/platform/database/prisma.ts";
import { resolveAdmission } from "./admission.ts";
import { LiveProofs } from "./live-proof.ts";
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
  const proofs = new LiveProofs();
  return {
    async resolve(accessToken) {
      const admission = await resolveAdmission(accessToken, proofs);
      const facts = Object.freeze({
        authorityId,
        authorityIncarnation: admission.incarnation,
        accountId: admission.accountId,
        accountRevision: admission.revision,
        securityEpoch: admission.epoch,
        attachmentGeneration: admission.generation,
        authoritySessionId: admission.authoritySessionId,
        authenticatedAt: admission.authenticatedAt,
        admissionExpiresAt: admission.admissionExpiresAt,
        sessionDeadline: admission.expiresAt,
      });
      return {
        facts,
        valid: () => proofs.live(admission.liveProof),
        reserve: (digest, issued) =>
          proofs.reserve(digest, issued, admission.liveProof),
      };
    },
    use: (digest, facts) => proofs.use(digest, facts),
    forget: (digest) => proofs.forget(digest),
  };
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
        secret,
      }),
    )
    .digest("hex");
  const databaseOwner = getPrisma();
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
    store: new PrismaCentralSessionStore(databaseOwner, { consumerId }),
    cancelConsent: (sessionId) =>
      new PrismaGitHubConnectionStore(databaseOwner).cancelSession(sessionId),
  });
}
