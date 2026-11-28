import type { NextRequest } from "next/server";
import { loadPrMonitorList } from "../../../../src/server/pr-monitor/composition/root";
import { monitorInteger } from "../../../../src/server/pr-monitor/adapters/errors";
import { prMonitorJsonResponse } from "../../../../src/server/pr-monitor/adapters/http";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  return prMonitorJsonResponse(() => loadPrMonitorList(
    params.get("workspaceId") ?? "", params.get("repositoryId") ?? "",
    monitorInteger(params.get("page"), 1), request.signal,
  ));
}
