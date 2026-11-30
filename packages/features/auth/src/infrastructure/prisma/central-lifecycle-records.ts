import type { CentralLifecycleFloor } from "@prisma/client";
import {
  CentralSessionFailure,
  type CentralAdmissionFacts,
} from "../../domain/central-session";
import {
  accountWhere,
  type PrismaCentralSessionTransaction,
  type SessionRecord,
} from "./central-session-records";

export function assertLifecycleConsumer(
  floor: CentralLifecycleFloor | null,
  consumerId: string,
): void {
  if (floor !== null && floor.consumerId !== consumerId) {
    throw new CentralSessionFailure("consumer-scope-conflict");
  }
}

/** A fresh human admission may advance ordering, but never bypass known denial or a cutoff. */
export function assertAdmissionFloor(
  floor: CentralLifecycleFloor | null,
  consumerId: string,
  admission: CentralAdmissionFacts,
): void {
  assertLifecycleConsumer(floor, consumerId);
  if (floor === null) return;
  if (floor.eligibility === "closed")
    throw new CentralSessionFailure("repair-required");
  // A delivery's pending denial is discharged only by authenticated status apply.
  // A positive human proof must not silently complete the inbox's reconciliation.
  if (
    floor.appliedAccountRevision !== floor.accountRevision ||
    floor.eligibility !== "active"
  )
    throw new CentralSessionFailure("stale-admission");
  const direction =
    admission.accountRevision === floor.accountRevision
      ? 0
      : admission.accountRevision > floor.accountRevision
        ? 1
        : -1;
  if (
    direction < 0 ||
    admission.securityEpoch < floor.securityEpoch ||
    admission.attachmentGeneration < floor.attachmentGeneration ||
    (direction === 0 &&
      (admission.securityEpoch !== floor.securityEpoch ||
        admission.attachmentGeneration !== floor.attachmentGeneration)) ||
    (floor.authenticationCutoff !== null &&
      admission.authenticatedAt <= floor.authenticationCutoff) ||
    (floor.reattachmentCutoff !== null &&
      admission.authenticatedAt <= floor.reattachmentCutoff)
  )
    throw new CentralSessionFailure("stale-admission");
}

/**
 * Called only under the existing account lock after verified admission and ownership checks.
 * No observed-at deadline or status lease is invented; old authenticated cutoffs remain stored.
 */
export async function recordAdmissionFloor(
  transaction: PrismaCentralSessionTransaction,
  consumerId: string,
  admission: CentralAdmissionFacts,
  now: Date,
): Promise<void> {
  const where = accountWhere(admission);
  const floor = await transaction.centralLifecycleFloor.findUnique({ where });
  assertAdmissionFloor(floor, consumerId, admission);
  const counters = {
    accountRevision: admission.accountRevision,
    securityEpoch: admission.securityEpoch,
    attachmentGeneration: admission.attachmentGeneration,
  };
  if (floor === null) {
    await transaction.centralLifecycleFloor.create({
      data: {
        ...where.authorityId_authorityIncarnation_accountId,
        consumerId,
        ...counters,
        appliedAccountRevision: admission.accountRevision,
        eligibility: "active",
        createdAt: now,
        factsRecordedAt: now,
      },
    });
  } else if (
    admission.accountRevision !== floor.accountRevision ||
    floor.appliedAccountRevision !== admission.accountRevision
  ) {
    await transaction.centralLifecycleFloor.update({
      where,
      data: {
        ...counters,
        appliedAccountRevision: admission.accountRevision,
        eligibility: "active",
        factsRecordedAt: now,
      },
    });
  }
}

/** Plain reads retain no cross-owner lock and never reconstruct a process-local proof. */
export function lifecycleAllowsLocalSession(
  floor: CentralLifecycleFloor | null,
  consumerId: string,
  row: SessionRecord,
): boolean {
  assertLifecycleConsumer(floor, consumerId);
  return (
    floor !== null &&
    floor.eligibility === "active" &&
    floor.appliedAccountRevision === floor.accountRevision &&
    row.binding.observedAccountRevision === floor.accountRevision &&
    row.binding.observedSecurityEpoch === floor.securityEpoch &&
    row.binding.observedAttachmentGeneration === floor.attachmentGeneration &&
    row.issuedAccountRevision <= floor.accountRevision &&
    row.issuedSecurityEpoch === floor.securityEpoch &&
    row.issuedAttachmentGeneration === floor.attachmentGeneration &&
    (floor.authenticationCutoff === null ||
      row.authenticatedAt > floor.authenticationCutoff) &&
    (floor.reattachmentCutoff === null ||
      row.authenticatedAt > floor.reattachmentCutoff)
  );
}
