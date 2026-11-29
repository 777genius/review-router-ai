import { createHash } from "node:crypto";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { registerGitHubWebhookRoutes } from "../interface/http/register-github-webhook-routes";
import { signGitHubWebhookPayload } from "../infrastructure/crypto/github-webhook-signature";
import { PrismaWebhookDeliveryRepository } from "../infrastructure/prisma/prisma-webhook-delivery-repository";
import { createGitHubAppWebhookVerifier } from "../infrastructure/crypto/github-app-webhook-verifier";

const secret = "webhook-signed-test-secret";
const leaked = "github_pat_privateSuperSecret123";

describe("signed GitHub webhook HTTP failure privacy", () => {
  it("keeps framework failures opaque without inventing an authenticated phase", async () => {
    const app = Fastify({ logger: false });
    const error = new Error(leaked);
    const onProcessingError = vi.fn();
    const onProcessingDiagnostic = vi.fn();
    const verify = vi.fn(() => null);
    app.addHook("preValidation", async () => {
      throw error;
    });
    try {
      await registerGitHubWebhookRoutes(app, {
        processor: { verify, process: async () => ({}) },
        onProcessingError,
        onProcessingDiagnostic,
      });
      const response = await app.inject({
        method: "POST",
        url: "/webhooks/github",
        payload: "{}",
        headers: {
          "content-type": "application/json",
          "x-github-event": "installation",
          "x-github-delivery": leaked,
        },
      });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({
        error: "github_webhook_processing_failed",
      });
      expect(response.body).not.toContain(leaked);
      expect(onProcessingDiagnostic).toHaveBeenCalledExactlyOnceWith(error, {
        phase: "unknown",
      });
      expect(onProcessingError).toHaveBeenCalledExactlyOnceWith();
      expect(verify).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it.each(["throw", "reject"] as const)(
    "preserves the original callback when the diagnostic observer can %s",
    async (failure) => {
      const app = Fastify({ logger: false });
      const error = new Error(leaked);
      const onProcessingError = vi.fn();
      const onProcessingDiagnostic = vi.fn(() => {
        if (failure === "throw") throw error;
        return Promise.reject(error);
      });
      const process = vi.fn(async () => {
        throw error;
      });
      const verify = createGitHubAppWebhookVerifier({
        appId: "123",
        apiBaseUrl: "https://api.github.com",
        webhookSecret: secret,
      });
      try {
        await registerGitHubWebhookRoutes(app, {
          processor: { verify, process },
          onProcessingError,
          onProcessingDiagnostic,
        });
        const payload = JSON.stringify({
          action: "deleted",
          installation: {
            id: 123,
            account: { login: leaked, type: "User" },
          },
        });
        const headers = {
          "x-github-event": "installation",
          "x-github-delivery": leaked,
          "x-hub-signature-256": signGitHubWebhookPayload(payload, secret),
          "content-type": "application/json",
        };
        const invalid = await app.inject({
          method: "POST",
          url: "/webhooks/github",
          payload,
          headers: {
            ...headers,
            "x-hub-signature-256": "sha256=" + "0".repeat(64),
          },
        });
        expect(invalid.statusCode).toBe(401);
        expect(onProcessingDiagnostic).not.toHaveBeenCalled();
        const invalidPayload = await app.inject({
          method: "POST",
          url: "/webhooks/github",
          payload: "{}",
          headers: {
            ...headers,
            "x-hub-signature-256": signGitHubWebhookPayload("{}", secret),
          },
        });
        expect(invalidPayload.statusCode).toBe(400);
        expect(onProcessingDiagnostic).not.toHaveBeenCalled();
        expect(process).not.toHaveBeenCalled();
        const response = await app.inject({
          method: "POST",
          url: "/webhooks/github",
          payload,
          headers,
        });
        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual({
          error: "github_webhook_processing_failed",
        });
        expect(response.body).not.toContain(leaked);
        expect(onProcessingDiagnostic).toHaveBeenCalledExactlyOnceWith(error, {
          phase: "process",
          eventName: "installation",
          action: "deleted",
          deliveryHash: createHash("sha256").update(leaked).digest("hex"),
        });
        expect(onProcessingError).toHaveBeenCalledExactlyOnceWith();
        expect(process).toHaveBeenCalledOnce();
      } finally {
        await app.close();
      }
    },
  );

  it("does not attach claimed delivery metadata when verification itself throws", async () => {
    const app = Fastify({ logger: false });
    const error = new Error(leaked);
    const onProcessingDiagnostic = vi.fn();
    const onProcessingError = vi.fn();
    const process = vi.fn(async () => ({}));
    try {
      await registerGitHubWebhookRoutes(app, {
        processor: {
          verify: () => {
            throw error;
          },
          process,
        },
        onProcessingDiagnostic,
        onProcessingError,
      });
      const response = await app.inject({
        method: "POST",
        url: "/webhooks/github",
        payload: "{}",
        headers: {
          "content-type": "application/json",
          "x-github-event": leaked,
          "x-github-delivery": leaked,
        },
      });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({
        error: "github_webhook_processing_failed",
      });
      expect(onProcessingDiagnostic).toHaveBeenCalledExactlyOnceWith(error, {
        phase: "verify",
      });
      expect(onProcessingError).toHaveBeenCalledExactlyOnceWith();
      expect(process).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("keeps pull request pre-admission before the uncertain generic claim", async () => {
    const app = Fastify({ logger: false });
    const deliveries = new PrismaWebhookDeliveryRepository({
      gitHubWebhookDelivery: {
        create: vi.fn(async () => {
          throw { code: "P2002" };
        }),
        updateMany: vi.fn(async () => ({ count: 0 })),
        findFirst: vi.fn(async () => ({ status: "processing" })),
      },
    } as never);
    const preAdmission = vi.fn(async () => ({ processed: true }));
    const generic = vi.fn(async () => ({ processed: true }));
    try {
      await registerGitHubWebhookRoutes(app, {
        webhookSecret: secret,
        installations: {} as never,
        deliveries,
        preAdmissionPullRequests: {
          handleGitHubPullRequestWebhook: preAdmission,
        },
        pullRequests: { handleGitHubPullRequestWebhook: generic },
        clock: { now: () => new Date("2026-10-31T10:00:00.000Z") },
      });
      const payload = JSON.stringify({
        action: "synchronize",
        installation: { id: 123 },
        repository: { id: 456, name: "example", full_name: "example/example" },
        pull_request: {
          number: 7,
          html_url: "https://github.com/example/example/pull/7",
          state: "open",
          merged: false,
          draft: false,
          base: { ref: "main", sha: "a".repeat(40) },
          head: {
            ref: "feature",
            sha: "b".repeat(40),
            repo: { full_name: "example/example" },
          },
        },
      });
      const response = await app.inject({
        method: "POST",
        url: "/webhooks/github",
        payload,
        headers: {
          "x-github-event": "pull_request",
          "x-github-delivery": "delivery-1",
          "x-hub-signature-256": signGitHubWebhookPayload(payload, secret),
          "content-type": "application/json",
        },
      });
      expect(response.statusCode).toBe(500);
      expect(preAdmission).toHaveBeenCalledOnce();
      expect(generic).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
  it("does not acknowledge a concurrent or abandoned processing delivery", async () => {
    const app = Fastify({ logger: false });
    const deliveries = new PrismaWebhookDeliveryRepository({
      gitHubWebhookDelivery: {
        create: vi.fn(async () => {
          throw { code: "P2002" };
        }),
        updateMany: vi.fn(async () => ({ count: 0 })),
        findFirst: vi.fn(async () => ({ status: "processing" })),
      },
    } as never);
    const handle = vi.fn(async () => ({ processed: true }));
    try {
      await registerGitHubWebhookRoutes(app, {
        webhookSecret: secret,
        installations: {} as never,
        deliveries,
        appAuthorizations: { handleGitHubAppAuthorizationWebhook: handle },
        clock: { now: () => new Date("2026-10-31T10:00:00.000Z") },
      });
      const payload = JSON.stringify({
        action: "revoked",
        sender: { id: 123, login: "actor" },
      });
      const response = await app.inject({
        method: "POST",
        url: "/webhooks/github",
        payload,
        headers: {
          "x-github-event": "github_app_authorization",
          "x-github-delivery": "delivery-1",
          "x-hub-signature-256": signGitHubWebhookPayload(payload, secret),
          "content-type": "application/json",
        },
      });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({
        error: "github_webhook_processing_failed",
      });
      expect(handle).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
  it.each([
    {
      scenario: "handler rejection",
      rejectMarkFailed: false,
      rejectCallback: false,
    },
    {
      scenario: "delivery failure persistence rejection",
      rejectMarkFailed: true,
      rejectCallback: false,
    },
    {
      scenario: "processing callback failure",
      rejectMarkFailed: false,
      rejectCallback: true,
    },
  ])("keeps $scenario errors opaque", async (scenario) => {
    const { rejectMarkFailed, rejectCallback } = scenario;
    const app = Fastify({ logger: false });
    const onProcessingError = vi.fn(() => {
      if (rejectCallback) throw new Error(`observer failure: ${leaked}`);
    });
    const deliveries = {
      tryStartProcessing: vi.fn(async () => true),
      markProcessed: vi.fn(async () => {}),
      markFailed: vi.fn(async () => {}),
    };
    if (rejectMarkFailed) {
      deliveries.markFailed.mockRejectedValueOnce(
        new Error(`storage rejected: ${leaked}`),
      );
    }

    try {
      await registerGitHubWebhookRoutes(app, {
        webhookSecret: secret,
        installations: {} as never,
        deliveries,
        onProcessingError,
        appAuthorizations: {
          async handleGitHubAppAuthorizationWebhook() {
            throw new Error(`authorization rejected: ${leaked}`);
          },
        },
        clock: { now: () => new Date("2026-10-31T10:00:00.000Z") },
      });
      const payload = JSON.stringify({
        action: "revoked",
        sender: { id: 123, login: "private-actor" },
      });
      const signature = signGitHubWebhookPayload(payload, secret);

      const response = await app.inject({
        method: "POST",
        url: "/webhooks/github",
        headers: {
          "x-github-event": "github_app_authorization",
          "x-github-delivery": "private-delivery-1",
          "x-hub-signature-256": signature,
          "content-type": "application/json",
        },
        payload,
      });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({
        error: "github_webhook_processing_failed",
      });
      expect(response.body).not.toContain(leaked);
      expect(onProcessingError).toHaveBeenCalledExactlyOnceWith();
      expect(deliveries.markFailed).toHaveBeenCalledExactlyOnceWith({
        deliveryId: "private-delivery-1",
        errorSummary: "github_webhook_processing_failed",
      });
    } finally {
      await app.close();
    }
  });
});
