import type { PrismaClient, Prisma } from "@prisma/client";
import { acquireReviewSchedulingGuard } from "@reviewrouter/platform-db";
import { sanitizeAuditMetadata } from "@reviewrouter/features-audit-log";

/** Product pause changes admission only. Never mutate selection, authority,
 * existing authorizations, publication permits or provider configuration.
 */
export class PrismaReviewSchedulingSettings {
  constructor(private readonly prisma: PrismaClient) {}

  async save(input: {
    readonly workspaceId: string;
    readonly repositoryId?: string;
    readonly paused: boolean;
    readonly expectedVersion?: number;
    readonly expectedRepositoryUpdatedAt?: Date;
    readonly actor: string;
    readonly auditMetadata: Readonly<Record<string, unknown>>;
  }): Promise<bigint> {
    return this.prisma.$transaction(async (tx) => {
      await acquireReviewSchedulingGuard(tx, input.workspaceId, "write");
      const workspace = await tx.workspace.findUnique({
        where: { id: input.workspaceId },
        select: { deletionState: true },
      });
      if (workspace?.deletionState !== "active")
        throw new Error("workspace_not_found");
      if (input.repositoryId) {
        const repository = await tx.repositoryConnection.findFirst({
          where: { id: input.repositoryId, workspaceId: input.workspaceId },
          select: { id: true, updatedAt: true },
        });
        if (!repository) throw new Error("repository_not_found");
        if (
          input.expectedRepositoryUpdatedAt &&
          repository.updatedAt.getTime() !==
            input.expectedRepositoryUpdatedAt.getTime()
        )
          throw new Error("dashboard_action_stale");
      }
      const current = await tx.reviewSchedulingPause.findUnique({
        where: {
          workspaceId_scopeKey: {
            workspaceId: input.workspaceId,
            scopeKey: input.repositoryId
              ? `repo:${input.repositoryId}`
              : "workspace",
          },
        },
        select: { revision: true },
      });
      if (
        input.expectedVersion !== undefined &&
        (current?.revision ?? 0n) !== BigInt(input.expectedVersion)
      )
        throw new Error("dashboard_action_stale");
      const changed = await tx.reviewSchedulingPause.updateMany({
        where: { workspaceId: input.workspaceId, scopeKey: "workspace" },
        data: {
          revision: { increment: 1 },
          ...(!input.repositoryId ? { paused: input.paused } : {}),
        },
      });
      if (changed.count !== 1)
        throw new Error("review_scheduling_state_incomplete");
      if (input.repositoryId) {
        const scopeKey = `repo:${input.repositoryId}`;
        await tx.reviewSchedulingPause.upsert({
          where: {
            workspaceId_scopeKey: { workspaceId: input.workspaceId, scopeKey },
          },
          create: {
            workspaceId: input.workspaceId,
            scopeKey,
            repositoryConnectionId: input.repositoryId,
            paused: input.paused,
            revision: 1n,
          },
          update: { paused: input.paused, revision: { increment: 1 } },
        });
      }
      await tx.auditEvent.create({
        data: {
          workspaceId: input.workspaceId,
          actor: input.actor,
          action: input.repositoryId
            ? "repository.review_pause_saved"
            : "workspace.review_pause_saved",
          targetType: input.repositoryId ? "repository" : "workspace",
          targetId: input.repositoryId ?? input.workspaceId,
          metadata: sanitizeAuditMetadata({
            ...input.auditMetadata,
            reviewsPaused: input.paused,
          }) as Prisma.InputJsonObject,
        },
      });
      return (current?.revision ?? 0n) + 1n;
    });
  }
}
