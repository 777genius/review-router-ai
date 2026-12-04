import assert from "node:assert/strict";
import { Issuer } from "openid-client";
import { OpenIdGitHubConnectionOAuth } from "@reviewrouter/features-auth/github-connection";
import type { IdentitySessionConfiguration } from "@reviewrouter/features-auth/identity/configuration";
import { createProductionCentralWebAuth } from "../../../apps/web/src/auth/central-production-composition.ts";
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

function setEnvironment(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

/**
 * Actual-host only: map the isolated R0 fixture into the production Web
 * composition contract, injecting the same controlled loopback Identity and
 * GitHub OAuth peers through its explicit construction seam.
 */
export function createActualWebTestAuth() {
  const database = databaseUrl(
    "RR_R0_DATABASE_URL",
    "review_router_identity_r0_test",
  );
  assert.equal(process.env.DATABASE_URL, database);
  assert.equal(process.env.NEXTAUTH_URL, origin);
  const secret = required("RR_R0_AUTH_SECRET");
  const humanClientSecret = required("RR_R0_CLIENT_SECRET");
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

  const statusClientSecret = required("RR_R5_STATUS_CLIENT_SECRET");
  const identity: IdentitySessionConfiguration = {
    endpoint: identityOrigin,
    issuer,
    authorityId,
    authorityIncarnation: incarnation,
    consumerId,
    policyId,
    requestTimeoutMs: 5_000,
    maximumStatusAgeMs: 60_000,
    clockUncertaintyMs: clockUncertaintyMilliseconds,
    localSessionMaxAgeMs: localSessionMilliseconds,
    maximumLiveSessions: 32,
    transportSecurity: "loopback-test",
    statusCredential: {
      clientId: lifecycleWorkloadClientId,
      clientSecret: statusClientSecret,
    },
  };

  const adoptionClientId =
    adoptionOrigin === undefined
      ? "unused-r0-adoption-client"
      : required("RR_R0_ADOPTION_CLIENT_ID");
  const adoptionClientSecret =
    adoptionOrigin === undefined
      ? "unused-r0-adoption-secret"
      : required("RR_R0_ADOPTION_CLIENT_SECRET");
  const githubOAuth =
    adoptionOrigin === undefined
      ? undefined
      : new OpenIdGitHubConnectionOAuth(
          {
            appSlug: "reviewrouter-adoption-test",
            clientId: adoptionClientId,
            callbackUrl: origin + "/api/auth/callback/github",
          },
          adoptionClientSecret,
          new Issuer({
            issuer: adoptionOrigin,
            authorization_endpoint: adoptionOrigin + "/authorize",
            token_endpoint: adoptionOrigin + "/token",
          }),
          adoptionOrigin + "/user",
        );

  const brokerHints =
    socialProfile === "none"
      ? {}
      : socialProfile === "google"
        ? { google: "google" }
        : {
            github: "github",
            ...(socialProfile === "github-gitlab-google"
              ? { gitlab: "gitlab", google: "google" }
              : {}),
          };

  setEnvironment("NEXTAUTH_URL", origin);
  setEnvironment("AUTH_SECRET", secret);
  setEnvironment("IDENTITY_WEB_CLIENT_ID", clientId);
  setEnvironment("IDENTITY_WEB_CLIENT_SECRET", humanClientSecret);
  setEnvironment("IDENTITY_WEB_STATUS_CLIENT_ID", lifecycleWorkloadClientId);
  setEnvironment("IDENTITY_WEB_STATUS_CLIENT_SECRET", statusClientSecret);
  setEnvironment("IDENTITY_SESSION_COOKIE", sessionCookie);
  setEnvironment(
    "IDENTITY_SESSION_MAX_AGE_SECONDS",
    String(localSessionMilliseconds / 1_000),
  );
  setEnvironment("IDENTITY_ADOPTION_INTENT_MAX_AGE_SECONDS", "300");
  setEnvironment("IDENTITY_ADOPTION_NATIVE_PROOF_MAX_AGE_SECONDS", "120");
  setEnvironment("GITHUB_APP_CLIENT_ID", adoptionClientId);
  setEnvironment("GITHUB_APP_CLIENT_SECRET", adoptionClientSecret);
  setEnvironment("GITHUB_APP_SLUG", "reviewrouter-adoption-test");

  // Bind the exact TEST construction to the reviewed producer revision without
  // letting the production module read fixture-only environment variables.
  assert.match(identitySource, /^[a-f0-9]{40}$/u);
  return createProductionCentralWebAuth({
    identity,
    brokerHints,
    ...(githubOAuth === undefined ? {} : { githubOAuth }),
  });
}
