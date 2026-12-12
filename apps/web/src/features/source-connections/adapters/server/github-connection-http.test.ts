import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  githubConnectionFailureResponse,
  githubConnectionRedirect,
  readGitHubConnectionCallback,
  readGitHubConnectionMutation,
} from "./github-connection-http";

const origin = "https://reviewrouter.example.test";
const state = "a".repeat(43);
beforeEach(() => {
  vi.stubEnv("REVIEW_ROUTER_PUBLIC_WEB_URL", origin);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GitHub connection HTTP intent boundaries", () => {
  const mutation = (
    body: string,
    headers: Record<string, string> = {},
    method = "POST",
  ) =>
    new Request(origin + "/api/connections/github/begin", {
      method,
      headers: {
        origin,
        "content-type": "application/x-www-form-urlencoded",
        "sec-fetch-site": "same-origin",
        ...headers,
      },
      body,
    });

  it("admits only an explicit same-origin POST with one bounded revision", async () => {
    expect(
      await readGitHubConnectionMutation(mutation("revision=absent")),
    ).toBeNull();
    expect(await readGitHubConnectionMutation(mutation("revision=7"))).toBe(7);
    const requests = [
      mutation("revision=7", { origin: "https://other.example.test" }),
      mutation("revision=7", { origin: "null" }),
      mutation("revision=7", { "sec-fetch-site": "cross-site" }),
      mutation("revision=7", { "content-type": "text/plain" }),
      mutation("revision=7&revision=8"),
      mutation("revision=7&returnTo=https://other.example.test"),
      mutation("revision=-1"),
      mutation("revision=01"),
      mutation("revision=2147483646"),
      mutation("revision=" + "1".repeat(1_024)),
    ];
    const absentOrigin = mutation("revision=7");
    absentOrigin.headers.delete("origin");
    requests.push(absentOrigin);
    for (const request of requests)
      await expect(readGitHubConnectionMutation(request)).rejects.toThrow();
  });

  it("rejects duplicate or unexpected callback authority and exposes no provider error body", () => {
    const callback = (query: string) =>
      new Request(origin + "/api/connections/github/callback?" + query);
    expect(
      readGitHubConnectionCallback(callback(`state=${state}&code=one-code`)),
    ).toEqual({ state, result: { kind: "code", code: "one-code" } });
    expect(
      readGitHubConnectionCallback(
        callback(
          `state=${state}&error=access_denied&error_description=PRIVATE_PROVIDER_DETAIL`,
        ),
      ),
    ).toEqual({ state, result: { kind: "declined" } });
    for (const query of [
      `state=${state}&state=${state}&code=one-code`,
      `state=${state}&code=a&code=b`,
      `state=${state}&code=a&error=access_denied`,
      `state=${state}&code=a&userId=other`,
      `state=${state}&code=a&iss=x&iss=y`,
      `state=${state}&code=%20`,
      `state=${state}&code=%00`,
      `state=${state}&code=%1F`,
      "code=a",
    ])
      expect(() => readGitHubConnectionCallback(callback(query))).toThrow();
    const response = githubConnectionFailureResponse(
      new Error("PRIVATE_PROVIDER_DETAIL"),
    );
    expect(response.headers.get("location")).toBe(
      origin + "/account/repositories?result=unavailable",
    );
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(
      githubConnectionRedirect("disconnected").headers.get("cache-control"),
    ).toBe("no-store");
  });
});
