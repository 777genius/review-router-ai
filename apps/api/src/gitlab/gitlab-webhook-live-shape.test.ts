import { readFile } from "node:fs/promises";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { deriveGitLabWebhookSecret } from "@reviewrouter/features-auth/gitlab-connection";
import { registerGitLabWebhookRoute } from "./gitlab-webhook-route";

const enabled = process.env.GITLAB_WEBHOOK_LIVE_SHAPE === "1";

describe.skipIf(!enabled)("real GitLab webhook shapes", () => {
  it("accepts GitLab's recorded synchronize and draft transitions", async () => {
    if (process.env.CI !== "true" || !process.env.GITLAB_WEBHOOK_SHAPE_PATH)
      throw new Error("gitlab_live_webhook_fixture_invalid");
    const events = JSON.parse(
      await readFile(process.env.GITLAB_WEBHOOK_SHAPE_PATH, "utf8"),
    ) as Array<{
      projectId: string;
      deliveryId: string;
      payload: unknown;
      expected: { command: string; trigger: string };
    }>;
    expect(events).toHaveLength(3);
    const env = {
      REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "synthetic-webhook-key-".repeat(3),
    };
    const enqueue = vi.fn().mockResolvedValue(undefined);
    const app = Fastify();
    await registerGitLabWebhookRoute(app, {
      instanceBaseUrls: async () => [],
      inbox: { enqueue },
      env,
      now: () => new Date("2026-01-01T00:00:00Z"),
    });
    try {
      for (const event of events) {
        const response = await app.inject({
          method: "POST",
          url: `/webhooks/gitlab/${event.projectId}`,
          headers: {
            "content-type": "application/json",
            "x-gitlab-event": "Merge Request Hook",
            "x-gitlab-token": deriveGitLabWebhookSecret(event.projectId, env),
            "idempotency-key": event.deliveryId,
          },
          payload: JSON.stringify(event.payload),
        });
        expect(response.statusCode).toBe(202);
        expect(enqueue).toHaveBeenLastCalledWith(
          expect.objectContaining({
            projectId: event.projectId,
            payload: expect.objectContaining({
              hint: expect.objectContaining(event.expected),
            }),
          }),
        );
      }
      expect(enqueue).toHaveBeenCalledTimes(3);
    } finally {
      await app.close();
    }
  });
});
