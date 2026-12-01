import type {
  CentralLifecycleFloor,
  CentralLifecycleInbox,
} from "@prisma/client";
import {
  CentralLifecycleFailure,
  compareCentralLifecycleCounters,
  type CentralLifecycleEvent,
  type CentralLifecycleStatus,
} from "../../domain/central-lifecycle";

/** Event-ID reuse must match every retained public envelope field, including account and consumer. */
export function assertSameLifecycleEvent(
  row: CentralLifecycleInbox,
  event: CentralLifecycleEvent,
): void {
  const fields = [
    "authorityId",
    "authorityIncarnation",
    "accountId",
    "consumerId",
    "contractName",
    "contractVersion",
    "eventId",
    "kind",
    "accountRevision",
    "securityEpoch",
    "attachmentGeneration",
  ] as const;
  if (
    fields.some((key) => row[key] !== event[key]) ||
    row.occurredAt.getTime() !== event.occurredAt.getTime()
  )
    throw new CentralLifecycleFailure("event-conflict");
}

/** A delayed response is checked against the latest locked floor, never its earlier delivery snapshot. */
export function assertReconciledLifecycleStatus(
  floor: CentralLifecycleFloor,
  status: CentralLifecycleStatus,
): void {
  if (compareCentralLifecycleCounters(status, floor) < 0) {
    throw new CentralLifecycleFailure("stale-status");
  }
  if (
    (floor.appliedAccountRevision === status.accountRevision &&
      floor.eligibility !== status.eligibility) ||
    (floor.eligibility === "closed" && status.eligibility !== "closed")
  )
    throw new CentralLifecycleFailure("counter-conflict");
  if (
    floor.statusAccountRevision !== null &&
    (status.accountRevision < floor.statusAccountRevision ||
      floor.authenticationCutoff === null ||
      floor.reattachmentCutoff === null ||
      floor.statusObservedAt === null ||
      status.authenticationCutoff < floor.authenticationCutoff ||
      status.reattachmentCutoff < floor.reattachmentCutoff ||
      status.observedAt < floor.statusObservedAt ||
      (status.accountRevision === floor.statusAccountRevision &&
        (status.authenticationCutoff.getTime() !==
          floor.authenticationCutoff.getTime() ||
          status.reattachmentCutoff.getTime() !==
            floor.reattachmentCutoff.getTime())))
  )
    throw new CentralLifecycleFailure("stale-status");
}
