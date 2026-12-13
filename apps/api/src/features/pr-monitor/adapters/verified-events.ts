import { z } from "zod";
import {
  githubObservationWebhookRecordType,
  githubObservationWebhookRecordVersion,
  isGitHubObservationWebhookEvent,
  type VerifiedGitHubWebhookEventHandlerPort,
  type WebhookDeliveryRecord,
} from "@reviewrouter/features-github-installations";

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
// GitHub signs the body, not the event header. Require each signed family shape
// before admitting an observation; a lifecycle body cannot be relabeled here.
const familySchemas = {
  check_run: eventScope.extend({ check_run: z.object({ id: positiveId }) }),
  check_suite: eventScope.extend({ check_suite: z.object({ id: positiveId }) }),
  workflow_run: eventScope.extend({
    workflow_run: z.object({ id: positiveId }),
  }),
  workflow_job: eventScope.extend({
    workflow_job: z.object({ id: positiveId }),
  }),
  pull_request_review: eventScope.extend({
    review: z.object({ id: positiveId }),
    pull_request: z.object({ number: positiveId }),
  }),
  status: eventScope.extend({
    sha: z.string().regex(/^[a-f0-9]{40}$/i),
    context: z.string().min(1).max(256),
    state: z.enum(["pending", "success", "failure", "error"]),
  }),
};

/** Persist invalidation identity only. Provider payloads never become browser stream data. */
export function createPrMonitorVerifiedEvents(
  record: (event: WebhookDeliveryRecord) => Promise<boolean>,
): VerifiedGitHubWebhookEventHandlerPort {
  return {
    async handleVerifiedEvent(event) {
      if (!isGitHubObservationWebhookEvent(event.eventName))
        return { status: "ignored" };
      const parsed = familySchemas[event.eventName].safeParse(event.payload);
      if (!parsed.success) return { status: "invalid" };
      const value = parsed.data;
      const processed = await record({
        deliveryId: event.deliveryId,
        eventName: event.eventName,
        action: value.action ?? event.eventName,
        installationId: String(value.installation.id),
        payloadHash: event.payloadHash,
        normalizedEvent: {
          type: githubObservationWebhookRecordType,
          version: githubObservationWebhookRecordVersion,
          installationId: String(value.installation.id),
          repositoryId: String(value.repository.id),
        },
      });
      return { status: "processed", processed };
    },
  };
}
