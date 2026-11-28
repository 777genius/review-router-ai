import { z } from "zod";
import type {
  VerifiedGitHubWebhookEventHandlerPort,
  WebhookDeliveryRepositoryPort,
} from "@reviewrouter/features-github-installations";

const monitorEventNames = new Set([
  "check_run",
  "check_suite",
  "status",
  "workflow_run",
  "workflow_job",
  "pull_request_review",
]);
const positiveId = z.number().int().positive().safe();
const eventScope = z.object({
  installation: z.object({ id: positiveId }),
  repository: z.object({
    id: positiveId,
    full_name: z
      .string()
      .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)
      .max(300),
  }),
  action: z.string().min(1).max(80).optional(),
});

/** Persist invalidation identity only. Provider payloads never become browser stream data. */
export function createPrMonitorVerifiedEvents(
  deliveries: WebhookDeliveryRepositoryPort,
): VerifiedGitHubWebhookEventHandlerPort {
  return {
    async handleVerifiedEvent(event) {
      if (!monitorEventNames.has(event.eventName)) return { status: "ignored" };
      const parsed = eventScope.safeParse(event.payload);
      if (!parsed.success) return { status: "invalid" };
      const value = parsed.data;
      const started = await deliveries.tryStartProcessing({
        deliveryId: event.deliveryId,
        eventName: event.eventName,
        action: value.action ?? event.eventName,
        installationId: String(value.installation.id),
        payloadHash: event.payloadHash,
        normalizedEvent: {
          type: "github.pr_monitor.invalidated",
          version: 1,
          installationId: String(value.installation.id),
          repositoryId: String(value.repository.id),
        },
      });
      if (!started) return { status: "processed", processed: false };
      try {
        await deliveries.markProcessed(event.deliveryId);
      } catch (error) {
        // This invalidation has no external side effect. Keep delivery retries
        // with the existing durable owner and never acknowledge an uncertain write.
        await deliveries.markFailed({
          deliveryId: event.deliveryId,
          errorSummary: "pr_monitor_delivery_failed",
        });
        throw error;
      }
      return { status: "processed", processed: true };
    },
  };
}
