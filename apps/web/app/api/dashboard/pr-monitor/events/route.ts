import { prMonitorHost } from "../../../../../src/server/pr-monitor-host";
import { createPrMonitorHandlers } from "../../../../../src/server/pr-monitor/composition/http-handlers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const handlers = createPrMonitorHandlers(prMonitorHost);
export const GET = handlers.events;
export const HEAD = handlers.eventAccess;
