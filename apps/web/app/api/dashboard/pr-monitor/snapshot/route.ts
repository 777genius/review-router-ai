import type { NextRequest } from "next/server";
import { loadPrMonitorSnapshot } from "../../../../../src/server/pr-monitor/composition/root";
import { monitorInteger } from "../../../../../src/server/pr-monitor/adapters/errors";
import { prMonitorJsonResponse } from "../../../../../src/server/pr-monitor/adapters/http";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  return prMonitorJsonResponse(() => loadPrMonitorSnapshot(
    params.get("workspaceId") ?? "", params.get("repositoryId") ?? "",
    monitorInteger(params.get("number")), request.signal,
  ));
}
