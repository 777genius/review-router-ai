import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import {
  registerGitLabWebhookRoute,
  type GitLabWebhookInbox,
} from "./gitlab-webhook-route";

const enabled = process.env.GITLAB_WEBHOOK_NETWORK_LIVE === "1";
if (
  enabled &&
  (process.env.CI !== "true" ||
    process.env.CI_PROJECT_ID !== "90292267" ||
    !process.env.CI_COMMIT_REF_NAME?.startsWith("gitlab-live-hook-network-"))
)
  throw new Error("disposable_gitlab_webhook_network_required");

describe.skipIf(!enabled)("real GitLab webhook delivery", () => {
  it("accepts actual network deliveries for a merge request lifecycle", async () => {
    const projectId = process.env.GITLAB_WEBHOOK_NETWORK_PROJECT_ID;
    const binary = process.env.GITLAB_WEBHOOK_TUNNEL_BINARY;
    if (!projectId || !/^[1-9][0-9]*$/.test(projectId) || !binary)
      throw new Error("disposable_gitlab_webhook_network_required");
    const events: Array<Parameters<GitLabWebhookInbox["enqueue"]>[0]> = [];
    const app = Fastify();
    await registerGitLabWebhookRoute(app, {
      instanceBaseUrls: async () => [],
      inbox: {
        enqueue: vi.fn(async (input) => {
          events.push(input);
        }),
      },
      env: {
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "synthetic-webhook-key-".repeat(3),
      },
      now: () => new Date(),
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    if (!address || typeof address === "string")
      throw new Error("webhook_listener_unavailable");
    const tunnel = spawn(
      binary,
      ["tunnel", "--url", `http://127.0.0.1:${address.port}`],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    let logs = "";
    tunnel.stderr.on("data", (chunk: Buffer) => {
      logs = (logs + chunk.toString("utf8")).slice(-20_000);
    });
    try {
      const startup = Date.now() + 90_000;
      let origin: string | undefined;
      while (Date.now() < startup && !origin) {
        if (tunnel.exitCode !== null) throw new Error("webhook_tunnel_failed");
        origin = logs.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
        if (!origin) await delay(500);
      }
      if (!origin) throw new Error("webhook_tunnel_timeout");
      process.stdout.write(
        `GITLAB_WEBHOOK_NETWORK_READY ${JSON.stringify({ origin, projectId })}\n`,
      );
      const deadline = Date.now() + 300_000;
      while (Date.now() < deadline && events.length < 4) await delay(500);
      expect(
        events.map((event) => [
          event.payload.hint.command,
          event.payload.hint.trigger,
        ]),
      ).toEqual(
        expect.arrayContaining([
          ["request", "opened"],
          ["cancel", "draft"],
          ["request", "ready"],
          ["request", "synchronize"],
        ]),
      );
      expect(events.every((event) => event.projectId === projectId)).toBe(true);
      expect(
        new Set(events.map((event) => event.payload.deliveryIdentityHash)).size,
      ).toBe(events.length);
    } finally {
      tunnel.kill("SIGTERM");
      await app.close();
    }
  }, 420_000);
});
