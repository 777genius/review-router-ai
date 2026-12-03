import { NextResponse } from "next/server";
import { resolveInstallCodexRedirect } from "@/features/codex-oauth-rotating/adapters/server/install-codex-redirect";

export function GET(request: Request): NextResponse {
  return NextResponse.redirect(resolveInstallCodexRedirect(request), 307);
}
