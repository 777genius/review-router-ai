import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrMonitorScope } from "../adapters/access";

let host = { createInstallationOctokit: vi.fn(), request: vi.fn() };
import { createInstallationTransport } from "../adapters/installation-transport";

const scope = {
  repository: {
    owner: "example",
    name: "project",
    githubRepositoryId: 19n,
    installation: { githubInstallationId: 7n },
  },
} as PrMonitorScope;

beforeEach(() => {
  host = { createInstallationOctokit: vi.fn(), request: vi.fn() };
  host.createInstallationOctokit.mockResolvedValue({ request: host.request });
});

describe("PR Monitor existing GitHub App transport", () => {
  it("keeps reads on the existing installation Octokit and preserves cancellation and response metadata", async () => {
    host.request.mockResolvedValue({
      status: 200,
      headers: { etag: "version-1", "set-cookie": "PRIVATE" },
      data: [],
    });
    const transport = await createInstallationTransport(host, scope);
    const controller = new AbortController();
    expect(
      await transport({
        path: "/repos/example/project/pulls?page=1&per_page=100",
        headers: { accept: "application/vnd.github+json" },
        signal: controller.signal,
      }),
    ).toEqual({ status: 200, headers: { etag: "version-1" }, body: [] });
    expect(host.createInstallationOctokit).toHaveBeenCalledWith("7", {
      repositoryId: "19",
      signal: expect.any(AbortSignal),
    });
    expect(host.request.mock.calls[0]?.[0]).toBe(
      "GET /repos/example/project/pulls?page=1&per_page=100",
    );
    const options = host.request.mock.calls[0]?.[1] as {
      request: { signal: AbortSignal; redirect: string };
    };
    expect(options.request.redirect).toBe("error");
    expect(options.request.signal.aborted).toBe(false);
    controller.abort();
    expect(options.request.signal.aborted).toBe(true);
  });

  it.each([
    "https://api.github.com/repos/example/project/pulls",
    "/repos/other/private/pulls",
    "/repos/example/project/issues",
    "/repos/example/project/../private/pulls",
  ])(
    "refuses paths outside the selected repository read capability: %s",
    async (path) => {
      const transport = await createInstallationTransport(host, scope);
      await expect(transport({ path, headers: {} })).rejects.toThrow(
        "boundary violated",
      );
      expect(host.request).not.toHaveBeenCalled();
    },
  );

  it.each([304, 401, 403, 404, 429, 503])(
    "preserves provider status %i without reflecting response bodies",
    async (status) => {
      host.request.mockRejectedValue({
        status,
        message: "PRIVATE_TOKEN",
        response: {
          headers: { "retry-after": "60", authorization: "PRIVATE" },
          data: "PRIVATE_BODY",
        },
      });
      const transport = await createInstallationTransport(host, scope);
      expect(
        await transport({ path: "/repos/example/project/pulls", headers: {} }),
      ).toEqual({ status, headers: { "retry-after": "60" }, body: null });
    },
  );

  it.each([
    ["You have exceeded a secondary rate limit.", 429],
    ["Resource not accessible by integration", 403],
  ])("classifies sanitized provider errors: %s", async (message, status) => {
    host.request.mockRejectedValue({
      status: 403,
      response: {
        headers: { "x-ratelimit-remaining": "50" },
        data: { message, secret: "PRIVATE" },
      },
    });
    const transport = await createInstallationTransport(host, scope);
    expect(
      await transport({ path: "/repos/example/project/pulls", headers: {} }),
    ).toEqual({
      status,
      headers: { "x-ratelimit-remaining": "50" },
      body: null,
    });
  });

  it("honors Retry-After across fresh readers without sharing repository data", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const request = { path: "/repos/example/project/pulls", headers: {} };
      host.request.mockRejectedValueOnce({
        status: 429,
        response: { headers: { "retry-after": "60" } },
      });
      const original = await createInstallationTransport(host, scope);
      expect((await original(request)).status).toBe(429);
      const fresh = await createInstallationTransport(host, scope);
      vi.setSystemTime(Date.now() + 20_000);
      expect(await fresh(request)).toEqual({
        status: 429,
        headers: { "retry-after": "40" },
        body: null,
      });
      expect(host.request).toHaveBeenCalledTimes(1);
      expect(host.createInstallationOctokit).toHaveBeenCalledTimes(1);

      host.request.mockResolvedValue({ status: 200, headers: {}, data: [] });
      const other = await createInstallationTransport(host, {
        repository: { ...scope.repository, githubRepositoryId: 20n },
      });
      expect((await other(request)).status).toBe(200);
      vi.setSystemTime(Date.now() + 40_000);
      expect((await fresh(request)).status).toBe(200);
      expect(host.request).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    { status: 403, headers: { "retry-after": "30" }, seconds: 30 },
    { status: 429, headers: {}, seconds: 60 },
  ])("keeps a server cooldown for rate limit $status", async (testCase) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const request = { path: "/repos/example/project/pulls", headers: {} };
      host.request.mockRejectedValueOnce({
        status: testCase.status,
        response: { headers: testCase.headers },
      });
      const original = await createInstallationTransport(host, scope);
      expect((await original(request)).status).toBe(testCase.status);
      const fresh = await createInstallationTransport(host, scope);
      expect(await fresh(request)).toEqual({
        status: 429,
        headers: { "retry-after": String(testCase.seconds) },
        body: null,
      });
      expect(host.request).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries a rejected token exchange and reuses the recovered client", async () => {
    host.createInstallationOctokit.mockRejectedValueOnce({ status: 503 });
    host.request.mockResolvedValue({ status: 200, headers: {}, data: [] });
    const transport = await createInstallationTransport(host, scope);
    const request = { path: "/repos/example/project/pulls", headers: {} };
    await expect(transport(request)).rejects.toMatchObject({ status: 503 });
    expect((await transport(request)).status).toBe(200);
    expect((await transport(request)).status).toBe(200);
    expect(host.createInstallationOctokit).toHaveBeenCalledTimes(2);
    expect(host.request).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403, 404, 422])(
    "does not classify token exchange status %i as repository denial",
    async (status) => {
      host.createInstallationOctokit.mockRejectedValueOnce({ status });
      const transport = await createInstallationTransport(host, scope);
      await expect(
        transport({ path: "/repos/example/project/pulls", headers: {} }),
      ).rejects.toMatchObject({ status });
      expect(host.request).not.toHaveBeenCalled();
    },
  );

  it("does not mistake transport or abort failures for successful HTTP responses", async () => {
    const error = new DOMException("cancelled", "AbortError");
    host.request.mockRejectedValue(error);
    const transport = await createInstallationTransport(host, scope);
    await expect(
      transport({ path: "/repos/example/project/pulls", headers: {} }),
    ).rejects.toBe(error);
  });
});
