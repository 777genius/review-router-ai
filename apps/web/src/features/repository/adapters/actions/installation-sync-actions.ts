"use server";

import { revalidatePath } from "next/cache";
import { recordAuditEvent } from "@reviewrouter/features-audit-log";
import { PrismaAuditLogRepository } from "@reviewrouter/features-audit-log/composition";
import { OutboxInstallationSyncRequester } from "@reviewrouter/features-github-installations";
import { PrismaOutboxEventRepository } from "@reviewrouter/features-outbox";
import { PostgresLeaseLock } from "@reviewrouter/platform-locks";
import { assertDashboardMutationAllowed } from "../../../workspace-access/adapters/server/dashboard-mutations";
import { createDashboardRateLimitPolicy } from "../../../dashboard-mutations/adapters/server/dashboard-rate-limits";
import { assertDashboardEntitlement } from "../server/dashboard-repository-guards";
import { getPrisma } from "../../../../platform/database/prisma";
import { readFormString } from "../../../dashboard-mutations/application/dashboard-action-form-readers";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/application/dashboard-error-codes";
import {
  revalidateDashboard,
  redirectAfterMutation,
} from "../../../dashboard-navigation/adapters/server/dashboard-mutation-navigation";

export async function requestInstallationSyncAction(
  formData: FormData,
): Promise<never> {
  const params = await requestInstallationSyncMutation(formData);

  revalidateDashboard();
  revalidatePath("/setup");
  redirectAfterMutation(formData, params);
}

export async function requestInstallationSyncClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await requestInstallationSyncMutation(formData);

  return { params };
}

async function requestInstallationSyncMutation(
  formData: FormData,
): Promise<Record<string, string>> {
  const prisma = getPrisma();
  const githubInstallationId = readFormString(formData, "githubInstallationId");
  const workspaceId = readFormString(formData, "workspaceId");
  let params: Record<string, string>;

  try {
    const installation = await prisma.gitHubInstallation.findUnique({
      where: { githubInstallationId: BigInt(githubInstallationId) },
      select: { workspaceId: true, accountLogin: true },
    });
    if (!installation || installation.workspaceId !== workspaceId) {
      throw new Error("installation_not_found");
    }

    const actor = await assertDashboardMutationAllowed(workspaceId);
    await assertDashboardEntitlement({
      prisma,
      workspaceId,
      actor: actor.actor,
      feature: "repository_dashboard",
    });
    await createDashboardRateLimitPolicy(prisma).assertInstallationSyncAllowed({
      workspaceId,
      githubInstallationId,
    });
    const clockNow = new Date();
    const deliveryBucket = Math.floor(clockNow.getTime() / 60_000);

    const result = await new PostgresLeaseLock(prisma).withLock(
      `installation:${githubInstallationId}:sync-request`,
      30_000,
      async () => {
        const syncRequester = new OutboxInstallationSyncRequester(
          new PrismaOutboxEventRepository(prisma),
        );
        return syncRequester.requestInstallationSync({
          githubInstallationId,
          deliveryId: `dashboard-${githubInstallationId}-${deliveryBucket}`,
          reason: "manual_dashboard_sync",
          occurredAt: clockNow,
        });
      },
    );

    await recordAuditEvent(
      {
        workspaceId,
        actor: actor.actor,
        action: "installation.sync_requested",
        targetType: "github_installation",
        targetId: githubInstallationId,
        metadata: {
          source: "dashboard",
          created: result.created,
          accountLogin: installation.accountLogin,
        },
      },
      { auditLog: new PrismaAuditLogRepository(prisma) },
    );

    params = {
      notice: result.created ? "sync_requested" : "sync_already_requested",
      workspace: workspaceId,
      section: "repositories",
    };
  } catch (error) {
    params = {
      error: safeDashboardErrorCode(error),
      workspace: workspaceId,
      section: "repositories",
    };
  }

  return params;
}
