import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  dependencies: { fixture: "account-dependencies" },
  createDependencies: vi.fn(),
  begin: vi.fn(),
  complete: vi.fn(),
  disconnect: vi.fn(),
  withConnection: vi.fn(),
  discover: vi.fn(),
  gateway: vi.fn(class Gateway {}),
}));
vi.mock("../server/gitlab-account-connection", () => ({
  createGitLabAccountConnectionDependencies: mocks.createDependencies,
}));
vi.mock("@reviewrouter/features-auth/gitlab-connection", () => ({
  beginGitLabConnection: mocks.begin,
  completeGitLabConnection: mocks.complete,
  disconnectGitLabConnection: mocks.disconnect,
  withGitLabConnection: mocks.withConnection,
}));
vi.mock("@reviewrouter/features-gitlab-integration", () => ({
  discoverGitLabAccountProjects: mocks.discover,
  GitLabInstallationGateway: mocks.gateway,
}));

import {
  handleGitLabAccountProjectsGet,
  handleGitLabConnectionBeginPost,
  handleGitLabConnectionCallbackGet,
  handleGitLabConnectionDisconnectPost,
} from "./gitlab-account-connection-routes";

const origin = "https://reviewrouter.example.test";
const state = "a".repeat(43);
const request = (
  path: string,
  init?: ConstructorParameters<typeof NextRequest>[1],
) => new NextRequest(origin + "/api/connections/gitlab/" + path, init);

function mutation(path: string, body: string, requestOrigin = origin) {
  return request(path, {
    method: "POST",
    body,
    headers: {
      origin: requestOrigin,
      "content-type": "application/x-www-form-urlencoded",
      "sec-fetch-site": "same-origin",
    },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REVIEW_ROUTER_PUBLIC_WEB_URL", origin);
  mocks.createDependencies.mockReturnValue(mocks.dependencies);
});
afterEach(() => vi.unstubAllEnvs());

describe("GitLab personal catalogue HTTP boundary", () => {
  it("starts consent only from explicit same-origin intent, not a token or workspace", async () => {
    mocks.begin.mockResolvedValue(
      "https://gitlab.com/oauth/authorize?state=" + state,
    );
    const accepted = await handleGitLabConnectionBeginPost(
      mutation("begin", "revision=absent"),
    );
    expect(accepted.status).toBe(303);
    expect(accepted.headers.get("location")).toMatch(
      /^https:\/\/gitlab\.com\/oauth\/authorize\?/u,
    );
    expect(accepted.headers.get("referrer-policy")).toBe("no-referrer");
    expect(mocks.begin).toHaveBeenCalledOnce();
    for (const invalid of [
      mutation("begin", "revision=absent", "https://unrelated.example"),
      mutation("begin", "revision=absent&token=TEST_secret"),
      mutation("begin", "revision=absent&workspaceId=other"),
    ]) {
      const response = await handleGitLabConnectionBeginPost(invalid);
      expect(response.headers.get("location")).toMatch(
        /^https:\/\/reviewrouter\.example\.test\/account\/repositories\?/u,
      );
    }
    expect(mocks.begin).toHaveBeenCalledOnce();
  });

  it("rejects duplicate or unrelated callback authority before exchanging a code", async () => {
    for (const query of [
      "state=" + state + "&state=" + state + "&code=x",
      "state=" + state + "&code=x&iss=https://unrelated.example",
      "state=" + state + "&code=x&userId=other",
    ]) {
      await handleGitLabConnectionCallbackGet(request("callback?" + query));
    }
    expect(mocks.complete).not.toHaveBeenCalled();
    mocks.complete.mockResolvedValue({ outcome: "connected" });
    const response = await handleGitLabConnectionCallbackGet(
      request("callback?state=" + state + "&code=TEST_code"),
    );
    expect(response.headers.get("location")).toBe(
      origin + "/account/repositories?gitlabResult=connected",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("uses only the admitted credential and returns catalogue data, not the lease", async () => {
    const page = {
      repositories: [{ provider: "gitlab", externalRepositoryId: "42" }],
      page: 2,
      perPage: 10,
      nextPage: null,
    };
    mocks.withConnection.mockImplementation(async (_deps, work) =>
      work({ accessToken: "TEST_secret" }, async () => undefined),
    );
    mocks.discover.mockResolvedValue(page);
    const response = await handleGitLabAccountProjectsGet(
      request("projects?page=2&perPage=10&search=test"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(page);
    expect(mocks.gateway).toHaveBeenCalledWith({
      token: "TEST_secret",
      tokenAuthMode: "bearer",
    });
    expect(mocks.discover).toHaveBeenCalledWith(
      { page: 2, perPage: 10, search: "test" },
      expect.anything(),
    );
    const invalid = await handleGitLabAccountProjectsGet(
      request("projects?token=untrusted"),
    );
    expect(invalid.status).toBe(400);
    expect(mocks.withConnection).toHaveBeenCalledOnce();
  });

  it("maps reconnect and unknown errors without disclosing provider responses", async () => {
    mocks.withConnection.mockRejectedValueOnce(
      new Error("gitlab_connection_reconnect_required"),
    );
    const reconnect = await handleGitLabAccountProjectsGet(request("projects"));
    expect(reconnect.status).toBe(409);
    expect(await reconnect.json()).toEqual({
      error: { code: "reconnect-required" },
    });
    mocks.withConnection.mockRejectedValueOnce(
      new Error("gitlab_api_error_401"),
    );
    const revoked = await handleGitLabAccountProjectsGet(request("projects"));
    expect(revoked.status).toBe(409);
    expect(await revoked.json()).toEqual({
      error: { code: "reconnect-required" },
    });
    mocks.withConnection.mockRejectedValueOnce(
      new Error("PRIVATE_PROVIDER_DETAIL"),
    );
    const failure = await handleGitLabAccountProjectsGet(request("projects"));
    expect(failure.status).toBe(503);
    expect(await failure.json()).toEqual({ error: { code: "unavailable" } });
    mocks.disconnect.mockResolvedValue(undefined);
    const disconnected = await handleGitLabConnectionDisconnectPost(
      mutation("disconnect", "revision=1"),
    );
    expect(disconnected.headers.get("location")).toBe(
      origin + "/account/repositories?gitlabResult=disconnected",
    );
  });
});
