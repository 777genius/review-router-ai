import { describe, expect, it } from "vitest";
import { FakeGitHubTransport } from "../review-action-v2-production-e2e/support/fake-github";
import { createGitHubFixture, type Scope } from "./github-fixture";

function fixture() {
  const repository = {
    directory: "/unused-disposable-repository",
    baseSha: "a".repeat(40),
    mergeBaseSha: "a".repeat(40),
    headSha: "b".repeat(40),
    headTreeSha: "c".repeat(40),
    patch: "disposable patch",
  };
  const scopes: Scope[] = [0, 1].map((index) => ({
    index,
    workspace: index,
    workspaceId: `workspace-${index}`,
    repositoryConnectionId: `repository-${index}`,
    httpFailures: [],
    github: new FakeGitHubTransport({
      owner: "reviewrouter-e2e",
      repo: `relay-load-${index}`,
      repositoryId: String(100 + index),
      installationId: String(200 + index),
      sourceRunId: String(300 + index),
      pullRequestNumber: 42,
      appSlug: "reviewrouter-e2e",
      oidcKeyId: "fixture-key",
      oidcJwk: { kty: "RSA" },
      revision: repository,
    }),
  }));
  const fetch = createGitHubFixture(
    scopes,
    repository,
    "http://127.0.0.1:1",
    () => {
      throw new Error("unexpected_external_request");
    },
  );
  return { scopes, fetch };
}

describe("shared GitHub workload scope boundary", () => {
  it("binds issued App tokens to their repository for publication", async () => {
    const { scopes, fetch } = fixture();
    const response = await fetch(
      "https://api.github.com/app/installations/200/access_tokens",
      { method: "POST", body: "{}" },
    );
    const { token } = (await response.json()) as { token: string };
    const write = (index: number) =>
      fetch(
        `https://api.github.com/repos/reviewrouter-e2e/relay-load-${index}/issues/42/comments`,
        {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
          body: JSON.stringify({ body: "Fixture publication" }),
        },
      );
    expect((await write(1)).status).toBe(403);
    expect(scopes[1]!.github.comments).toHaveLength(0);
    expect((await write(0)).status).toBe(201);
    expect(scopes[0]!.github.comments).toHaveLength(1);
  });

  it("routes exact repository reads and denies unknown scopes and hosts", async () => {
    const { fetch } = fixture();
    expect(
      (
        await fetch(
          "https://api.github.com/repos/reviewrouter-e2e/relay-load-1",
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(
          "https://unknown.invalid/repos/reviewrouter-e2e/relay-load-1",
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await fetch("https://api.github.com/graphql", {
          method: "POST",
          body: JSON.stringify({
            query: "ReviewRouterThreadInventory",
            variables: { owner: "reviewrouter-e2e", repo: "unknown" },
          }),
        })
      ).status,
    ).toBe(404);
    expect((await fetch("https://api.github.com/app")).status).toBe(200);
    expect(
      (
        await fetch(
          "https://token.actions.githubusercontent.com/.well-known/jwks",
        )
      ).status,
    ).toBe(200);
  });
});
