import {
  createPrMonitorHandlers,
  prMonitorHost,
} from "../../../../../src/features/pr-monitor/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const handlers = createPrMonitorHandlers(prMonitorHost);
export const GET = handlers.events;
export const HEAD = handlers.eventAccess;
