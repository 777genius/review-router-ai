/**
 * Silent return after the short Identity session ends. Identity admits a human
 * proof for at most five minutes and a consumer may not renew it, so a browser
 * that signed in recently goes back through Identity with `prompt=none` while
 * its Identity SSO session lives, without a click. Neither cookie is secret or
 * grants access: every return is a complete PKCE/state/nonce sign-in. With
 * persistent sign-in the server renews the session itself and this return only
 * serves sessions that started before it was enabled.
 */

// Identity ends provider-session control eight hours after the interactive
// sign-in; past that a silent attempt can only fail.
const seenMaxAgeSeconds = 8 * 60 * 60;
// One silent attempt per navigation: while this lives, no new attempt starts.
const attemptMaxAgeSeconds = 60;

function names(sessionCookie: string, origin: string) {
  const secure = new URL(origin).protocol === "https:";
  const prefix = secure ? "__Host-" : "";
  const seen = prefix + "rr-return";
  const attempt = prefix + "rr-return-attempt";
  // NextAuth reads every cookie whose name starts with the session cookie's
  // name as a chunk of the session token.
  if (seen.startsWith(sessionCookie) || attempt.startsWith(sessionCookie))
    throw new Error("central_silent_cookie_conflict");
  return { seen, attempt, secure };
}

function cookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  secure: boolean,
): string {
  return (
    `${name}=${value}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax` +
    (secure ? "; Secure" : "")
  );
}

export function centralSilentSignInCookies(
  sessionCookie: string,
  origin: string,
) {
  const { seen, attempt, secure } = names(sessionCookie, origin);
  return {
    /** Set by every accepted sign-in: this browser had a session. */
    seen: cookie(seen, "1", seenMaxAgeSeconds, secure),
    /** Cleared by sign-out and by a failed silent attempt. */
    forget: cookie(seen, "", 0, secure),
    /** Set when a silent attempt starts. */
    attempt: cookie(attempt, "1", attemptMaxAgeSeconds, secure),
  };
}

/** A silent attempt may start: the browser had a session and none is in flight. */
export function centralSilentSignInAllowed(
  cookies: { has(name: string): boolean },
  sessionCookie: string,
  origin: string,
): boolean {
  const { seen, attempt } = names(sessionCookie, origin);
  return cookies.has(seen) && !cookies.has(attempt);
}

export function withSetCookies(
  response: Response,
  cookies: readonly string[],
): Response {
  if (cookies.length === 0) return response;
  const headers = new Headers(response.headers);
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
