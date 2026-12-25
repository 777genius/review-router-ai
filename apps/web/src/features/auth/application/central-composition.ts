import { createHash } from "node:crypto";
import { getServerSession } from "next-auth";
import { cookies } from "next/headers";
import { NextRequest } from "next/server";
import type {
  CentralLoginChoice,
  CentralSessionAuthorityPort,
  CentralSessionFailureReason,
  CentralSessionStorePort,
} from "@reviewrouter/features-auth/central-session";
import { identityAccountManagementUrl } from "@reviewrouter/features-auth/identity/configuration";
import { prepareCentralSessionRuntime } from "@reviewrouter/features-auth/native/central-session-runtime";
import { handleAuthRoute, type AuthRouteContext } from "./auth-route";
import {
  centralRequestOriginMatches,
  centralSignInPage,
  validateCentralWebAuthConfiguration,
  type CentralSignInError,
  type CentralWebAuthConfiguration,
} from "./central-auth-configuration";
import { createCentralAuthOptions } from "./central-auth-options";
import {
  CentralSessionRequest,
  centralSessionDigest,
} from "./central-session-request";
import {
  centralSilentSignInAllowed,
  centralSilentSignInCookies,
  withSetCookies,
} from "./central-silent-sign-in";
import {
  CentralSignInIntentExpired,
  CentralSignInIntents,
} from "./central-signin-intents";
import type { WebAuthComposition, WebAuthSession } from "./composition";

export interface CentralWebAuthDependencies {
  readonly configuration: CentralWebAuthConfiguration;
  /**
   * Construction-owned digest of every immutable resolver, transport, proof
   * policy and storage input. Secrets participate in the digest, never in logs.
   */
  readonly authorityConfigurationIdentity: string;
  readonly createAuthority: () => CentralSessionAuthorityPort;
  readonly store: CentralSessionStorePort;
  readonly cancelConsent: (sessionId: string) => Promise<void>;
}

function unavailable(status = 503): Response {
  return Response.json(
    { error: "central_auth_unavailable" },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function signInError(
  reason: CentralSessionFailureReason | undefined,
): CentralSignInError {
  if (reason === "repair-required") return "AccountUnavailable";
  // Closed account creation: a valid Identity account without a binding.
  if (reason === "migration-required") return "AccountNotLinked";
  if (reason === "expired-admission") return "SignInExpired";
  return "SignInFailed";
}

/** The browser arrives at the callback by navigation: answer with a page, never JSON. */
function callbackFailure(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/** NextAuth's client posts sign-in with fetch and then navigates to `url`. */
function signInFailure(location: string, status: number): Response {
  return Response.json(
    { error: "central_auth_unavailable", url: location },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

async function abandonRequest(owner: CentralSessionRequest): Promise<void> {
  try {
    await owner.finish(false);
  } catch {
    // Cleanup failure remains an unavailable response, never an accepted cookie
    // or principal. Retain only this closed diagnostic, not database error data.
    process.stderr.write('{"webCentralAuth":"rollback-failure"}\n');
  } finally {
    owner.discardUndeliveredReservation();
  }
}

async function authorizationUrl(response: Response): Promise<URL | null> {
  let value: unknown = response.headers.get("location");
  if (
    value === null &&
    response.status === 200 &&
    response.headers.get("content-type")?.startsWith("application/json")
  ) {
    const body: unknown = await response.clone().json();
    if (typeof body === "object" && body !== null && "url" in body)
      value = body.url;
  }
  if (typeof value !== "string" || value.length > 4_096) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/**
 * Explicit construction for an `identity` deployment; the deployment-wide mode
 * is selected once in `auth-deployment.ts`. Once selected, a missing or invalid
 * input fails startup: there is no central-to-native fallback.
 */
export function createCentralWebAuth(
  dependencies: CentralWebAuthDependencies,
): WebAuthComposition {
  const configuration = validateCentralWebAuthConfiguration(
    dependencies.configuration,
  );
  if (!/^[a-f0-9]{64}$/.test(dependencies.authorityConfigurationIdentity))
    throw new Error("central_auth_authority_identity_invalid");
  if (process.env.NEXTAUTH_URL !== configuration.origin)
    throw new Error("central_auth_origin_configuration_mismatch");
  const identity = createHash("sha256")
    .update(
      JSON.stringify({
        configuration,
        authority: dependencies.authorityConfigurationIdentity,
      }),
    )
    .digest("hex");
  const authority = prepareCentralSessionRuntime(
    identity,
    dependencies.createAuthority,
  );
  const intents = new CentralSignInIntents(
    configuration.maximumIntents,
    configuration.intentMaxAgeSeconds,
  );
  const silentCookies = centralSilentSignInCookies(
    configuration.sessionCookie,
    configuration.origin,
  );
  const ownerFor = (
    choice: CentralLoginChoice,
    target: string,
    replacedToken?: string,
  ) =>
    new CentralSessionRequest(
      dependencies.store,
      authority,
      choice,
      target,
      configuration.sessionCookie,
      dependencies.cancelConsent,
      undefined,
      replacedToken ? centralSessionDigest(replacedToken) : undefined,
    );

  async function handleRoute(
    request: NextRequest,
    context: AuthRouteContext,
  ): Promise<Response> {
    const { nextauth } = await context.params;
    const callback = nextauth[0] === "callback";
    const signin = nextauth[0] === "signin" && nextauth[1] === "identity";
    const fail = (
      status: number,
      error: CentralSignInError = "SignInFailed",
      callbackUrl?: string,
    ): Response => {
      if (!callback && !signin) return unavailable(status);
      const page = centralSignInPage(configuration.origin, error, callbackUrl);
      return callback ? callbackFailure(page) : signInFailure(page, status);
    };
    // Identity's login_required, interaction_required or any other failure of
    // a silent return: the plain page, and no further silent attempt.
    const quiet = (status: number, callbackUrl: string): Response => {
      const page = centralSignInPage(
        configuration.origin,
        undefined,
        callbackUrl,
      );
      return withSetCookies(
        callback ? callbackFailure(page) : signInFailure(page, status),
        [silentCookies.forget],
      );
    };
    if (!centralRequestOriginMatches(request, configuration.origin))
      return fail(400);
    if (
      (callback || (nextauth[0] === "signin" && nextauth[1] !== undefined)) &&
      (nextauth.length !== 2 || nextauth[1] !== "identity")
    )
      return fail(400);
    if (callback && request.method !== "GET") return fail(400);
    if (signin && request.method !== "POST") return fail(400);
    const allowed = callback
      ? [
          "code",
          "state",
          "iss",
          "session_state",
          "error",
          "error_description",
          "error_uri",
        ]
      : ["kc_idp_hint", "callbackUrl", "prompt"];
    if (signin || callback) {
      if (request.nextUrl.search.length > 8_192) return fail(400);
      for (const key of request.nextUrl.searchParams.keys()) {
        if (
          !allowed.includes(key) ||
          request.nextUrl.searchParams.getAll(key).length !== 1
        )
          return fail(400);
      }
    }
    // The page buttons name a configured broker so Identity goes straight to
    // GitHub or GitLab; any other hint is refused.
    const hint = signin
      ? request.nextUrl.searchParams.get("kc_idp_hint")
      : null;
    if (
      hint !== null &&
      !Object.values(configuration.brokerHints).includes(hint)
    )
      return fail(400);
    // A silent return only asks Identity to reuse its SSO session; it never
    // names a broker and never shows Identity's own page.
    const prompt = signin ? request.nextUrl.searchParams.get("prompt") : null;
    if (prompt !== null && (prompt !== "none" || hint !== null))
      return fail(400);

    let intent;
    try {
      intent = callback
        ? intents.take(request.nextUrl.searchParams.get("state") ?? "")
        : undefined;
    } catch (error) {
      // The expired state stays refused; a silent attempt still fails quietly.
      if (error instanceof CentralSignInIntentExpired && error.silent)
        return quiet(401, error.callbackUrl);
      return fail(401, "SignInExpired");
    }
    // Only the verified callback may create an owner, and only when account
    // creation is open; otherwise an unbound account is refused unchanged.
    const owner = ownerFor(
      callback && configuration.accountCreation === "automatic"
        ? "automatic"
        : "existing-bound",
      intent?.callbackUrl ?? configuration.origin,
      callback
        ? request.cookies.get(configuration.sessionCookie)?.value
        : undefined,
    );
    const target = { value: configuration.origin };
    const options = createCentralAuthOptions(
      configuration,
      authority,
      owner,
      target,
      hint ?? undefined,
    );
    const silent = prompt === "none" || intent?.silent === true;
    const failed = async (status: number): Promise<Response> => {
      await owner.abandonSignIn();
      const callbackUrl = intent?.callbackUrl ?? target.value;
      if (silent) return quiet(status, callbackUrl);
      return fail(
        status,
        callback ? signInError(owner.failureReason()) : "SignInFailed",
        callbackUrl,
      );
    };
    try {
      // Forward the same real method, body, cookies and CSRF token.
      const forwarded = new NextRequest(new Request(request.url, request));
      const response = await handleAuthRoute(forwarded, context, options);
      const accepted = !callback || (await owner.accepts(response));
      if (!(await owner.finish(accepted)) || !owner.canDeliver())
        return failed(callback ? 401 : 503);
      if (signin) {
        const authorization = await authorizationUrl(response);
        const expected = configuration.issuer + "/protocol/openid-connect/auth";
        if (
          authorization === null ||
          authorization.origin + authorization.pathname !== expected ||
          authorization.searchParams.get("client_id") !==
            configuration.clientId ||
          authorization.searchParams.get("redirect_uri") !==
            configuration.origin + "/api/auth/callback/identity" ||
          (hint === null
            ? authorization.searchParams.has("kc_idp_hint")
            : authorization.searchParams.get("kc_idp_hint") !== hint) ||
          (prompt === null
            ? authorization.searchParams.has("prompt")
            : authorization.searchParams.get("prompt") !== prompt)
        )
          return failed(401);
        intents.register(
          authorization.searchParams.get("state") ?? "",
          target.value,
          silent,
        );
      }
      if (!owner.canDeliver()) return failed(503);
      if (callback) return withSetCookies(response, [silentCookies.seen]);
      if (signin)
        return withSetCookies(response, silent ? [silentCookies.attempt] : []);
      if (nextauth[0] === "signout" && request.method === "POST")
        return withSetCookies(response, [silentCookies.forget]);
      return response;
    } catch {
      await abandonRequest(owner);
      return failed(callback ? 401 : 503);
    }
  }

  async function readSession(): Promise<WebAuthSession> {
    const owner = ownerFor("existing-bound", configuration.origin);
    const target = { value: configuration.origin };
    try {
      const session = await getServerSession(
        createCentralAuthOptions(configuration, authority, owner, target),
      );
      if (!(await owner.finish(true)) || !owner.canDeliver())
        throw new Error("central_session_unavailable");
      const facts = owner.authenticatedRead();
      if (
        (session !== null && (!session.user || facts === null)) ||
        (session === null && facts !== null)
      )
        throw new Error("central_session_principal_unavailable");
      return {
        session,
        sessionId: facts?.session.sessionId ?? null,
        central: facts,
        authority: facts === null ? null : { valid: () => owner.canDeliver() },
      };
    } catch (error) {
      await abandonRequest(owner);
      throw error;
    }
  }

  return {
    environment: () => ({ configured: true, missing: [] }),
    publicConfiguration: () => ({
      kind: "central",
      provider: "identity",
      brokerHints: configuration.brokerHints,
      accountCreation: configuration.accountCreation,
      accountManagement: {
        linkedAccounts: identityAccountManagementUrl(
          configuration.issuer,
          "linked-accounts",
        ),
        signingIn: identityAccountManagementUrl(
          configuration.issuer,
          "signing-in",
        ),
        deviceActivity: identityAccountManagementUrl(
          configuration.issuer,
          "device-activity",
        ),
      },
    }),
    handleRoute,
    readSession,
    canSignInSilently: async () =>
      centralSilentSignInAllowed(
        await cookies(),
        configuration.sessionCookie,
        configuration.origin,
      ),
  };
}
