import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createReviewRunGatewayTerminalRunReader } from "../../apps/api/src/review-run-gateway-terminal-run";
import { FakeGitHubTransport } from "../review-action-v2-production-e2e/support/fake-github";
import {
  createGitHubFixture,
  recordHttpFailure,
  type Scope,
} from "./github-fixture";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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
  it("counts HTTP failures omitted after the bounded diagnostic sample", () => {
    const scope = {
      httpFailures: [] as Scope["httpFailures"],
      httpFailuresOmittedCount: 0,
    };
    for (let index = 0; index < 17; index += 1) {
      recordHttpFailure(
        scope,
        { httpStatus: 503, code: "relay_saturated", effect: "not_dispatched" },
        index,
      );
    }
    expect(scope.httpFailures).toHaveLength(16);
    expect(scope.httpFailuresOmittedCount).toBe(1);
  });

  it("lets the production terminal reader observe each active source run", async () => {
    const { scopes, fetch } = fixture();
    vi.stubGlobal("fetch", fetch);
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const read = createReviewRunGatewayTerminalRunReader({
      appId: "1",
      privateKey: privateKey
        .export({ type: "pkcs8", format: "pem" })
        .toString(),
      resolveRepository: async (authorization) => {
        const scope = scopes.find(
          ({ github }) => github.sourceRunId === authorization.sourceRunId,
        );
        return scope
          ? {
              githubInstallationId: scope.github.options.installationId,
              githubRepositoryId: scope.github.options.repositoryId,
              repositoryFullName: `${scope.github.options.owner}/${scope.github.options.repo}`,
            }
          : null;
      },
    });
    for (const { github } of scopes) {
      await expect(
        read(
          {
            sourceRunId: github.sourceRunId,
            sourceRunAttempt: "1",
          } as Parameters<typeof read>[0],
          { signal: AbortSignal.timeout(5_000) },
        ),
      ).resolves.toBe(false);
      const runPath = `/repos/${github.options.owner}/${github.options.repo}/actions/runs/${github.sourceRunId}`;
      expect(github.calls).toContainEqual({
        method: "GET",
        pathname: `${runPath}/attempts/1`,
        search: "",
      });
      const response = await fetch(`https://api.github.com${runPath}`);
      expect(await response.json()).toMatchObject({
        repository: {
          id: Number(github.options.repositoryId),
          full_name: `${github.options.owner}/${github.options.repo}`,
        },
        status: "in_progress",
      });
    }
  });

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

  it("keeps the first comment publication time across later non-comment mutations", async () => {
    const { scopes, fetch } = fixture();
    const tokenResponse = await fetch(
      "https://api.github.com/app/installations/200/access_tokens",
      { method: "POST", body: "{}" },
    );
    const { token } = (await tokenResponse.json()) as { token: string };
    const headers = { authorization: `Bearer ${token}` };
    const prefix = "https://api.github.com/repos/reviewrouter-e2e/relay-load-0";
    expect(
      (
        await fetch(`${prefix}/issues/42/comments`, {
          method: "POST",
          headers,
          body: JSON.stringify({ body: "Review result" }),
        })
      ).status,
    ).toBe(201);
    const scope = scopes[0]!;
    const publishedAt = scope.publishedAt;
    expect(publishedAt).toBeTypeOf("number");
    vi.spyOn(performance, "now").mockReturnValue(publishedAt! + 10_000);
    expect(
      (
        await fetch(`${prefix}/check-runs`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            name: "ReviewRouter",
            output: { title: "Completed", summary: "Complete" },
          }),
        })
      ).status,
    ).toBe(201);
    expect(scope.publishedAt).toBe(publishedAt);
    expect(
      (
        await fetch(
          `${prefix}/issues/comments/${scope.github.comments[0]!.id}`,
          {
            method: "PATCH",
            headers,
            body: JSON.stringify({ body: "Updated review result" }),
          },
        )
      ).status,
    ).toBe(200);
    expect(scope.publishedAt).toBe(publishedAt);
  });
});
