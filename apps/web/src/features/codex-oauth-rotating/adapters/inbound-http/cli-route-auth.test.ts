import { describe, expect, it } from "vitest";
import { readGitHubCliBearerToken } from "./cli-route-auth";

describe("GitHub CLI bearer token parsing", () => {
  it("returns the bearer token without changing it", () => {
    const token = "x".repeat(16);
    const request = new Request("https://example.test", {
      headers: { authorization: `Bearer ${token}` },
    });

    expect(readGitHubCliBearerToken(request)).toBe(token);
  });

  it.each([
    ["missing authorization", undefined],
    ["non-bearer authorization", "Basic dXNlcjpwYXNz"],
    ["empty bearer token", "Bearer "],
    ["short bearer token", "Bearer short"],
    ["oversized bearer token", `Bearer ${"x".repeat(4097)}`],
  ])("rejects %s without exposing credentials", (_label, authorization) => {
    const request = new Request("https://example.test", {
      ...(authorization === undefined
        ? {}
        : {
            headers: { authorization },
          }),
    });

    expect(() => readGitHubCliBearerToken(request)).toThrow(
      "github_cli_token_required",
    );
  });
});
