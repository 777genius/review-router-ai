import { createHash } from "node:crypto";
import { getServerSession } from "next-auth";
import { NextRequest } from "next/server";
import type {
  CentralLoginChoice,
  CentralSessionAuthorityPort,
  CentralSessionStorePort,
} from "@reviewrouter/features-auth/central-session";
import { prepareCentralSessionRuntime } from "@reviewrouter/features-auth/native/central-session-runtime";
import { readBoundedRequestText } from "../../../platform/http-guards/bounded-request-body";
import { handleAuthRoute, type AuthRouteContext } from "./auth-route";
import {
  centralCallbackUrl,
  centralRequestOriginMatches,
  validateCentralWebAuthConfiguration,
  type CentralWebAuthConfiguration,
} from "./central-auth-configuration";
import { createCentralAuthOptions } from "./central-auth-options";
import { CentralSessionRequest } from "./central-session-request";
import type { CentralSessionAdoption } from "./central-session-request";
import {
  CentralAdoptionBrowser,
  type CentralAdoptionDependencies,
} from "./central-adoption-browser";
import { CentralSignInIntents } from "./central-signin-intents";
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
  readonly adoption?: CentralAdoptionDependencies;
}

function unavailable(status = 503): Response {
  return Response.json(
    { error: "central_auth_unavailable" },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

async function restartAdoption(
  request: NextRequest,
  origin: string,
): Promise<Response> {
  let callbackUrl = origin + "/dashboard";
  try {
    const form = new URLSearchParams(
      await readBoundedRequestText(request, 4_096),
    );
    if (form.getAll("callbackUrl").length === 1) {
      const destination = centralCallbackUrl(
        form.get("callbackUrl") || "/dashboard",
        origin,
      );
      if (destination.length <= 1_024) callbackUrl = destination;
    }
  } catch {
    // An unreadable destination keeps the ordinary sign-in fallback.
  }
  const url = new URL("/auth/signin", origin);
  url.searchParams.set("adoption", "restart");
  url.searchParams.set("callbackUrl", callbackUrl);
  return Response.json(
    { url: url.href },
    { status: 401, headers: { "Cache-Control": "no-store" } },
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

/** Explicit construction; no environment switch and no central-to-native fallback. */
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
        adoption: dependencies.adoption?.configuration,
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
  const adoption =
    dependencies.adoption === undefined
      ? undefined
      : new CentralAdoptionBrowser(
          configuration.origin,
          configuration.secret,
          configuration.sessionCookie,
          dependencies.adoption,
          configuration.maximumIntents,
        );
  const ownerFor = (
    choice: CentralLoginChoice,
    target: string,
    adoptionIntent?: CentralSessionAdoption,
  ) =>
    new CentralSessionRequest(
      dependencies.store,
      authority,
      choice,
      target,
      configuration.sessionCookie,
      dependencies.cancelConsent,
      adoptionIntent,
    );

  async function handleRoute(
    request: NextRequest,
    context: AuthRouteContext,
  ): Promise<Response> {
    const { nextauth } = await context.params;
    const callback = nextauth[0] === "callback";
    const signin = nextauth[0] === "signin" && nextauth[1] === "identity";
    if (!centralRequestOriginMatches(request, configuration.origin))
      return unavailable(400);
    if (nextauth.length === 1 && nextauth[0] === "adoption")
      return adoption === undefined
        ? unavailable(404)
        : adoption.begin(request);
    if (
      nextauth.length === 2 &&
      nextauth[0] === "callback" &&
      nextauth[1] === "github" &&
      adoption !== undefined
    )
      return adoption.callback(request);
    if (
      (callback || (nextauth[0] === "signin" && nextauth[1] !== undefined)) &&
      nextauth[1] !== "identity"
    )
      return unavailable(400);
    if (callback && request.method !== "GET") return unavailable(400);
    if (signin && request.method !== "POST") return unavailable(400);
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
      : ["admission", "adoptionIntent", "kc_idp_hint", "callbackUrl"];
    if (signin || callback) {
      if (request.nextUrl.search.length > 8_192) return unavailable(400);
      for (const key of request.nextUrl.searchParams.keys()) {
        if (
          !allowed.includes(key) ||
          request.nextUrl.searchParams.getAll(key).length !== 1
        )
          return unavailable(400);
      }
    }
    const choice =
      request.nextUrl.searchParams.get("admission") ?? "existing-bound";
    const expectedAdoption = request.nextUrl.searchParams.get("adoptionIntent");
    if (
      signin &&
      choice !== "existing-bound" &&
      choice !== "explicit-new" &&
      choice !== "adopt-existing"
    )
      return unavailable(400);
    if (signin && choice !== "adopt-existing" && expectedAdoption !== null)
      return unavailable(400);
    const hint = request.nextUrl.searchParams.get("kc_idp_hint");
    if (
      signin &&
      hint !== null &&
      !Object.values(configuration.brokerHints).includes(hint)
    )
      return unavailable(400);

    let intent;
    let adoptionIntent: CentralSessionAdoption | undefined;
    try {
      intent = callback
        ? intents.take(request.nextUrl.searchParams.get("state") ?? "")
        : undefined;
      if (
        (signin && choice === "adopt-existing") ||
        intent?.adoption !== undefined
      ) {
        if (adoption === undefined) return unavailable(400);
        adoptionIntent = await adoption.admission(
          request,
          (signin ? expectedAdoption : intent?.adoption?.intentDigest) ?? "",
        );
        if (
          callback &&
          (intent?.adoption?.intentDigest !==
            adoptionIntent.reference.intentDigest ||
            intent.adoption.browserDigest !==
              adoptionIntent.reference.browserDigest)
        )
          return unavailable(401);
      }
    } catch {
      return signin && choice === "adopt-existing"
        ? restartAdoption(request, configuration.origin)
        : unavailable(401);
    }
    const owner = ownerFor(
      intent?.choice ?? "existing-bound",
      intent?.callbackUrl ?? configuration.origin,
      adoptionIntent,
    );
    const target = { value: configuration.origin };
    const options = createCentralAuthOptions(
      configuration,
      authority,
      owner,
      target,
      signin ? (hint ?? undefined) : undefined,
    );
    try {
      // The selector belongs to this composition. Forward the same real method,
      // body, cookies and CSRF token to the public handler without that selector.
      const url = new URL(request.url);
      url.searchParams.delete("admission");
      url.searchParams.delete("adoptionIntent");
      const forwarded = new NextRequest(new Request(url, request));
      const response = await handleAuthRoute(forwarded, context, options);
      const accepted = !callback || (await owner.accepts(response));
      if (!(await owner.finish(accepted)) || !owner.canDeliver())
        return unavailable(callback ? 401 : 503);
      if (signin && request.method === "POST") {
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
            : authorization.searchParams.get("kc_idp_hint") !== hint)
        )
          return unavailable(401);
        const state = authorization.searchParams.get("state") ?? "";
        if (
          choice !== "existing-bound" &&
          choice !== "explicit-new" &&
          choice !== "adopt-existing"
        )
          return unavailable(400);
        intents.register(
          state,
          choice,
          target.value,
          adoptionIntent?.reference,
        );
      }
      if (!owner.canDeliver()) return unavailable();
      if (callback && adoptionIntent !== undefined)
        adoption?.discard(adoptionIntent.reference.intentDigest);
      return response;
    } catch {
      await abandonRequest(owner);
      return unavailable();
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
      ...(adoption === undefined ? {} : { adoption: true }),
    }),
    handleRoute,
    readSession,
  };
}
