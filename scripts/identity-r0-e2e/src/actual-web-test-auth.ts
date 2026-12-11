import assert from "node:assert/strict";
import type { IdentitySessionConfiguration } from "@reviewrouter/features-auth/identity/configuration";
import { createProductionCentralWebAuth } from "../../../apps/web/src/features/auth/application/central-production-composition.ts";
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
 * composition contract, injecting the same controlled loopback Identity peer
 * through its explicit construction seam.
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
  const socialProfile = process.env.RR_R0_SOCIAL_PROFILE ?? "none";
  assert.ok(
    socialProfile === "none" ||
      socialProfile === "github" ||
      socialProfile === "google" ||
      socialProfile === "github-gitlab",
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

  // The page offers only GitHub and GitLab. The joint Google profile signs in to
  // ReviewRouter through the public endpoint and Identity's own chooser.
  const brokerHints =
    socialProfile === "github"
      ? { github: "github" }
      : socialProfile === "github-gitlab"
        ? { github: "github", gitlab: "gitlab" }
        : {};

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
  // The fixture's first sign-ins must create their owners; production keeps
  // account creation closed until the existing owners are bound.
  setEnvironment("IDENTITY_ACCOUNT_CREATION", "automatic");

  // Bind the exact TEST construction to the reviewed producer revision without
  // letting the production module read fixture-only environment variables.
  assert.match(identitySource, /^[a-f0-9]{40}$/u);
  return createProductionCentralWebAuth({ identity, brokerHints });
}
