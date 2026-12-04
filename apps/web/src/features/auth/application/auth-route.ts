import NextAuth, { type NextAuthOptions } from "next-auth";
import type { NextRequest } from "next/server";

export interface AuthRouteContext {
  readonly params: Promise<{ nextauth: string[] }>;
}

/** NextAuth owns CSRF and cookies; failed consent cleanup cannot become success. */
export async function handleAuthRoute(
  request: NextRequest,
  context: AuthRouteContext,
  options: NextAuthOptions,
): Promise<Response> {
  let signOutFailed = false;
  const response: unknown = await NextAuth(request, context, {
    ...options,
    events: {
      ...options.events,
      async signOut(message) {
        try {
          await options.events?.signOut?.(message);
        } catch {
          // NextAuth intentionally catches event failures. Retain the original
          // session cookie when its pending consent could not be cancelled.
          signOutFailed = true;
        }
      },
    },
  });
  if (signOutFailed)
    return Response.json(
      { error: "sign_out_unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  if (!(response instanceof Response)) throw new Error("auth_response_invalid");
  return response;
}
