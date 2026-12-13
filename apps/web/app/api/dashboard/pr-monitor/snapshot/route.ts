import {
  createPrMonitorHandlers,
  prMonitorHost,
} from "../../../../../src/features/pr-monitor/server";

export const dynamic = "force-dynamic";
export const GET = createPrMonitorHandlers(prMonitorHost).snapshot;
