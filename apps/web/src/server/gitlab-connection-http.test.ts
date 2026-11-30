import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./codex-seed-script-url", () => ({
  resolveReviewRouterPublicWebUrl: () => "http://localhost:18184",
}));
import {
  assertGitLabJsonMutation,
  readGitLabConnectionCallback,
  readGitLabConnectionForm,
  gitLabConnectionRedirect,
} from "./gitlab-connection-http";

const state = "A".repeat(43);
describe("GitLab product consent HTTP boundary", () => {
  beforeEach(() => vi.clearAllMocks());
  it("rejects duplicate one-use state and code/error ambiguity before a store or provider call", () => {
    expect(() =>
      readGitLabConnectionCallback(
        new Request(
          "http://localhost:18184/api/connections/gitlab/callback?state=" +
            state +
            "&state=" +
            state +
            "&code=TEST_code",
        ),
      ),
    ).toThrow("intent-unavailable");
    expect(() =>
      readGitLabConnectionCallback(
        new Request(
          "http://localhost:18184/api/connections/gitlab/callback?state=" +
            state +
            "&code=TEST_code&error=access_denied",
        ),
      ),
    ).toThrow("intent-unavailable");
  });

  it("keeps a provider decline closed and does not project private provider diagnostics", () => {
    const parsed = readGitLabConnectionCallback(
      new Request(
        "http://localhost:18184/api/connections/gitlab/callback?state=" +
          state +
          "&error=access_denied&error_description=TEST_private_error&error_uri=https%3A%2F%2Funtrusted.example.test",
      ),
    );
    expect(parsed).toEqual({ state, declined: true });
  });

  it("rejects browser-supplied OAuth authority parameters rather than forwarding them to the client", async () => {
    const request = new Request(
      "http://localhost:18184/api/connections/gitlab/begin",
      {
        method: "POST",
        headers: {
          origin: "http://localhost:18184",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "purpose=inventory&revision=absent&workspaceId=&sourceUrl=&projects=%5B%5D&client_id=TEST_other",
      },
    );
    await expect(
      readGitLabConnectionForm(request, [
        "purpose",
        "revision",
        "workspaceId",
        "sourceUrl",
        "projects",
      ]),
    ).rejects.toThrow("intent-unavailable");
  });

  it("requires same-origin form and JSON mutation requests", async () => {
    const form = new Request(
      "http://localhost:18184/api/connections/gitlab/confirm",
      {
        method: "POST",
        headers: {
          origin: "https://untrusted.example.test",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "state=" + state,
      },
    );
    await expect(readGitLabConnectionForm(form, ["state"])).rejects.toThrow(
      "intent-unavailable",
    );
    expect(() =>
      assertGitLabJsonMutation(
        new Request("http://localhost:18184/api/dashboard/gitlab/discover", {
          method: "POST",
          headers: {
            origin: "http://localhost:18184",
            "content-type": "application/json",
            "sec-fetch-site": "cross-site",
          },
          body: "{}",
        }),
      ),
    ).toThrow("intent-unavailable");
  });

  it("returns only the fixed local continuation and no-store headers", () => {
    const response = gitLabConnectionRedirect(
      "connected",
      {
        workspaceId: "workspace_1",
        sourceUrl: "https://gitlab.example.test/group",
        projectIds: ["17"],
      },
      state,
    );
    const location = new URL(response.headers.get("location")!);
    expect(location.origin + location.pathname).toBe(
      "http://localhost:18184/setup/gitlab",
    );
    expect([...location.searchParams.keys()].sort()).toEqual([
      "consent",
      "gitlabResult",
      "workspaceId",
    ]);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });
});
