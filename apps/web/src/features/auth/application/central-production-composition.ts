import { createHash } from "node:crypto";
import {
  OpenIdGitHubConnectionOAuth,
  PrismaGitHubConnectionStore,
} from "@reviewrouter/features-auth/github-connection";
import { PrismaCentralSessionStore } from "@reviewrouter/features-auth/central-session";
import { createIdentitySessionAuthority } from "@reviewrouter/features-auth/identity/session";
import type { IdentitySessionConfiguration } from "@reviewrouter/features-auth/identity/configuration";
import { getPrisma } from "../../../platform/database/prisma";
import { createCentralWebAuth } from "./central-composition";
import type { CentralWebAuthDependencies } from "./central-composition";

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

function nonNegativeInteger(name: string, maximum: number): number {
  const value = Number(required(name));
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum)
    throw new Error("central_identity_configuration_invalid");
  return value;
}

/**
 * Explicit production construction. The native deployment remains selected until
 * an operator-approved deployment revision selects this factory after R6.
 */
export function createProductionCentralWebAuth(
  overrides: {
    /** Controlled loopback peers and broker aliases are TEST-only construction inputs. */
    readonly identity?: IdentitySessionConfiguration;
    readonly githubOAuth?: Pick<
      OpenIdGitHubConnectionOAuth,
      "begin" | "proveIdentity"
    >;
    readonly brokerHints?: CentralWebAuthDependencies["configuration"]["brokerHints"];
  } = {},
) {
  // Next replaces direct NODE_ENV reads at build time; this guard owns the
  // running server's environment, including an isolated TEST production build.
  if (
    (overrides.identity !== undefined ||
      overrides.githubOAuth !== undefined ||
      overrides.brokerHints !== undefined) &&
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
  const intentMaxAgeSeconds = positiveInteger(
    "IDENTITY_ADOPTION_INTENT_MAX_AGE_SECONDS",
    300,
  );
  const nativeProofMaxAgeSeconds = positiveInteger(
    "IDENTITY_ADOPTION_NATIVE_PROOF_MAX_AGE_SECONDS",
    120,
  );
  if (
    nativeProofMaxAgeSeconds > intentMaxAgeSeconds ||
    sessionMaxAgeSeconds * 1_000 > identity.localSessionMaxAgeMs
  )
    throw new Error("central_identity_adoption_policy_invalid");

  const githubClientId = required("GITHUB_APP_CLIENT_ID");
  const githubClientSecret = required("GITHUB_APP_CLIENT_SECRET");
  const githubAppSlug = required("GITHUB_APP_SLUG");
  const githubBrokerHint = process.env.IDENTITY_GITHUB_BROKER_HINT?.trim();
  if (!overrides.brokerHints && !githubBrokerHint)
    throw new Error("central_identity_configuration_missing");
  const googleBrokerHint = process.env.IDENTITY_GOOGLE_BROKER_HINT?.trim();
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
        githubClientId,
        githubClientSecret,
        githubAppSlug,
        githubBrokerHint,
        sessionCookie,
        sessionMaxAgeSeconds,
        intentMaxAgeSeconds,
        nativeProofMaxAgeSeconds,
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
      intentMaxAgeSeconds,
      maximumIntents: 32,
      brokerHints: overrides.brokerHints ?? {
        github: githubBrokerHint!,
        ...(googleBrokerHint ? { google: googleBrokerHint } : {}),
      },
    },
    authorityConfigurationIdentity,
    createAuthority: () => {
      ownedAuthority = createIdentitySessionAuthority(identity);
      return ownedAuthority;
    },
    store,
    adoption: {
      configuration: {
        policy: "dual-session-control",
        intentMaxAgeSeconds,
        nativeProofMaxAgeSeconds,
      },
      store,
      oauth:
        overrides.githubOAuth ??
        new OpenIdGitHubConnectionOAuth(
          {
            appSlug: githubAppSlug,
            clientId: githubClientId,
            callbackUrl: new URL("/api/auth/callback/github", origin).href,
          },
          githubClientSecret,
        ),
    },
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
