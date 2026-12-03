import { NextResponse, type NextRequest } from "next/server";
import { isDatabaseAcquisitionTimeout } from "@reviewrouter/platform-db";
import { loadProviderUsage } from "../../../../src/features/provider-usage/adapters/server/provider-usage-report";
import type { UsageFilters } from "../../../../src/features/provider-usage/adapters/server/provider-usage-view-model";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const workspace = params.get("workspace");
  if (!workspace)
    return NextResponse.json(
      { error: "workspace_required" },
      { status: 400, headers: { "cache-control": "private, no-store" } },
    );
  const filters: UsageFilters = {};
  for (const key of [
    "from",
    "to",
    "route",
    "purpose",
    "bindingId",
    "runId",
    "provider",
    "model",
    "runAfter",
    "coverageAfter",
    "after",
  ] as const) {
    const value = params.get(key);
    if (value !== null) Object.assign(filters, { [key]: value });
  }
  try {
    return NextResponse.json(await loadProviderUsage(workspace, filters), {
      headers: { "cache-control": "private, no-store" },
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const status = isDatabaseAcquisitionTimeout(error)
      ? 503
      : code === "usage_sign_in_required"
        ? 401
        : code === "usage_access_denied"
          ? 403
          : code === "usage_invalid_report_query"
            ? 400
            : 500;
    return NextResponse.json(
      { error: status >= 500 ? "usage_report_unavailable" : code },
      {
        status,
        headers: {
          "cache-control": "private, no-store",
          ...(status === 503 ? { "retry-after": "1" } : {}),
        },
      },
    );
  }
}
