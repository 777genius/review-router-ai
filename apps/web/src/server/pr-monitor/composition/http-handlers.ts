import type { NextRequest } from "next/server";
import type { PrMonitorHost } from "../adapters/host";
import {
  authorizePrMonitorRepository,
  revalidatePrMonitorScope,
} from "../adapters/access";
import { readPrMonitorRevision } from "../adapters/event-cursor";
import {
  createPrMonitorEventStream,
  prMonitorStreamDurationMs,
} from "../adapters/event-stream";
import {
  monitorInteger,
  PrMonitorAccessError,
  prMonitorErrorStatus,
} from "../adapters/errors";
import {
  prMonitorErrorResponse,
  prMonitorJsonResponse,
  prMonitorPrivateHeaders,
} from "../adapters/http";
import { loadPrMonitorList, loadPrMonitorSnapshot } from "./root";

const streamHeaders = {
  ...prMonitorPrivateHeaders,
  "content-type": "text/event-stream; charset=utf-8",
  "x-accel-buffering": "no",
};

// The actor in the URL is a binding assertion, never an authority source.
async function authorizeEventScope(host: PrMonitorHost, request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const scope = await authorizePrMonitorRepository(
    host,
    params.get("workspaceId") ?? "",
    params.get("repositoryId") ?? "",
    request.signal,
  );
  if (params.get("actorId") !== scope.actor.userId)
    throw new PrMonitorAccessError(403);
  return scope;
}

/** Framework entrypoints supply existing host callbacks; all request policy stays here. */
export function createPrMonitorHandlers(host: PrMonitorHost) {
  return {
    list: async (request: NextRequest) => {
      const params = request.nextUrl.searchParams;
      return prMonitorJsonResponse(() =>
        loadPrMonitorList(
          host,
          params.get("workspaceId") ?? "",
          params.get("repositoryId") ?? "",
          monitorInteger(params.get("page"), 1),
          request.signal,
        ),
      );
    },
    snapshot: async (request: NextRequest) => {
      const params = request.nextUrl.searchParams;
      return prMonitorJsonResponse(() =>
        loadPrMonitorSnapshot(
          host,
          params.get("workspaceId") ?? "",
          params.get("repositoryId") ?? "",
          monitorInteger(params.get("number")),
          request.signal,
        ),
      );
    },
    // A new HTTP request sees the browser's current session cookie, unlike
    // authorization ticks inside an already-open request.
    eventAccess: async (request: NextRequest) => {
      try {
        await authorizeEventScope(host, request);
        return new Response(null, {
          status: 204,
          headers: prMonitorPrivateHeaders,
        });
      } catch (error) {
        const response = prMonitorErrorResponse(error);
        return new Response(null, {
          status: response.status,
          headers: prMonitorPrivateHeaders,
        });
      }
    },
    events: async (request: NextRequest) => {
      const startedAt = performance.now();
      try {
        const scope = await authorizeEventScope(host, request);
        return new Response(
          createPrMonitorEventStream({
            authorize: (signal) =>
              revalidatePrMonitorScope(host, scope, signal),
            readRevision: (signal) => readPrMonitorRevision(scope, signal),
            signal: request.signal,
            maxDurationMs: Math.max(
              0,
              prMonitorStreamDurationMs - (performance.now() - startedAt),
            ),
          }),
          { headers: streamHeaders },
        );
      } catch (error) {
        const status = prMonitorErrorStatus(error);
        // EventSource hides HTTP status; this empty frame revokes cached data
        // immediately even when provider reads are waiting for Retry-After.
        if (status === 401 || status === 403)
          return new Response("event: denied\ndata: {}\n\n", {
            headers: streamHeaders,
          });
        return prMonitorErrorResponse(error);
      }
    },
  };
}
