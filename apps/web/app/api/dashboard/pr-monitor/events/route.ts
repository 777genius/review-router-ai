import type { NextRequest } from "next/server";
import { authorizePrMonitorRepository, revalidatePrMonitorScope } from "../../../../../src/server/pr-monitor/adapters/access";
import { readPrMonitorRevision } from "../../../../../src/server/pr-monitor/adapters/event-cursor";
import { createPrMonitorEventStream } from "../../../../../src/server/pr-monitor/adapters/event-stream";
import { prMonitorErrorResponse, prMonitorPrivateHeaders } from "../../../../../src/server/pr-monitor/adapters/http";
import { prMonitorErrorStatus } from "../../../../../src/server/pr-monitor/adapters/errors";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const streamHeaders = { ...prMonitorPrivateHeaders, "content-type": "text/event-stream; charset=utf-8", "x-accel-buffering": "no" };
export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const scope = await authorizePrMonitorRepository(params.get("workspaceId") ?? "", params.get("repositoryId") ?? "");
    return new Response(createPrMonitorEventStream({
      authorize: () => revalidatePrMonitorScope(scope),
      readRevision: () => readPrMonitorRevision(scope), signal: request.signal,
    }), { headers: streamHeaders });
  } catch (error) {
    const status = prMonitorErrorStatus(error);
    // EventSource does not expose an HTTP denial status. An empty denial frame
    // lets reconnect revoke cached data even while provider reads are cooling down.
    if (status === 401 || status === 403)
      return new Response("event: denied\ndata: {}\n\n", { headers: streamHeaders });
    return prMonitorErrorResponse(error);
  }
}
