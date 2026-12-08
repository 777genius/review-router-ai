import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchPrMonitorList,
  fetchPrMonitorSnapshot,
  prMonitorListKey,
  prMonitorPollDelay,
  PrMonitorRequestError,
  safePrMonitorError,
} from "./pr-monitor-api";

const scope = {
  actorId: "actor-a",
  workspaceId: "workspace-a",
  repositoryId: "repository-a",
};
afterEach(() => vi.unstubAllGlobals());

describe("PR Monitor browser boundary", () => {
  it("uses only server-selected identifiers, cancels reads, and verifies the returned identity", async () => {
    const page = {
      items: [],
      nextPage: null,
      fetchedAt: new Date().toISOString(),
    };
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ scope, result: { ok: true, value: page } }),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    const signal = new AbortController().signal;
    expect(await fetchPrMonitorList(scope, 2, signal)).toEqual(page);
    expect(fetch).toHaveBeenCalledWith(
      "/api/dashboard/pr-monitor?workspaceId=workspace-a&repositoryId=repository-a&page=2",
      { signal, cache: "no-store", credentials: "same-origin" },
    );
    expect(prMonitorListKey(scope, "seed-a")).not.toEqual(
      prMonitorListKey({ ...scope, actorId: "actor-b" }, "seed-a"),
    );
  });
  it.each([
    null,
    {},
    { scope: null },
    { scope: { ...scope, actorId: "other" } },
    { scope: { ...scope, repositoryId: "other" } },
  ])(
    "rejects an unverifiable successful response before releasing private data: %j",
    async (payload) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(new Response(JSON.stringify(payload))),
      );
      await expect(
        fetchPrMonitorSnapshot(scope, 3, new AbortController().signal),
      ).rejects.toMatchObject({ status: 409 });
    },
  );
  it("rejects HTTP denial without reflecting response bodies or raw provider errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("SECRET_SQL", { status: 403 })),
    );
    await expect(
      fetchPrMonitorList(scope, 1, new AbortController().signal),
    ).rejects.toMatchObject({ status: 403 });
    const error = safePrMonitorError(
      new PrMonitorRequestError(502, {
        kind: "forbidden",
        message: "SECRET_TOKEN",
        retryAt: null,
      }),
    );
    expect(error.message).toMatch(/GitHub App/);
    expect(JSON.stringify(error)).not.toContain("SECRET");
  });
  it.each(["unauthorized", "forbidden", "not_found"])(
    "treats provider %s as authority loss even inside HTTP 200",
    async (kind) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({
              scope,
              result: {
                ok: false,
                error: { kind, message: "SECRET_PROVIDER", retryAt: null },
              },
            }),
          ),
        ),
      );
      await expect(
        fetchPrMonitorList(scope, 1, new AbortController().signal),
      ).rejects.toMatchObject({ status: 403 });
    },
  );
  it("keeps a verified missing pull distinct from repository denial", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            scope,
            result: {
              ok: false,
              error: { kind: "not_found", message: "", retryAt: null },
            },
          }),
        ),
      ),
    );
    await expect(
      fetchPrMonitorSnapshot(scope, 999, new AbortController().signal),
    ).rejects.toMatchObject({ status: 404 });
  });
  it.each(["checks", "workflows", "jobs", "reviews"] as const)(
    "retains an authorized PR snapshot when optional %s evidence is forbidden",
    async (section) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({
              scope,
              result: {
                ok: true,
                value: {
                  issues: [
                    {
                      section,
                      code: "forbidden",
                      message: "SECRET_PROVIDER",
                      retryAt: null,
                    },
                  ],
                },
              },
            }),
          ),
        ),
      );
      await expect(
        fetchPrMonitorSnapshot(scope, 3, new AbortController().signal),
      ).resolves.toMatchObject({
        issues: [{ section, code: "forbidden" }],
      });
    },
  );
  it("clears an authorized PR snapshot when final head verification is forbidden", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            scope,
            result: {
              ok: true,
              value: {
                issues: [
                  {
                    section: "head",
                    code: "forbidden",
                    message: "SECRET_PROVIDER",
                    retryAt: null,
                  },
                ],
              },
            },
          }),
        ),
      ),
    );
    await expect(
      fetchPrMonitorSnapshot(scope, 3, new AbortController().signal),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("preserves a valid rate-limit deadline and bounds timers without shortening the deadline", () => {
    const error = new PrMonitorRequestError(502, {
      kind: "rate_limited",
      message: "SECRET",
      retryAt: "2099-01-01T00:00:00.000Z",
    });
    expect(safePrMonitorError(error).retryAt).toBe("2099-01-01T00:00:00.000Z");
    expect(prMonitorPollDelay(error, Date.parse("2026-11-28T00:00:00Z"))).toBe(
      2_147_483_647,
    );
    expect(prMonitorPollDelay(null)).toBe(30_000);
  });
});
