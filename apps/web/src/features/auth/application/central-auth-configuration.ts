import type { NextRequest } from "next/server";

export interface CentralWebAuthConfiguration {
  readonly origin: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly secret: string;
  readonly sessionCookie: string;
  readonly sessionMaxAgeSeconds: number;
  /**
   * Keep people signed in: the sign-in asks Identity for offline access and the
   * server renews the short session itself.
   */
  readonly persistentSignIn?: boolean;
  readonly intentMaxAgeSeconds: number;
  readonly maximumIntents: number;
  /** Identity broker aliases behind the "Continue with GitHub/GitLab" buttons. */
  readonly brokerHints: Readonly<{
    github?: string;
    gitlab?: string;
  }>;
  /**
   * Sign-in mode for an Identity account without a ReviewRouter binding:
   * `closed` refuses it without writing anything, `automatic` creates a new
   * owner. Keep `closed` until the operator has bound the existing owners.
   */
  readonly accountCreation: CentralAccountCreation;
}

export type CentralAccountCreation = "closed" | "automatic";

/** Safe `error` values the central sign-in page explains; never raw failure text. */
export const centralSignInErrors = [
  "SignInFailed",
  "SignInExpired",
  "AccountNotLinked",
  "AccountUnavailable",
] as const;

export type CentralSignInError = (typeof centralSignInErrors)[number];

function absoluteOrigin(value: string): URL {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  )
    throw new Error("central_auth_configuration_invalid");
  return url;
}

export function validateCentralWebAuthConfiguration(
  input: CentralWebAuthConfiguration,
): CentralWebAuthConfiguration {
  const origin = absoluteOrigin(input.origin);
  const issuer = absoluteOrigin(input.issuer);
  const loopback = (url: URL) =>
    ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if (
    origin.pathname !== "/" ||
    (origin.protocol !== "https:" && !loopback(origin)) ||
    (issuer.protocol !== "https:" && !loopback(issuer)) ||
    !input.clientId.trim() ||
    !input.clientSecret.trim() ||
    input.secret.length < 32 ||
    !/^[A-Za-z0-9_-]{1,128}$/u.test(input.sessionCookie) ||
    !Number.isSafeInteger(input.sessionMaxAgeSeconds) ||
    input.sessionMaxAgeSeconds <= 0 ||
    !Number.isSafeInteger(input.intentMaxAgeSeconds) ||
    input.intentMaxAgeSeconds <= 0 ||
    !Number.isSafeInteger(input.maximumIntents) ||
    input.maximumIntents < 1 ||
    input.maximumIntents > 128 ||
    (input.accountCreation !== "closed" &&
      input.accountCreation !== "automatic")
  )
    throw new Error("central_auth_configuration_invalid");
  for (const hint of Object.values(input.brokerHints)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u.test(hint))
      throw new Error("central_auth_configuration_invalid");
  }
  return Object.freeze({
    ...input,
    origin: origin.origin,
    issuer: issuer.href.replace(/\/$/u, ""),
    brokerHints: Object.freeze({ ...input.brokerHints }),
  });
}

/** NextURL canonicalizes loopback hosts; retain the exact wire Host boundary. */
export function centralRequestOriginMatches(
  request: NextRequest,
  origin: string,
): boolean {
  const expected = new URL(origin);
  if (!["127.0.0.1", "[::1]", "localhost"].includes(expected.hostname)) {
    // The standalone server sees plain HTTP behind the TLS proxy, which sets
    // the forwarded scheme itself; the public host must match exactly.
    const forwarded = request.headers
      .get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim();
    const protocol = forwarded ?? request.nextUrl.protocol.replace(/:$/u, "");
    return (
      (request.headers.get("host") ?? request.nextUrl.host) === expected.host &&
      protocol === expected.protocol.replace(/:$/u, "")
    );
  }

  const host = expected.host;
  expected.hostname = "localhost";
  return (
    request.nextUrl.origin === expected.origin &&
    request.headers.get("host") === host
  );
}

export function centralCallbackUrl(value: string, origin: string): string {
  try {
    const url = new URL(value, origin);
    if (url.origin === origin && url.username === "" && url.password === "")
      return url.href;
  } catch {
    // Invalid or foreign destinations never escape this application.
  }
  return origin + "/dashboard";
}

/**
 * The sign-in page with a safe error, or none after a quiet silent attempt; the
 * destination is revalidated here.
 */
export function centralSignInPage(
  origin: string,
  error: CentralSignInError | undefined,
  callbackUrl?: string,
): string {
  const url = new URL("/auth/signin", origin);
  if (error !== undefined) url.searchParams.set("error", error);
  if (callbackUrl !== undefined && callbackUrl !== origin) {
    const destination = centralCallbackUrl(callbackUrl, origin);
    if (destination.length <= 1_024)
      url.searchParams.set("callbackUrl", destination);
  }
  return url.href;
}
