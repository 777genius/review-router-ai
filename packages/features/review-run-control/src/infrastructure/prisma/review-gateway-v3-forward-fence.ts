import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  parseReviewGatewayDispatchClaimV3,
  reviewGatewayDispatchV3IdPrefix,
  reviewGatewayDispatchV3Preimage,
} from "@reviewrouter/shared";

/** A transaction-local one-shot fence, NOT an admission or budget check.
 * Before calling either function the caller must authenticate and validate the
 * current authorization, lease, selection, allocation, frozen plan, exact
 * bytes and limits under the same transaction and lock order. No caller may
 * dispatch on a result until the transaction has committed successfully.
 * This primitive is deliberately not wired into the disabled V6 relay.
 * The normal trusted-runtime retention path can cascade-delete the parent
 * authorization or slot. This is not a boundary against arbitrary SQL by a
 * runtime role or older ACL scripts that regrant direct DELETE. */
function identity(input: unknown) {
  const claim = parseReviewGatewayDispatchClaimV3(input);
  const preimage = reviewGatewayDispatchV3Preimage(claim);
  const prefix = "rr.gateway-dispatch.v3\0";
  if (!preimage.startsWith(prefix)) throw new Error("gateway_v3_fence_invalid");
  return {
    claim,
    canonical: preimage.slice(prefix.length),
    dispatchId: `${reviewGatewayDispatchV3IdPrefix}${createHash("sha256").update(preimage).digest("hex")}`,
  };
}

/** Called within the same locked admission transaction as the real budget
 * reservation. A restored row cannot authorize another outbound request. */
export async function reserveReviewGatewayV3ForwardFence(
  tx: Prisma.TransactionClient,
  input: unknown,
): Promise<"created" | "restored"> {
  const { claim, canonical, dispatchId } = identity(input);
  const inserted = await tx.$queryRaw<readonly { dispatchId: string }[]>`
    INSERT INTO "ReviewGatewayV3ForwardFence"
      ("authorizationId", "executionId", "workSlotId", "attemptOrdinal", "requestOrdinal", "dispatchId", "claimCanonicalJson")
    VALUES (${claim.authorizationId}, ${claim.executionId}, ${claim.workSlotId}, ${claim.attemptOrdinal}, ${claim.requestOrdinal}, ${dispatchId}, ${canonical})
    ON CONFLICT DO NOTHING RETURNING "dispatchId"`;
  if (inserted.length === 1) return "created";
  const existing = await tx.$queryRaw<
    readonly { dispatchId: string; claimCanonicalJson: string }[]
  >`
    SELECT "dispatchId", "claimCanonicalJson" FROM "ReviewGatewayV3ForwardFence"
    WHERE "executionId" = ${claim.executionId} AND "workSlotId" = ${claim.workSlotId}
      AND "attemptOrdinal" = ${claim.attemptOrdinal} AND "requestOrdinal" = ${claim.requestOrdinal}`;
  if (
    existing.length !== 1 ||
    existing[0]!.dispatchId !== dispatchId ||
    existing[0]!.claimCanonicalJson !== canonical
  )
    throw new Error("gateway_v3_fence_conflict");
  return "restored";
}

/** Only the transaction that changes the row may proceed, and only after its
 * commit. A crash, cancellation or retry after commit leaves forward_started;
 * it is unknown and never becomes permission to send again. */
export async function markReviewGatewayV3ForwardStarted(
  tx: Prisma.TransactionClient,
  input: unknown,
): Promise<boolean> {
  const { claim, canonical, dispatchId } = identity(input);
  const changed = await tx.$queryRaw<readonly { dispatchId: string }[]>`
    UPDATE "ReviewGatewayV3ForwardFence" SET "state" = 'forward_started', "forwardStartedAt" = clock_timestamp()
    WHERE "authorizationId" = ${claim.authorizationId} AND "executionId" = ${claim.executionId}
      AND "workSlotId" = ${claim.workSlotId} AND "attemptOrdinal" = ${claim.attemptOrdinal}
      AND "requestOrdinal" = ${claim.requestOrdinal} AND "dispatchId" = ${dispatchId}
      AND "claimCanonicalJson" = ${canonical} AND "state" = 'reserved'
    RETURNING "dispatchId"`;
  return changed.length === 1;
}
