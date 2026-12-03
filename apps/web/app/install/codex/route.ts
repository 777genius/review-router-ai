import { NextResponse } from "next/server";
import { resolveInstallCodexRedirect } from "../../../src/features/codex-oauth-rotating/server";

export function GET(request: Request): NextResponse {
  return NextResponse.redirect(resolveInstallCodexRedirect(request), 307);
}
