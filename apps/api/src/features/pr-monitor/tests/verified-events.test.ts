import { createHmac } from "node:crypto";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import {
  githubObservationWebhookEvents,
  githubObservationWebhookRecordType,
  githubObservationWebhookRecordVersion,
  registerGitHubWebhookRoutes,
  type GitHubInstallationRepositoryPort,
  type WebhookDeliveryRecord,
} from "@reviewrouter/features-github-installations";
import { createPrMonitorVerifiedEvents } from "../adapters/verified-events";

const secret = "pr-monitor-signed-http-fixture-only";
const scope = {
  installation: { id: 7 },
  repository: { id: 19, full_name: "example/project" },
};
const families = {
  check_run: { check_run: { id: 1 } },
  check_suite: { check_suite: { id: 2 } },
  workflow_run: { workflow_run: { id: 3 } },
  workflow_job: { workflow_job: { id: 4 } },
  pull_request_review: { review: { id: 5 }, pull_request: { number: 3 } },
  status: { sha: "a".repeat(40), context: "build", state: "success" },
};

async function fixture() {
  const rows = new Map<string, WebhookDeliveryRecord>();
  const app = Fastify();
  await registerGitHubWebhookRoutes(app, {
    webhookSecret: secret,
    // Only the explicitly injected legacy test adapter is used here. Actual
    // production processor/fence behavior is qualified on migrated PostgreSQL.
    deliveries: {
      async tryStartProcessing() {
        throw new Error("unexpected business event");
      },
      async markProcessed() {
        throw new Error("unexpected business event");
      },
      async markFailed() {
        throw new Error("unexpected business event");
      },
    },
    additionalEvents: createPrMonitorVerifiedEvents(async (record) => {
      const previous = rows.get(record.deliveryId);
      if (
        previous?.payloadHash !== undefined &&
        previous.payloadHash !== record.payloadHash
      )
        throw new Error("delivery_identity_mismatch");
      if (previous) return false;
      rows.set(record.deliveryId, record);
      return true;
    }),
    installations: {} as GitHubInstallationRepositoryPort,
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
  return { rows, app, deliver };
}

describe("verified PR Monitor event extension", () => {
  it("rejects invalid signatures before recording any invalidation", async () => {
    const host = await fixture();
    try {
      expect(
        (
          await host.deliver(
            "check_run",
            { ...scope, ...families.check_run },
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

  it.each(githubObservationWebhookEvents)(
    "normalizes the signed %s family to exact identity only",
    async (eventName) => {
      const host = await fixture();
      try {
        const payload = {
          ...scope,
          ...families[eventName],
          secret: "PRIVATE_PROVIDER_PAYLOAD",
        };
        expect((await host.deliver(eventName, payload)).json()).toEqual({
          processed: true,
        });
        expect((await host.deliver(eventName, payload)).json()).toEqual({
          processed: false,
        });
        const row = host.rows.get("delivery-1");
        expect(row?.normalizedEvent).toEqual({
          type: githubObservationWebhookRecordType,
          version: githubObservationWebhookRecordVersion,
          installationId: "7",
          repositoryId: "19",
        });
        expect(JSON.stringify(row)).not.toContain("PRIVATE_PROVIDER_PAYLOAD");
        expect(
          (
            await host.deliver(eventName, {
              ...payload,
              repository: { id: 20, full_name: "other/private" },
            })
          ).statusCode,
        ).toBe(500);
        expect(host.rows.size).toBe(1);
      } finally {
        await host.app.close();
      }
    },
  );

  it("rejects malformed scope and leaves unknown events unsupported", async () => {
    const host = await fixture();
    try {
      expect(
        (
          await host.deliver("workflow_run", {
            ...scope,
            ...families.workflow_run,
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

  it.each(githubObservationWebhookEvents)(
    "does not relabel a signed lifecycle body as %s",
    async (eventName) => {
      const host = await fixture();
      try {
        expect(
          (
            await host.deliver(eventName, {
              ...scope,
              action: "deleted",
              installation: {
                id: 7,
                account: { login: "example", type: "Organization" },
                repository_selection: "selected",
              },
            })
          ).statusCode,
        ).toBe(400);
        expect(host.rows.size).toBe(0);
      } finally {
        await host.app.close();
      }
    },
  );

  it("propagates a durable owner failure without acknowledging an invalidation", async () => {
    const record = vi.fn(async () => {
      throw new Error("durable owner unavailable");
    });
    const handler = createPrMonitorVerifiedEvents(record);
    await expect(
      handler.handleVerifiedEvent({
        eventName: "status",
        deliveryId: "uncertain",
        payloadHash: "verified-hash",
        payload: { ...scope, ...families.status },
      }),
    ).rejects.toThrow("durable owner unavailable");
    expect(record).toHaveBeenCalledOnce();
  });
});
