import type { Prisma } from "@prisma/client";
import {
  GitHubConnectionFailure,
  isCentralConsentSessionId,
  requireLiveGitHubConnectionActor,
  type GitHubConnectionActor,
} from "../../domain/github-connection";
import { accountWhere, lockAccount } from "./central-session-records";
import { lifecycleAllowsLocalSession } from "./central-lifecycle-records";
import {
  assertConsentSessionOpen,
  consentDigest,
} from "./github-connection-records";

/**
 * This is a local denial gate, not a replacement for the caller's live proof.
 * Account -> consent -> session ordering serializes lifecycle receipt/closure
 * and local logout before later external-identity/User/intent locks.
 */
export async function lockGitHubConsentActor(
  tx: Prisma.TransactionClient,
  actor: GitHubConnectionActor,
): Promise<Date | null> {
  requireLiveGitHubConnectionActor(actor);
  if (!isCentralConsentSessionId(actor.sessionId)) {
    await assertConsentSessionOpen(tx, consentDigest(actor.sessionId));
    return null;
  }
  const reference = await tx.authSession.findUnique({
    where: { id: actor.sessionId },
    select: { userId: true, bindingId: true, binding: true },
  });
  if (reference === null || reference.userId !== actor.userId)
    throw new GitHubConnectionFailure("sign-in-required");
  await lockAccount(tx, reference.binding);
  await assertConsentSessionOpen(tx, consentDigest(actor.sessionId));
  await tx.$queryRaw`
    SELECT id FROM "AuthSession" WHERE id = ${actor.sessionId} FOR UPDATE
  `;
  const row = await tx.authSession.findUnique({
    where: { id: actor.sessionId },
    include: { binding: { include: { user: true } } },
  });
  if (
    row === null ||
    row.userId !== actor.userId ||
    row.bindingId !== reference.bindingId ||
    row.revokedAt !== null ||
    row.binding.closedAt !== null ||
    row.issuedBindingRevision !== row.binding.bindingRevision ||
    row.issuedSecurityEpoch !== row.binding.observedSecurityEpoch ||
    row.issuedAttachmentGeneration !== row.binding.observedAttachmentGeneration
  )
    throw new GitHubConnectionFailure("sign-in-required");
  const where = accountWhere(row.binding);
  const floor = await tx.centralLifecycleFloor.findUnique({ where });
  const fence = await tx.centralClosedAccountFence.findUnique({ where });
  // The retained floor owns this local consumer association. Its counters and
  // denial state can restrict the already admitted principal, never renew it.
  if (
    fence !== null ||
    floor === null ||
    !lifecycleAllowsLocalSession(floor, floor.consumerId, row)
  )
    throw new GitHubConnectionFailure("sign-in-required");
  return new Date(row.expiresAt.getTime());
}

export function assertGitHubConsentDeadline(
  actor: GitHubConnectionActor,
  deadline: Date | null,
  now: Date,
): void {
  requireLiveGitHubConnectionActor(actor);
  if (deadline !== null && deadline <= now)
    throw new GitHubConnectionFailure("sign-in-required");
}
