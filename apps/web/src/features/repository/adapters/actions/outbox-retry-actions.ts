"use server";

import { recordAuditEvent } from "@reviewrouter/features-audit-log";
import { PrismaAuditLogRepository } from "@reviewrouter/features-audit-log/composition";
import {
  PrismaOutboxEventRepository,
  retryDeadLetterOutboxEvent,
} from "@reviewrouter/features-outbox";
import { PostgresLeaseLock } from "@reviewrouter/platform-locks";
import { assertDashboardMutationAllowed } from "../../../workspace-access/adapters/server/dashboard-mutations";
import { createDashboardRateLimitPolicy } from "../../../dashboard-mutations/adapters/server/dashboard-rate-limits";
import { assertDashboardEntitlement } from "../server/dashboard-repository-guards";
import { getPrisma } from "../../../../platform/database/prisma";
import { readFormString } from "../../../dashboard-mutations/application/dashboard-action-form-readers";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/application/dashboard-error-codes";
import {
  revalidateDashboard,
  redirectWithParams,
} from "../../../dashboard-navigation/adapters/server/dashboard-mutation-navigation";

export async function retryOutboxEventAction(
  formData: FormData,
): Promise<never> {
  const params = await retryOutboxEventMutation(formData);

  revalidateDashboard();
  redirectWithParams(params);
}

export async function retryOutboxEventClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await retryOutboxEventMutation(formData);

  return { params };
}

async function retryOutboxEventMutation(
  formData: FormData,
): Promise<Record<string, string>> {
  const prisma = getPrisma();
  const workspaceId = readFormString(formData, "workspaceId");
  const eventId = readFormString(formData, "eventId");
  let params: Record<string, string>;

  try {
    const actor = await assertDashboardMutationAllowed(workspaceId);
    await assertDashboardEntitlement({
      prisma,
      workspaceId,
      actor: actor.actor,
      feature: "repository_dashboard",
    });
    await createDashboardRateLimitPolicy(prisma).assertOutboxRetryAllowed({
      workspaceId,
      eventId,
    });
    const outbox = new PrismaOutboxEventRepository(prisma);
    const result = await new PostgresLeaseLock(prisma).withLock(
      `outbox:${eventId}:retry`,
      30_000,
      async () =>
        retryDeadLetterOutboxEvent(
          { workspaceId, eventId },
          { outbox, clock: { now: () => new Date() } },
        ),
    );

    await recordAuditEvent(
      {
        workspaceId,
        actor: actor.actor,
        action: "outbox.retry_requested",
        targetType: "outbox_event",
        targetId: eventId,
        metadata: { result },
      },
      { auditLog: new PrismaAuditLogRepository(prisma) },
    );

    params = {
      notice:
        result.status === "queued"
          ? "outbox_retry_queued"
          : `outbox_retry_${result.status}`,
    };
  } catch (error) {
    params = { error: safeDashboardErrorCode(error) };
  }

  return params;
}
