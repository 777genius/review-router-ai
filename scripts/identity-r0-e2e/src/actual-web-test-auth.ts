import assert from "node:assert/strict";
import { Issuer } from "openid-client";
import { OpenIdGitHubConnectionOAuth } from "@reviewrouter/features-auth/github-connection";
import { createProductionCentralWebAuth } from "../../../apps/web/src/auth/central-production-composition.ts";
import { lifecycleWorkloadClientId } from "./lifecycle-wire.ts";
import {
  authorityId,
  clientId,
  clockUncertaintyMilliseconds,
  consumerId,
  databaseUrl,
  identityOrigin,
  incarnation,
  issuer,
  localSessionMilliseconds,
  origin,
  policyId,
  required,
  sessionCookie,
} from "./config.ts";

function setIdentityEnvironment(
  name: string,
  value: string | undefined,
): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

/**
 * The actual-host harness maps isolated RR_R0 fixture inputs into the exact
 * production composition contract. Production code never reads RR_R0_*.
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

  setIdentityEnvironment("NEXTAUTH_URL", origin);
  setIdentityEnvironment("AUTH_SECRET", secret);
  setIdentityEnvironment("IDENTITY_ENDPOINT", identityOrigin);
  setIdentityEnvironment("IDENTITY_ISSUER", issuer);
  setIdentityEnvironment("IDENTITY_AUTHORITY_ID", authorityId);
  setIdentityEnvironment("IDENTITY_AUTHORITY_INCARNATION", incarnation);
  setIdentityEnvironment("IDENTITY_CONSUMER_ID", consumerId);
  setIdentityEnvironment("IDENTITY_ACCEPTED_POLICY_ID", policyId);
  setIdentityEnvironment("IDENTITY_REQUEST_TIMEOUT_MS", "5000");
  setIdentityEnvironment("IDENTITY_MAXIMUM_STATUS_AGE_MS", "60000");
  setIdentityEnvironment(
    "IDENTITY_CLOCK_UNCERTAINTY_MS",
    String(clockUncertaintyMilliseconds),
  );
  setIdentityEnvironment(
    "IDENTITY_LOCAL_SESSION_MAX_AGE_MS",
    String(localSessionMilliseconds),
  );
  setIdentityEnvironment("IDENTITY_MAXIMUM_LIVE_SESSIONS", "32");
  setIdentityEnvironment(
    "IDENTITY_SESSION_MAX_AGE_SECONDS",
    String(localSessionMilliseconds / 1_000),
  );
  setIdentityEnvironment("IDENTITY_SESSION_COOKIE", sessionCookie);
  setIdentityEnvironment("IDENTITY_ADOPTION_INTENT_MAX_AGE_SECONDS", "300");
  setIdentityEnvironment("IDENTITY_ADOPTION_NATIVE_PROOF_MAX_AGE_SECONDS", "120");
  setIdentityEnvironment("IDENTITY_WEB_CLIENT_ID", clientId);
  setIdentityEnvironment("IDENTITY_WEB_CLIENT_SECRET", clientSecret);
  setIdentityEnvironment(
    "IDENTITY_WEB_STATUS_CLIENT_ID",
    lifecycleWorkloadClientId,
  );
  setIdentityEnvironment(
    "IDENTITY_WEB_STATUS_CLIENT_SECRET",
    required("RR_R5_STATUS_CLIENT_SECRET"),
  );

  const adoptionClientId =
    adoptionOrigin === undefined
      ? "unused-test-adoption-client"
      : required("RR_R0_ADOPTION_CLIENT_ID");
  const adoptionClientSecret =
    adoptionOrigin === undefined
      ? "unused-test-adoption-secret"
      : required("RR_R0_ADOPTION_CLIENT_SECRET");
  setIdentityEnvironment("GITHUB_APP_CLIENT_ID", adoptionClientId);
  setIdentityEnvironment("GITHUB_APP_CLIENT_SECRET", adoptionClientSecret);
  setIdentityEnvironment(
    "IDENTITY_GITHUB_BROKER_HINT",
    socialProfile === "github" || socialProfile === "github-gitlab-google"
      ? "github"
      : undefined,
  );
  setIdentityEnvironment(
    "IDENTITY_GOOGLE_BROKER_HINT",
    socialProfile === "google" || socialProfile === "github-gitlab-google"
      ? "google"
      : undefined,
  );

  const githubOAuth =
    adoptionOrigin === undefined
      ? undefined
      : new OpenIdGitHubConnectionOAuth(
          {
            appSlug: "reviewrouter",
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

  return createProductionCentralWebAuth(
    githubOAuth === undefined ? {} : { githubOAuth },
  );
}
