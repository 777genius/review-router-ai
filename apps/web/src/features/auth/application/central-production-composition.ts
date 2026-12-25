import { createHash } from "node:crypto";
import { PrismaGitHubConnectionStore } from "@reviewrouter/features-auth/github-connection";
import { PrismaCentralSessionStore } from "@reviewrouter/features-auth/central-session";
import { getTokenEncryptionStatus } from "@reviewrouter/features-auth";
import { createIdentitySessionAuthority } from "@reviewrouter/features-auth/identity/session";
import type { IdentitySessionConfiguration } from "@reviewrouter/features-auth/identity/configuration";
import { getPrisma } from "../../../platform/database/prisma";
import { createCentralWebAuth } from "./central-composition";
import type { CentralWebAuthDependencies } from "./central-composition";
import type { CentralAccountCreation } from "./central-auth-configuration";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("central_identity_configuration_missing");
  return value;
}

function positiveInteger(name: string, maximum: number): number {
  const value = Number(required(name));
  if (!Number.isSafeInteger(value) || value <= 0 || value > maximum)
    throw new Error("central_identity_configuration_invalid");
  return value;
}

/** Time between a sign-in button press and its Identity callback. */
const signInIntentMaxAgeSeconds = 300;

function optional(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

/**
 * New accounts stay closed unless the operator explicitly opens them, after the
 * existing owners are bound. Any other value fails startup.
 */
function accountCreation(): CentralAccountCreation {
  const value = optional("IDENTITY_ACCOUNT_CREATION") ?? "closed";
  if (value !== "closed" && value !== "automatic")
    throw new Error("central_identity_configuration_invalid");
  return value;
}

/**
 * Requires Identity to grant `offline_access` to the Web client and to accept
 * its older sign-ins; enable it only after both. Tokens are stored encrypted.
 */
function persistentSignIn(): boolean {
  const value = optional("IDENTITY_PERSISTENT_SIGN_IN") ?? "disabled";
  if (value !== "disabled" && value !== "enabled")
    throw new Error("central_identity_configuration_invalid");
  if (value === "enabled" && !getTokenEncryptionStatus().configured)
    throw new Error("central_identity_token_encryption_missing");
  return value === "enabled";
}

function nonNegativeInteger(name: string, maximum: number): number {
  const value = Number(required(name));
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum)
    throw new Error("central_identity_configuration_invalid");
  return value;
}

/**
 * Explicit production construction, selected by `auth-deployment.ts` only for an
 * `identity` deployment; every required input must be set.
 */
export function createProductionCentralWebAuth(
  overrides: {
    /** Controlled loopback peers and broker aliases are TEST-only construction inputs. */
    readonly identity?: IdentitySessionConfiguration;
    readonly brokerHints?: CentralWebAuthDependencies["configuration"]["brokerHints"];
  } = {},
) {
  // Next replaces direct NODE_ENV reads at build time; this guard owns the
  // running server's environment, including an isolated TEST production build.
  if (
    (overrides.identity !== undefined || overrides.brokerHints !== undefined) &&
    Reflect.get(process.env, "NODE_ENV") !== "test"
  )
    throw new Error("central_identity_test_overrides_forbidden");
  const identity: IdentitySessionConfiguration = overrides.identity ?? {
    endpoint: required("IDENTITY_ENDPOINT"),
    issuer: required("IDENTITY_ISSUER"),
    authorityId: required("IDENTITY_AUTHORITY_ID"),
    authorityIncarnation: required("IDENTITY_AUTHORITY_INCARNATION"),
    consumerId: required("IDENTITY_CONSUMER_ID"),
    policyId: required("IDENTITY_ACCEPTED_POLICY_ID"),
    requestTimeoutMs: positiveInteger("IDENTITY_REQUEST_TIMEOUT_MS", 10_000),
    maximumStatusAgeMs: positiveInteger(
      "IDENTITY_MAXIMUM_STATUS_AGE_MS",
      60_000,
    ),
    clockUncertaintyMs: nonNegativeInteger(
      "IDENTITY_CLOCK_UNCERTAINTY_MS",
      59_999,
    ),
    localSessionMaxAgeMs: positiveInteger(
      "IDENTITY_LOCAL_SESSION_MAX_AGE_MS",
      86_400_000,
    ),
    maximumLiveSessions: positiveInteger(
      "IDENTITY_MAXIMUM_LIVE_SESSIONS",
      10_000,
    ),
    transportSecurity: "https",
    statusCredential: {
      clientId: required("IDENTITY_WEB_STATUS_CLIENT_ID"),
      clientSecret: required("IDENTITY_WEB_STATUS_CLIENT_SECRET"),
    },
  };
  const loopbackTest = identity.transportSecurity === "loopback-test";
  const origin = required("NEXTAUTH_URL");
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    throw new Error("central_identity_origin_invalid");
  }
  const loopbackHost = ["127.0.0.1", "[::1]", "localhost"].includes(
    parsedOrigin.hostname,
  );
  if (
    parsedOrigin.origin !== origin ||
    parsedOrigin.pathname !== "/" ||
    parsedOrigin.search !== "" ||
    parsedOrigin.hash !== "" ||
    parsedOrigin.username !== "" ||
    parsedOrigin.password !== "" ||
    (!loopbackTest && parsedOrigin.protocol !== "https:") ||
    (loopbackTest &&
      parsedOrigin.protocol !== "https:" &&
      !(parsedOrigin.protocol === "http:" && loopbackHost))
  )
    throw new Error("central_identity_origin_invalid");
  if (identity.consumerId !== "reviewrouter" && !loopbackTest)
    throw new Error("central_identity_consumer_mismatch");

  const humanClientId = required("IDENTITY_WEB_CLIENT_ID");
  const humanClientSecret = required("IDENTITY_WEB_CLIENT_SECRET");
  const statusClient = identity.statusCredential;
  if (
    humanClientId === statusClient.clientId ||
    humanClientSecret === statusClient.clientSecret
  )
    throw new Error("central_identity_client_separation_invalid");
  const authSecret = required("AUTH_SECRET");
  const sessionCookie = required("IDENTITY_SESSION_COOKIE");
  if (!loopbackTest && !sessionCookie.startsWith("__Host-"))
    throw new Error("central_identity_cookie_policy_invalid");
  const sessionMaxAgeSeconds = positiveInteger(
    "IDENTITY_SESSION_MAX_AGE_SECONDS",
    86_400,
  );
  if (sessionMaxAgeSeconds * 1_000 > identity.localSessionMaxAgeMs)
    throw new Error("central_identity_session_policy_invalid");

  // The page offers GitHub (required) and GitLab (when its broker is registered).
  const gitlabBrokerHint = optional("IDENTITY_GITLAB_BROKER_HINT");
  const brokerHints = overrides.brokerHints ?? {
    github: required("IDENTITY_GITHUB_BROKER_HINT"),
    ...(gitlabBrokerHint === undefined ? {} : { gitlab: gitlabBrokerHint }),
  };
  const newAccounts = accountCreation();
  const persistent = persistentSignIn();
  const prisma = getPrisma();
  const store = new PrismaCentralSessionStore(prisma, {
    consumerId: identity.consumerId,
  });
  const authorityConfigurationIdentity = createHash("sha256")
    .update(
      JSON.stringify({
        identity,
        humanClientId,
        humanClientSecret,
        authSecret,
        brokerHints,
        newAccounts,
        persistent,
        sessionCookie,
        sessionMaxAgeSeconds,
        signInIntentMaxAgeSeconds,
      }),
    )
    .digest("hex");

  let ownedAuthority:
    | ReturnType<typeof createIdentitySessionAuthority>
    | undefined;
  const dependencies: CentralWebAuthDependencies = {
    configuration: {
      origin,
      issuer: identity.issuer,
      clientId: humanClientId,
      clientSecret: humanClientSecret,
      secret: authSecret,
      sessionCookie,
      sessionMaxAgeSeconds,
      persistentSignIn: persistent,
      intentMaxAgeSeconds: signInIntentMaxAgeSeconds,
      maximumIntents: 32,
      brokerHints,
      accountCreation: newAccounts,
    },
    authorityConfigurationIdentity,
    createAuthority: () => {
      ownedAuthority = createIdentitySessionAuthority(identity, {
        // Also without renewal: sessions from before it was turned off still
        // hold a token that sign-out must end at Identity.
        client: { clientId: humanClientId, clientSecret: humanClientSecret },
        ...(persistent ? { renewalStore: store } : {}),
      });
      return ownedAuthority;
    },
    store,
    cancelConsent: (sessionId) =>
      new PrismaGitHubConnectionStore(prisma).cancelSession(sessionId),
  };
  const composition = createCentralWebAuth(dependencies);
  let closing: Promise<void> | undefined;
  return {
    ...composition,
    close: () => {
      closing ??= ownedAuthority?.close() ?? Promise.resolve();
      return closing;
    },
  };
}
