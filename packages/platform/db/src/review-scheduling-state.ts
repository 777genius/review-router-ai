import type { Prisma } from "@prisma/client";

/** Shared readers do not serialize admissions; pause writes take the exclusive
 * counterpart. Keep this transaction open through the durable admission write.
 */
export async function acquireReviewSchedulingGuard(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  mode: "read" | "write",
): Promise<void> {
  const key = `review-scheduling:${workspaceId}`;
  if (mode === "write") {
    await tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  } else {
    await tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`;
  }
}

export async function readReviewSchedulingState(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  repositoryId: string,
): Promise<{ workspacePaused: boolean; repositoryPaused: boolean } | null> {
  const repository = await tx.repositoryConnection.findFirst({
    where: { id: repositoryId, workspaceId },
    select: { id: true },
  });
  if (!repository) return null;
  // Workspace creation seeds a sentinel. Every policy write increments its
  // revision, including first repository overrides. FOR SHARE rejects stale
  // repeatable/serializable snapshots after guard waits. Never lazily INSERT:
  // parent FK locks here would invert existing runtime admission lock order.
  const repositoryScope = `repo:${repositoryId}`;
  const rows = await tx.$queryRaw<Array<{ scopeKey: string; paused: boolean }>>`
    SELECT "scopeKey", "paused" FROM "ReviewSchedulingPause"
    WHERE "workspaceId" = ${workspaceId} AND "scopeKey" IN ('workspace', ${repositoryScope})
    ORDER BY "scopeKey" FOR SHARE
  `;
  const workspace = rows.find((row) => row.scopeKey === "workspace");
  const local = rows.find((row) => row.scopeKey === repositoryScope);
  if (!workspace) throw new Error("review_scheduling_state_incomplete");
  return {
    workspacePaused: workspace.paused,
    repositoryPaused: local?.paused === true,
  };
}
