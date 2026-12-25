import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { deriveGitLabWebhookSecret } from "@reviewrouter/features-auth/gitlab-connection";
import { registerGitLabWebhookRoute } from "./gitlab-webhook-route";

const env = {
  REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "synthetic-secret-".repeat(3),
};
const body = {
  object_kind: "merge_request",
  project: { id: 42 },
  object_attributes: {
    iid: 7,
    source_project_id: 42,
    target_project_id: 42,
    action: "open",
    draft: false,
    last_commit: { id: "a".repeat(40) },
  },
};
const headers = {
  "x-gitlab-token": deriveGitLabWebhookSecret("42", env),
  "x-gitlab-event": "Merge Request Hook",
  "idempotency-key": "f5e5f430-f57b-4e6e-9fac-d9128cd7232f",
};
async function fixture() {
  const app = Fastify();
  const enqueue = vi.fn().mockResolvedValue(undefined);
  await registerGitLabWebhookRoute(app, {
    inbox: { enqueue },
    env,
    now: () => new Date("2026-01-01T00:00:00Z"),
  });
  return { app, enqueue };
}
describe("GitLab project webhook", () => {
  it("authenticates, scopes and normalizes a delivery before enqueueing", async () => {
    const { app, enqueue } = await fixture();
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/gitlab/42",
      headers,
      payload: body,
    });
    expect(response.statusCode).toBe(202);
    expect(enqueue).toHaveBeenCalledWith({
      projectId: "42",
      occurredAt: new Date("2026-01-01T00:00:00Z"),
      payload: {
        protocolVersion: 1,
        deliveryIdentityHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
        hint: {
          command: "request",
          projectId: "42",
          mergeRequestIid: 7,
          trigger: "opened",
          expectedHeadSha: "a".repeat(40),
          draftAtIngress: false,
        },
      },
    });
    expect(JSON.stringify(enqueue.mock.calls)).not.toContain(
      headers["x-gitlab-token"],
    );
    await app.close();
  });
  it("refuses other-project tokens and mismatched bodies", async () => {
    const { app, enqueue } = await fixture();
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/webhooks/gitlab/43",
          headers,
          payload: body,
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/webhooks/gitlab/42",
          headers,
          payload: { ...body, project: { id: 43 } },
        })
      ).statusCode,
    ).toBe(400);
    expect(enqueue).not.toHaveBeenCalled();
    await app.close();
  });
  it("deduplicates with a project-scoped delivery identity and retries storage errors", async () => {
    const { app, enqueue } = await fixture();
    for (let i = 0; i < 2; i++)
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/webhooks/gitlab/42",
            headers,
            payload: body,
          })
        ).statusCode,
      ).toBe(202);
    expect(enqueue.mock.calls[0]![0].payload.deliveryIdentityHash).toBe(
      enqueue.mock.calls[1]![0].payload.deliveryIdentityHash,
    );
    enqueue.mockRejectedValueOnce(new Error("private database error"));
    const failed = await app.inject({
      method: "POST",
      url: "/webhooks/gitlab/42",
      headers,
      payload: body,
    });
    expect(failed.statusCode).toBe(503);
    expect(failed.body).not.toContain("private database error");
    await app.close();
  });
  it("ignores unrelated events and rejects missing delivery IDs", async () => {
    const { app, enqueue } = await fixture();
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/webhooks/gitlab/42",
          headers: { ...headers, "x-gitlab-event": "Push Hook" },
          payload: {},
        })
      ).statusCode,
    ).toBe(202);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/webhooks/gitlab/42",
          headers: { ...headers, "idempotency-key": "bad" },
          payload: body,
        })
      ).statusCode,
    ).toBe(400);
    expect(enqueue).not.toHaveBeenCalled();
    await app.close();
  });
});
