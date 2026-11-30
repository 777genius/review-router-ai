import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PrMonitorAccessError } from "../adapters/errors";
import type { PrMonitorHost } from "../adapters/host";

const boundary = vi.hoisted(() => ({
  authorize: vi.fn(),
  revalidate: vi.fn(),
  revision: vi.fn(),
}));
vi.mock("../adapters/access", () => ({
  authorizePrMonitorRepository: boundary.authorize,
  revalidatePrMonitorScope: boundary.revalidate,
}));
vi.mock("../adapters/event-cursor", () => ({
  readPrMonitorRevision: boundary.revision,
}));
import { createPrMonitorHandlers } from "../composition/http-handlers";
const GET = createPrMonitorHandlers({} as PrMonitorHost).events;

beforeEach(() => {
  vi.clearAllMocks();
});
const request = () =>
  new NextRequest(
    "https://host.example/api/dashboard/pr-monitor/events?actorId=actor_a&workspaceId=team_a&repositoryId=repository_a",
  );

describe("PR Monitor EventSource authentication handshake", () => {
  it.each([401, 403] as const)(
    "communicates initial authorization denial %i before any provider or cursor read",
    async (status) => {
      boundary.authorize.mockRejectedValueOnce(
        new PrMonitorAccessError(status),
      );
      const response = await GET(request());
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe(
        "text/event-stream; charset=utf-8",
      );
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.text()).toBe("event: denied\ndata: {}\n\n");
      expect(boundary.revalidate).not.toHaveBeenCalled();
      expect(boundary.revision).not.toHaveBeenCalled();
    },
  );

  it("denies a stale actor even if the new session can read the repository", async () => {
    boundary.authorize.mockResolvedValueOnce({ actor: { userId: "actor_b" } });
    const response = await GET(request());
    expect(await response.text()).toBe("event: denied\ndata: {}\n\n");
    expect(boundary.revalidate).not.toHaveBeenCalled();
    expect(boundary.revision).not.toHaveBeenCalled();
  });

  it("keeps validation and infrastructure failures distinct without exposing their message", async () => {
    boundary.authorize.mockRejectedValueOnce(new PrMonitorAccessError(400));
    expect((await GET(request())).status).toBe(400);
    boundary.authorize.mockRejectedValueOnce(
      new Error("PRIVATE_DATABASE_CONNECTION"),
    );
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "pr_monitor_unavailable" });
    expect(boundary.revision).not.toHaveBeenCalled();
  });
});
