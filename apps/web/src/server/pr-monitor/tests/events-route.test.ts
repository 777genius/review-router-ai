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
const handlers = createPrMonitorHandlers({} as PrMonitorHost);
const GET = handlers.events;
const HEAD = handlers.eventAccess;
const SNAPSHOT = handlers.snapshot;

beforeEach(() => {
  vi.clearAllMocks();
});
const request = () =>
  new NextRequest(
    "https://host.example/api/dashboard/pr-monitor/events?actorId=actor_a&workspaceId=team_a&repositoryId=repository_a",
  );

describe("PR Monitor EventSource authentication handshake", () => {
  it("rejects PR numbers above the shared nine-digit bound before authorization", async () => {
    const response = await SNAPSHOT(
      new NextRequest(
        "https://host.example/api/dashboard/pr-monitor/snapshot?actorId=actor_a&workspaceId=team_a&repositoryId=repository_a&number=1000000000",
      ),
    );
    expect(response.status).toBe(400);
    expect(boundary.authorize).not.toHaveBeenCalled();
  });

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

  it("does not start cursor reads when authorization consumes the stream budget", async () => {
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      boundary.authorize.mockImplementationOnce(async () => {
        now = 55_001;
        return { actor: { userId: "actor_a" } };
      });
      const response = await GET(request());
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("");
      expect(boundary.revalidate).not.toHaveBeenCalled();
      expect(boundary.revision).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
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

describe("PR Monitor fresh browser session probe", () => {
  it("authorizes only the bound actor and never reads a delivery cursor", async () => {
    boundary.authorize.mockResolvedValueOnce({ actor: { userId: "actor_a" } });
    const response = await HEAD(request());
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe("");
    boundary.authorize.mockResolvedValueOnce({ actor: { userId: "actor_b" } });
    expect((await HEAD(request())).status).toBe(403);
    expect(boundary.revalidate).not.toHaveBeenCalled();
    expect(boundary.revision).not.toHaveBeenCalled();
  });

  it.each([401, 403] as const)(
    "returns bodyless denial %i to the fresh request",
    async (status) => {
      boundary.authorize.mockRejectedValueOnce(
        new PrMonitorAccessError(status),
      );
      const response = await HEAD(request());
      expect(response.status).toBe(status);
      expect(await response.text()).toBe("");
      expect(boundary.revision).not.toHaveBeenCalled();
    },
  );
});
