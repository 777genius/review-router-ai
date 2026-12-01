import {
  AccountEligibility,
  AccountLifecycleEventKind,
  type AccountLifecycleEvent,
  type AccountStatusEvidence,
} from "@agent-teams/identity-contracts";
import type { Timestamp } from "@bufbuild/protobuf/wkt";
import {
  CentralLifecycleFailure,
  copyCentralLifecycleEvent,
  copyCentralLifecycleStatus,
  type CentralLifecycleEvent as LocalLifecycleEvent,
  type CentralLifecycleStatus,
} from "@reviewrouter/features-auth/central-session";
import { authorityId, consumerId, incarnation } from "./config.ts";

export const lifecycleScope = Object.freeze({
  authorityId,
  authorityIncarnation: incarnation,
  consumerId,
});
export const lifecycleWorkloadClientId = "review-router-r5-workload";
export const lifecycleStream = "REVIEWROUTER_IDENTITY_TEST";
export const lifecycleDurable = "reviewrouter_identity_test";
export const lifecycleSubject = "identity.lifecycle.v1." + consumerId;
export const lifecycleConsumerInbox = "_INBOX.identity.consumer." + consumerId;

function timestamp(value: Timestamp | undefined): Date {
  if (
    value === undefined ||
    value.seconds < 0n ||
    !Number.isInteger(value.nanos) ||
    value.nanos < 0 ||
    value.nanos >= 1_000_000_000 ||
    value.nanos % 1_000_000 !== 0
  )
    throw new CentralLifecycleFailure("invalid-evidence");
  const milliseconds = value.seconds * 1_000n + BigInt(value.nanos / 1_000_000);
  if (milliseconds > 253_402_300_799_999n)
    throw new CentralLifecycleFailure("invalid-evidence");
  return new Date(Number(milliseconds));
}

/** Only the public pinned protobuf contract crosses this disposable TEST transport. */
export function decodeLifecycleEvent(
  value: AccountLifecycleEvent,
): LocalLifecycleEvent {
  const kind =
    value.kind === AccountLifecycleEventKind.ATTACHED
      ? "attached"
      : value.kind === AccountLifecycleEventKind.ELIGIBILITY_CHANGED
        ? "eligibility-changed"
        : undefined;
  if (
    value.account === undefined ||
    value.account.authorityIncarnation !== incarnation ||
    value.consumerId !== consumerId ||
    value.contractName !== "identity.account.lifecycle" ||
    value.contractVersion !== 1 ||
    kind === undefined
  )
    throw new CentralLifecycleFailure("invalid-evidence");
  return copyCentralLifecycleEvent({
    ...lifecycleScope,
    accountId: value.account.accountId,
    contractName: "identity.account.lifecycle",
    contractVersion: 1,
    eventId: value.eventId,
    kind,
    accountRevision: value.accountRevision,
    securityEpoch: value.securityEpoch,
    attachmentGeneration: value.attachmentGeneration,
    occurredAt: timestamp(value.occurredAt),
  });
}

export function decodeLifecycleStatus(
  value: AccountStatusEvidence,
): CentralLifecycleStatus {
  const eligibility =
    value.eligibility === AccountEligibility.ACTIVE
      ? "active"
      : value.eligibility === AccountEligibility.SUSPENDED
        ? "suspended"
        : value.eligibility === AccountEligibility.CLOSED
          ? "closed"
          : undefined;
  if (
    value.account === undefined ||
    value.account.authorityIncarnation !== incarnation ||
    value.consumerId !== consumerId ||
    eligibility === undefined
  )
    throw new CentralLifecycleFailure("invalid-evidence");
  return copyCentralLifecycleStatus({
    ...lifecycleScope,
    accountId: value.account.accountId,
    eligibility,
    accountRevision: value.accountRevision,
    securityEpoch: value.securityEpoch,
    attachmentGeneration: value.attachmentGeneration,
    authenticationCutoff: timestamp(value.authenticationCutoff),
    reattachmentCutoff: timestamp(value.reattachmentCutoff),
    observedAt: timestamp(value.observedAt),
    validUntil: timestamp(value.validUntil),
  });
}
