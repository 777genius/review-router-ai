import { sign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startSkillsGitHubFixture } from "./accounts-reference-e2e/src/skills-github-fixture.ts";

let stop: (() => Promise<void>) | undefined;

afterEach(async () => {
  await stop?.();
  stop = undefined;
});

function fixtureAppJwt(privateKey: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(
    JSON.stringify({ alg: "RS256", typ: "JWT" }),
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ iss: "990001", iat: now, exp: now + 60 }),
  ).toString("base64url");
  const signingInput = header + "." + payload;
  const signature = sign(
    "RSA-SHA256",
    Buffer.from(signingInput),
    privateKey,
  ).toString("base64url");
  return signingInput + "." + signature;
}

function tokenRequest(
  origin: string,
  authorization: string,
  body: BodyInit,
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(origin + "/app/installations/1/access_tokens", {
    method: "POST",
    headers: {
      authorization,
      "content-type": "application/json",
    },
    body,
    signal,
  });
}

describe("Skills GitHub HTTP fixture", () => {
  it("flushes a bounded 422 for oversized token requests and remains available", async () => {
    const fixture = await startSkillsGitHubFixture();
    stop = fixture.stop;
    const authorization = "Bearer " + fixtureAppJwt(fixture.privateKey);
    const oversized = await tokenRequest(
      fixture.origin,
      authorization,
      JSON.stringify({ padding: "x".repeat(5_000) }),
      AbortSignal.timeout(5_000),
    );
    expect(oversized.status).toBe(422);
    expect(oversized.headers.get("connection")).toBe("close");
    expect(await oversized.json()).toEqual({
      message: "Fixture token request too large",
    });

    const accepted = await tokenRequest(
      fixture.origin,
      authorization,
      "{}",
      AbortSignal.timeout(5_000),
    );
    expect(accepted.status).toBe(201);
    expect(await accepted.json()).toMatchObject({
      token: expect.stringMatching(/^rr-e2e-installation-/),
      repository_selection: "selected",
    });
  });

  it("handles an aborted token body read without poisoning the fixture", async () => {
    const fixture = await startSkillsGitHubFixture();
    stop = fixture.stop;
    const authorization = "Bearer " + fixtureAppJwt(fixture.privateKey);
    const controller = new AbortController();
    let bodySent!: () => void;
    const sent = new Promise<void>((resolve) => {
      bodySent = resolve;
    });
    let sentChunk = false;
    const body = new ReadableStream<Uint8Array>({
      pull(stream) {
        if (sentChunk) return;
        sentChunk = true;
        stream.enqueue(new TextEncoder().encode('{"permissions":'));
        bodySent();
      },
    });
    const pending = fetch(
      fixture.origin + "/app/installations/1/access_tokens",
      {
        method: "POST",
        headers: {
          authorization,
          "content-type": "application/json",
        },
        body,
        duplex: "half",
        signal: controller.signal,
      },
    );
    await sent;
    await vi.waitFor(
      () => expect(fixture.requests[0]?.bodyChunks).toBe(1),
      { timeout: 5_000 },
    );
    controller.abort();
    await expect(pending).rejects.toBeDefined();

    const accepted = await tokenRequest(
      fixture.origin,
      authorization,
      "{}",
      AbortSignal.timeout(5_000),
    );
    expect(accepted.status).toBe(201);
  });
});
