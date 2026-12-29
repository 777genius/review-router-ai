import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  parseReviewGatewayDispatchClaimV3,
  reviewGatewayDispatchV3IdPrefix,
  reviewGatewayDispatchV3Preimage,
  parseReviewGatewayDispatchClaimV4,
  reviewGatewayDispatchV4IdPrefix,
  reviewGatewayDispatchV4Preimage,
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

function identityV4(input: unknown) {
  const claim = parseReviewGatewayDispatchClaimV4(input);
  const preimage = reviewGatewayDispatchV4Preimage(claim);
  const prefix = "rr.gateway-dispatch.v4\0";
  if (!preimage.startsWith(prefix)) throw new Error("gateway_v4_fence_invalid");
  return {
    claim,
    canonical: preimage.slice(prefix.length),
    dispatchId: `${reviewGatewayDispatchV4IdPrefix}${createHash("sha256").update(preimage).digest("hex")}`,
  };
}

/** Called within the same locked admission transaction as the real budget
 * reservation. A restored row cannot authorize another outbound request. */
export async function reserveReviewGatewayV3ForwardFence(
  tx: Prisma.TransactionClient,
  input: unknown,
): Promise<"created" | "restored"> {
  return reserve(tx, identity(input));
}

/** V4 records both immutable wire hashes; all admission and budget checks
 * remain mandatory in this transaction, before this function is called. */
export async function reserveReviewGatewayV4ForwardFence(
  tx: Prisma.TransactionClient,
  input: unknown,
): Promise<"created" | "restored"> {
  return reserve(tx, identityV4(input));
}

/** Internal readback under the same authenticated admission transaction.
 * A forward marker proves only that an effect may have started. */
export async function readReviewGatewayV4ForwardFence(
  tx: Prisma.TransactionClient,
  input: unknown,
): Promise<"absent" | "reserved" | "effect_unknown"> {
  const { claim, canonical, dispatchId } = identityV4(input);
  const rows = await tx.$queryRaw<
    readonly { dispatchId: string; claimCanonicalJson: string; state: string }[]
  >`
    SELECT "dispatchId", "claimCanonicalJson", "state" FROM "ReviewGatewayV3ForwardFence"
    WHERE "executionId" = ${claim.executionId} AND "workSlotId" = ${claim.workSlotId}
      AND "attemptOrdinal" = ${claim.attemptOrdinal} AND "requestOrdinal" = ${claim.requestOrdinal}
    FOR SHARE`;
  if (rows.length === 0) return "absent";
  const row = rows[0]!;
  if (
    rows.length !== 1 ||
    row.dispatchId !== dispatchId ||
    row.claimCanonicalJson !== canonical
  )
    throw new Error("gateway_v3_fence_conflict");
  if (row.state === "reserved") return "reserved";
  if (row.state === "forward_started") return "effect_unknown";
  throw new Error("gateway_v4_fence_invalid");
}

async function reserve(
  tx: Prisma.TransactionClient,
  value: ReturnType<typeof identity> | ReturnType<typeof identityV4>,
): Promise<"created" | "restored"> {
  const { claim, canonical, dispatchId } = value;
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
  return markStarted(tx, identity(input));
}

/** V4 one-shot marker: success is usable only after transaction commit. */
export async function markReviewGatewayV4ForwardStarted(
  tx: Prisma.TransactionClient,
  input: unknown,
): Promise<boolean> {
  return markStarted(tx, identityV4(input));
}

async function markStarted(
  tx: Prisma.TransactionClient,
  value: ReturnType<typeof identity> | ReturnType<typeof identityV4>,
): Promise<boolean> {
  const { claim, canonical, dispatchId } = value;
  const changed = await tx.$queryRaw<readonly { dispatchId: string }[]>`
    UPDATE "ReviewGatewayV3ForwardFence" SET "state" = 'forward_started', "forwardStartedAt" = clock_timestamp()
    WHERE "authorizationId" = ${claim.authorizationId} AND "executionId" = ${claim.executionId}
      AND "workSlotId" = ${claim.workSlotId} AND "attemptOrdinal" = ${claim.attemptOrdinal}
      AND "requestOrdinal" = ${claim.requestOrdinal} AND "dispatchId" = ${dispatchId}
      AND "claimCanonicalJson" = ${canonical} AND "state" = 'reserved'
    RETURNING "dispatchId"`;
  return changed.length === 1;
}
