import { randomBytes } from "node:crypto";
import {
  claimVerifiedFencedWebhookDelivery,
  failWebhookFencedDelivery,
  runWebhookFencedDatabaseEffect,
  type VerifiedGitHubAppWebhook,
  type WebhookDeliveryRecord,
} from "@reviewrouter/features-github-installations";
import type { PrismaClient } from "@reviewrouter/platform-db";

/** Observations commit through the same verified delivery owner as other App events. */
export async function recordPrMonitorFencedEvent(
  prisma: PrismaClient,
  verification: VerifiedGitHubAppWebhook,
  record: WebhookDeliveryRecord,
): Promise<boolean> {
  const acquisition = await claimVerifiedFencedWebhookDelivery(
    prisma,
    verification,
    record,
    randomBytes(32).toString("hex"),
    30_000,
  );
  if (acquisition.kind === "processed") return false;
  try {
    return await runWebhookFencedDatabaseEffect(
      prisma,
      acquisition.claim,
      async (transaction) => {
        await transaction.gitHubWebhookDelivery.update({
          where: { deliveryId: record.deliveryId },
          data: {
            status: "processed",
            processedAt: new Date(),
            errorSummary: null,
          },
        });
        return true;
      },
      "processed",
    );
  } catch (error) {
    try {
      await failWebhookFencedDelivery(
        prisma,
        acquisition.claim,
        "pr_monitor_delivery_failed",
      );
    } catch {
      // Preserve the original failure and durable claim when its outcome is unknown.
    }
    throw error;
  }
}
