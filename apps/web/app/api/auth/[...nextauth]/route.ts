import type { NextRequest } from "next/server";
import { authOptions } from "../../../../src/auth/auth-options";
import {
  handleAuthRoute,
  type AuthRouteContext,
} from "../../../../src/auth/auth-route";

function handler(
  request: NextRequest,
  context: AuthRouteContext,
): Promise<Response> {
  return handleAuthRoute(request, context, authOptions);
}

export { handler as GET, handler as POST };
