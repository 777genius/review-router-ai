import {
  AccountEligibility,
  AccountLifecycleEventKind,
  type AccountLifecycleEvent,
  type AccountStatusEvidence,
  type ClosureParticipantReference,
} from "@agent-teams/identity-contracts";
import type { Timestamp } from "@bufbuild/protobuf/wkt";
import {
  copyCentralClosure,
  copyCentralLifecycleEvent,
  copyCentralLifecycleStatus,
  type CentralClosureReference,
} from "@reviewrouter/features-auth/central-session";
import {
  IdentityIntegrationFailure,
  type IdentityScope,
} from "./configuration.ts";

export const accountIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export function wireDate(value: Timestamp | undefined): Date {
  if (
    value === undefined ||
    value.seconds < 0n ||
    !Number.isInteger(value.nanos) ||
    value.nanos < 0 ||
    value.nanos >= 1_000_000_000 ||
    value.nanos % 1_000_000 !== 0
  )
    throw new IdentityIntegrationFailure("invalid-evidence");
  const milliseconds = value.seconds * 1_000n + BigInt(value.nanos / 1_000_000);
  if (milliseconds > 253_402_300_799_999n)
    throw new IdentityIntegrationFailure("invalid-evidence");
  return new Date(Number(milliseconds));
}

export function decodeStatus(
  value: AccountStatusEvidence,
  scope: IdentityScope,
) {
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
    !accountIdPattern.test(value.account.accountId) ||
    value.account.authorityIncarnation !== scope.authorityIncarnation ||
    value.consumerId !== scope.consumerId ||
    eligibility === undefined
  )
    throw new IdentityIntegrationFailure("invalid-evidence");
  return copyCentralLifecycleStatus({
    ...scope,
    accountId: value.account.accountId,
    eligibility,
    accountRevision: value.accountRevision,
    securityEpoch: value.securityEpoch,
    attachmentGeneration: value.attachmentGeneration,
    authenticationCutoff: wireDate(value.authenticationCutoff),
    reattachmentCutoff: wireDate(value.reattachmentCutoff),
    observedAt: wireDate(value.observedAt),
    validUntil: wireDate(value.validUntil),
  });
}

export function decodeEvent(
  value: AccountLifecycleEvent,
  scope: IdentityScope,
) {
  const kind =
    value.kind === AccountLifecycleEventKind.ATTACHED
      ? "attached"
      : value.kind === AccountLifecycleEventKind.ELIGIBILITY_CHANGED
        ? "eligibility-changed"
        : undefined;
  if (
    value.account === undefined ||
    value.account.authorityIncarnation !== scope.authorityIncarnation ||
    value.consumerId !== scope.consumerId ||
    value.contractName !== "identity.account.lifecycle" ||
    value.contractVersion !== 1 ||
    kind === undefined
  )
    throw new IdentityIntegrationFailure("invalid-evidence");
  return copyCentralLifecycleEvent({
    ...scope,
    accountId: value.account.accountId,
    contractName: "identity.account.lifecycle",
    contractVersion: 1,
    eventId: value.eventId,
    kind,
    accountRevision: value.accountRevision,
    securityEpoch: value.securityEpoch,
    attachmentGeneration: value.attachmentGeneration,
    occurredAt: wireDate(value.occurredAt),
  });
}

export function decodeClosure(
  value: ClosureParticipantReference,
  scope: IdentityScope,
): CentralClosureReference {
  if (
    value.account === undefined ||
    !accountIdPattern.test(value.account.accountId) ||
    value.account.authorityIncarnation !== scope.authorityIncarnation
  )
    throw new IdentityIntegrationFailure("invalid-evidence");
  return copyCentralClosure({
    authorityId: scope.authorityId,
    authorityIncarnation: scope.authorityIncarnation,
    accountId: value.account.accountId,
    closureRevision: value.closureRevision,
    participantGeneration: value.participantGeneration,
    manifestVersion: value.manifestVersion,
  });
}

export function encodeClosure(
  value: CentralClosureReference,
  scope: IdentityScope,
) {
  const reference = copyCentralClosure(value);
  if (
    reference.authorityId !== scope.authorityId ||
    reference.authorityIncarnation !== scope.authorityIncarnation ||
    !accountIdPattern.test(reference.accountId)
  )
    throw new IdentityIntegrationFailure("invalid-evidence");
  return {
    account: {
      accountId: reference.accountId,
      authorityIncarnation: reference.authorityIncarnation,
    },
    closureRevision: reference.closureRevision,
    participantGeneration: reference.participantGeneration,
    manifestVersion: reference.manifestVersion,
  };
}
