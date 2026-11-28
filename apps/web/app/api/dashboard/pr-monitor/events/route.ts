import { prMonitorHost } from "../../../../../src/server/pr-monitor-host";
import { createPrMonitorHandlers } from "../../../../../src/server/pr-monitor/composition/http-handlers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
export const GET = createPrMonitorHandlers(prMonitorHost).events;
