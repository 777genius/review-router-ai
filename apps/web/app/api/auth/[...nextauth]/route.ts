import type { NextRequest } from "next/server";
import { webAuth } from "../../../../src/features/auth/application/auth-deployment";
import type { AuthRouteContext } from "../../../../src/features/auth/application/auth-route";

export const runtime = "nodejs";

function handler(
  request: NextRequest,
  context: AuthRouteContext,
): Promise<Response> {
  return webAuth.handleRoute(request, context);
}

export { handler as GET, handler as POST };
