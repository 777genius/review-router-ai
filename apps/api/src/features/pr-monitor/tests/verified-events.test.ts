import { createHmac } from "node:crypto";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import {
  registerGitHubWebhookRoutes,
  type RegisterGitHubWebhookRoutesDependencies,
  type WebhookDeliveryRecord,
  type WebhookDeliveryRepositoryPort,
} from "@reviewrouter/features-github-installations";
import { createPrMonitorVerifiedEvents } from "../adapters/verified-events";

const secret = "pr-monitor-signed-http-fixture-only";
const scope = {
  installation: { id: 7 },
  repository: { id: 19, full_name: "example/project" },
};

function deliveryOwner() {
  const rows = new Map<
    string,
    WebhookDeliveryRecord & {
      status: "processing" | "processed" | "failed";
      errorSummary?: string;
    }
  >();
  const port: WebhookDeliveryRepositoryPort = {
    async tryStartProcessing(event) {
      const prior = rows.get(event.deliveryId);
      if (prior) {
        if (
          prior.payloadHash !== event.payloadHash ||
          prior.status === "processing"
        )
          throw new Error("delivery_unconfirmed");
        if (prior.status === "failed") {
          prior.status = "processing";
          return true;
        }
        return false;
      }
      rows.set(event.deliveryId, { ...event, status: "processing" });
      return true;
    },
    async markProcessed(id) {
      const row = rows.get(id);
      if (row) row.status = "processed";
    },
    async markFailed(input) {
      const row = rows.get(input.deliveryId);
      if (row) {
        row.status = "failed";
        row.errorSummary = input.errorSummary;
      }
    },
  };
  return { rows, port };
}

async function fixture() {
  const owner = deliveryOwner();
  const app = Fastify();
  await registerGitHubWebhookRoutes(app, {
    webhookSecret: secret,
    deliveries: owner.port,
    additionalEvents: createPrMonitorVerifiedEvents(owner.port),
    installations:
      {} as RegisterGitHubWebhookRoutesDependencies["installations"],
    clock: { now: () => new Date("2026-11-28T00:00:00Z") },
  });
  async function deliver(
    eventName: string,
    payload: unknown,
    id = "delivery-1",
    signature?: string,
  ) {
    const body = JSON.stringify(payload);
    return app.inject({
      method: "POST",
      url: "/webhooks/github",
      payload: body,
      headers: {
        "content-type": "application/json",
        "x-github-delivery": id,
        "x-github-event": eventName,
        "x-hub-signature-256":
          signature ??
          `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
      },
    });
  }
  return { ...owner, app, deliver };
}

describe("verified PR Monitor event extension", () => {
  it("rejects invalid signatures before recording any invalidation", async () => {
    const host = await fixture();
    try {
      expect(
        (
          await host.deliver(
            "check_run",
            scope,
            "bad",
            "sha256=" + "0".repeat(64),
          )
        ).statusCode,
      ).toBe(401);
      expect(host.rows.size).toBe(0);
    } finally {
      await host.app.close();
    }
  });

  it("records minimal exact scope and idempotently acknowledges the same signed delivery", async () => {
    const host = await fixture();
    try {
      const payload = {
        ...scope,
        action: "completed",
        check_run: { output: { text: "PRIVATE_PROVIDER_PAYLOAD" } },
      };
      expect((await host.deliver("check_run", payload)).json()).toEqual({
        processed: true,
      });
      expect((await host.deliver("check_run", payload)).json()).toEqual({
        processed: false,
      });
      expect(host.rows.size).toBe(1);
      const row = host.rows.get("delivery-1");
      expect(row?.status).toBe("processed");
      expect(row?.normalizedEvent).toEqual({
        type: "github.pr_monitor.invalidated",
        version: 1,
        installationId: "7",
        repositoryId: "19",
      });
      expect(JSON.stringify(row)).not.toContain("PRIVATE_PROVIDER_PAYLOAD");
      expect(
        (
          await host.deliver("check_run", {
            ...payload,
            repository: { id: 20, full_name: "other/private" },
          })
        ).statusCode,
      ).toBe(500);
      expect(host.rows.size).toBe(1);
    } finally {
      await host.app.close();
    }
  });

  it("rejects malformed scope and leaves unknown events unsupported", async () => {
    const host = await fixture();
    try {
      expect(
        (
          await host.deliver("workflow_run", {
            ...scope,
            installation: { id: -1 },
          })
        ).statusCode,
      ).toBe(400);
      expect((await host.deliver("unknown_event", scope)).statusCode).toBe(202);
      expect(host.rows.size).toBe(0);
    } finally {
      await host.app.close();
    }
  });

  it("fails closed on a transient commit failure and retries through the existing delivery owner", async () => {
    const owner = deliveryOwner();
    let attempts = 0;
    const handler = createPrMonitorVerifiedEvents({
      ...owner.port,
      markProcessed: async (id) => {
        if (attempts++ === 0) throw new Error("PRIVATE_DATABASE_FAILURE");
        await owner.port.markProcessed(id);
      },
    });
    const event = {
      eventName: "status",
      deliveryId: "failed",
      payloadHash: "hash",
      payload: scope,
    };
    await expect(handler.handleVerifiedEvent(event)).rejects.toThrow(
      "PRIVATE_DATABASE_FAILURE",
    );
    expect(owner.rows.get("failed")?.status).toBe("failed");
    expect(owner.rows.get("failed")?.errorSummary).toBe(
      "pr_monitor_delivery_failed",
    );
    expect(await handler.handleVerifiedEvent(event)).toEqual({
      status: "processed",
      processed: true,
    });
    expect(await handler.handleVerifiedEvent(event)).toEqual({
      status: "processed",
      processed: false,
    });
    expect(attempts).toBe(2);
    expect(owner.rows.size).toBe(1);
  });

  it("never acknowledges a delivery when both commit and failure recording are unavailable", async () => {
    const owner = deliveryOwner();
    const handler = createPrMonitorVerifiedEvents({
      ...owner.port,
      markProcessed: async () => {
        throw new Error("commit failed");
      },
      markFailed: async () => {
        throw new Error("failure record unavailable");
      },
    });
    const event = {
      eventName: "workflow_run",
      deliveryId: "uncertain",
      payloadHash: "hash",
      payload: scope,
    };
    await expect(handler.handleVerifiedEvent(event)).rejects.toThrow(
      "failure record unavailable",
    );
    await expect(handler.handleVerifiedEvent(event)).rejects.toThrow(
      "delivery_unconfirmed",
    );
    expect(owner.rows.get("uncertain")?.status).toBe("processing");
  });
});
