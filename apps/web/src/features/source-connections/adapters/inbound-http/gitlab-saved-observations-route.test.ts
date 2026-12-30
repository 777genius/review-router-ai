import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalJson } from "@reviewrouter/features-review-run-control";

const mocks = vi.hoisted(() => ({
  sql: vi.fn(),
  actorCurrent: vi.fn(),
  grantCurrent: vi.fn(),
  fetch: vi.fn(),
  lease: vi.fn(),
}));
vi.mock("../../../../platform/database/prisma", () => ({
  getPrisma: () => ({ $queryRaw: mocks.sql }),
}));
vi.mock("../../../auth/server", () => ({
  getDashboardSignedInActor: async () => ({ userId: "user" }),
  assertDashboardActorCurrent: mocks.actorCurrent,
}));
vi.mock("../../../workflow-provisioning/server", () => ({
  resolveReviewRouterPublicWebUrl: () => "https://reviewrouter.test",
}));
vi.mock("@reviewrouter/features-auth/gitlab-connection", () => ({
  withGitLabConnection: async (
    _: unknown,
    run: (lease: unknown, check: unknown) => Promise<Response>,
  ) => run(mocks.lease(), mocks.grantCurrent),
}));
vi.mock("../server/gitlab-project-context", () => ({
  dotComProjectContext: async () => ({
    connection: {},
    instance: {
      baseUrl: "https://gitlab.com",
      apiUrl: "https://gitlab.com/api/v4",
      fetch: mocks.fetch,
    },
  }),
  createGitLabInstanceProjectContext: vi.fn(),
}));
import { handleGitLabSavedObservationsPost } from "./gitlab-saved-observations-route";

const payload = {
  payloadVersion: 2,
  normalizedFindings: [
    {
      title: "Title",
      message: "Message",
      suggestion: "Fix",
      severity: "high",
      category: "bug",
      path: null,
      startLine: null,
      endLine: null,
      evidence: [],
      normalizedFailureModeHash: "private-metadata",
    },
  ],
  normalizedLifecycleRevalidations: [],
  safeUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
};
const bytes = canonicalJson(payload);
const initial = {
  source_base_url: "https://gitlab.com",
  project_id: "123",
  merge_request_number: 42,
  execution_id: "exec",
  head_sha: "abcd",
  binding_version: 1,
  authorization_id: "grant",
  authorization_revision: 1,
  observations: null,
};
const current = {
  ...initial,
  observations: [
    {
      payload,
      bytes: Buffer.byteLength(bytes),
      hash: createHash("sha256").update(bytes).digest("hex"),
    },
  ],
};
const request = () =>
  new Request("https://reviewrouter.test/api", {
    method: "POST",
    headers: {
      origin: "https://reviewrouter.test",
      "content-type": "application/json",
    },
    body: JSON.stringify({ workspaceId: "workspace", repositoryId: "repo" }),
  });

describe("saved observations access", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.lease.mockReturnValue({
      userId: "user",
      authorizationId: "grant",
      revision: 1,
      accessToken: "test-token",
    });
    mocks.sql
      .mockResolvedValueOnce([initial])
      .mockResolvedValueOnce([initial])
      .mockResolvedValueOnce([current]);
    mocks.fetch.mockResolvedValue(
      new Response(JSON.stringify({ project_id: 123, iid: 42, sha: "abcd" })),
    );
  });
  it("requires live MR proof and returns only the finding projection", async () => {
    const response = await handleGitLabSavedObservationsPost(
      request() as never,
    );
    expect(await response.json()).toEqual({
      available: true,
      mergeRequestNumber: 42,
      findings: [
        {
          title: "Title",
          message: "Message",
          suggestion: "Fix",
          severity: "high",
          category: "bug",
          path: null,
          startLine: null,
          endLine: null,
          evidence: [],
        },
      ],
    });
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.actorCurrent).toHaveBeenCalledTimes(3);
    expect(mocks.grantCurrent).toHaveBeenCalledTimes(3);
  });
  it("does not read observations when GitLab denies access", async () => {
    mocks.fetch.mockResolvedValue(new Response("forbidden", { status: 403 }));
    expect(
      await (
        await handleGitLabSavedObservationsPost(request() as never)
      ).json(),
    ).toEqual({ available: false });
    expect(mocks.sql).toHaveBeenCalledTimes(2);
  });
  it("fails closed when the MR head changed", async () => {
    mocks.fetch.mockResolvedValue(
      new Response(
        JSON.stringify({ project_id: 123, iid: 42, sha: "changed" }),
      ),
    );
    expect(
      await (
        await handleGitLabSavedObservationsPost(request() as never)
      ).json(),
    ).toEqual({ available: false });
    expect(mocks.sql).toHaveBeenCalledTimes(2);
  });
  it("fails closed when the user grant is revoked", async () => {
    mocks.grantCurrent.mockRejectedValueOnce(new Error("revoked"));
    expect(
      await (
        await handleGitLabSavedObservationsPost(request() as never)
      ).json(),
    ).toEqual({ available: false });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("fails closed when binding is replaced after GitLab proof", async () => {
    mocks.sql
      .mockReset()
      .mockResolvedValueOnce([initial])
      .mockResolvedValueOnce([initial])
      .mockResolvedValueOnce([{ ...current, binding_version: 2 }]);
    expect(
      await (
        await handleGitLabSavedObservationsPost(request() as never)
      ).json(),
    ).toEqual({ available: false });
  });
  it("fails closed if session changes after GitLab proof", async () => {
    mocks.actorCurrent
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("expired"));
    expect(
      await (
        await handleGitLabSavedObservationsPost(request() as never)
      ).json(),
    ).toEqual({ available: false });
    expect(mocks.sql).toHaveBeenCalledTimes(2);
  });
  it("rechecks the scope after a successful GitLab token refresh", async () => {
    mocks.lease.mockReturnValue({
      userId: "user",
      authorizationId: "grant",
      revision: 2,
      accessToken: "test-token",
    });
    mocks.sql
      .mockReset()
      .mockResolvedValueOnce([initial])
      .mockResolvedValueOnce([{ ...initial, authorization_revision: 2 }])
      .mockResolvedValueOnce([{ ...current, authorization_revision: 2 }]);
    const response = await handleGitLabSavedObservationsPost(
      request() as never,
    );
    expect((await response.json()).available).toBe(true);
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });
  it("does not call GitLab if refreshed repository scope is unavailable", async () => {
    mocks.lease.mockReturnValue({
      userId: "user",
      authorizationId: "grant",
      revision: 2,
      accessToken: "test-token",
    });
    mocks.sql
      .mockReset()
      .mockResolvedValueOnce([initial])
      .mockResolvedValueOnce([]);
    expect(
      await (
        await handleGitLabSavedObservationsPost(request() as never)
      ).json(),
    ).toEqual({ available: false });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
