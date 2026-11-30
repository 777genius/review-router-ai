import type { CentralAccountReference } from "./central-session";

/** Configuration identity is explicit; changing the consumer cannot select another floor. */
export interface CentralLifecycleScope {
  readonly authorityId: string;
  readonly authorityIncarnation: string;
  readonly consumerId: string;
}

export interface CentralLifecycleCounters {
  readonly accountRevision: bigint;
  readonly securityEpoch: bigint;
  readonly attachmentGeneration: bigint;
}

export type CentralLifecycleEligibility = "active" | "suspended" | "closed";

/** An immutable delivery fact supplies denial ordering, never admission or a lease. */
export interface CentralLifecycleEvent
  extends CentralAccountReference, CentralLifecycleCounters {
  readonly consumerId: string;
  readonly contractName: "identity.account.lifecycle";
  readonly contractVersion: 1;
  readonly eventId: string;
  readonly kind: "attached" | "eligibility-changed";
  readonly occurredAt: Date;
}

/** Authenticated status remains usable only through its original live observation guard. */
export interface CentralLifecycleStatus
  extends CentralAccountReference, CentralLifecycleCounters {
  readonly consumerId: string;
  readonly eligibility: CentralLifecycleEligibility;
  readonly authenticationCutoff: Date;
  readonly reattachmentCutoff: Date;
  readonly observedAt: Date;
  readonly validUntil: Date;
}

export type CentralLifecycleFailureReason =
  | "invalid-evidence"
  | "scope-conflict"
  | "event-conflict"
  | "counter-conflict"
  | "stale-status"
  | "expired-status"
  | "receipt-missing"
  | "terminal-conflict"
  | "delivery-incomplete";

export class CentralLifecycleFailure extends Error {
  constructor(readonly reason: CentralLifecycleFailureReason) {
    super("central-lifecycle:" + reason);
    this.name = "CentralLifecycleFailure";
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function identifier(value: string): void {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 128 ||
    value !== value.trim() ||
    value.includes("\0")
  ) {
    throw new CentralLifecycleFailure("invalid-evidence");
  }
}

/** Snapshot the required construction identity before a configuration object can change. */
export function copyCentralLifecycleConsumerId(value: string): string {
  identifier(value);
  return value;
}

function counter(value: bigint): void {
  if (
    typeof value !== "bigint" ||
    value <= 0n ||
    value > 9_223_372_036_854_775_807n
  ) {
    throw new CentralLifecycleFailure("invalid-evidence");
  }
}

/** Require the contract's millisecond timestamp range and clone caller-owned dates. */
function timestamp(value: Date, allowEpoch = false): Date {
  if (!(value instanceof Date))
    throw new CentralLifecycleFailure("invalid-evidence");
  const milliseconds = Date.prototype.getTime.call(value);
  if (
    !Number.isSafeInteger(milliseconds) ||
    milliseconds < (allowEpoch ? 0 : 1) ||
    milliseconds > 253_402_300_799_999
  )
    throw new CentralLifecycleFailure("invalid-evidence");
  return new Date(milliseconds);
}

export function copyCentralLifecycleScope(
  input: CentralLifecycleScope,
): CentralLifecycleScope {
  const { authorityId, authorityIncarnation, consumerId } = input;
  identifier(authorityId);
  identifier(authorityIncarnation);
  identifier(consumerId);
  return Object.freeze({ authorityId, authorityIncarnation, consumerId });
}

export function assertCentralLifecycleScope(
  scope: CentralLifecycleScope,
  input: CentralLifecycleScope,
): void {
  if (
    input.authorityId !== scope.authorityId ||
    input.authorityIncarnation !== scope.authorityIncarnation ||
    input.consumerId !== scope.consumerId
  )
    throw new CentralLifecycleFailure("scope-conflict");
}

/** Counters may skip recipient revisions, but they never disagree at one revision or regress. */
export function compareCentralLifecycleCounters(
  incoming: CentralLifecycleCounters,
  previous: CentralLifecycleCounters,
): -1 | 0 | 1 {
  for (const value of [
    incoming.accountRevision,
    incoming.securityEpoch,
    incoming.attachmentGeneration,
  ])
    counter(value);
  const direction =
    incoming.accountRevision === previous.accountRevision
      ? 0
      : incoming.accountRevision > previous.accountRevision
        ? 1
        : -1;
  if (
    (direction === 0 &&
      (incoming.securityEpoch !== previous.securityEpoch ||
        incoming.attachmentGeneration !== previous.attachmentGeneration)) ||
    (direction === 1 &&
      (incoming.securityEpoch < previous.securityEpoch ||
        incoming.attachmentGeneration < previous.attachmentGeneration)) ||
    (direction === -1 &&
      (incoming.securityEpoch > previous.securityEpoch ||
        incoming.attachmentGeneration > previous.attachmentGeneration))
  )
    throw new CentralLifecycleFailure("counter-conflict");
  return direction;
}

/** Read each caller-owned value once, then validate only the independent snapshot. */
export function copyCentralLifecycleEvent(
  input: CentralLifecycleEvent,
): CentralLifecycleEvent {
  const scope = copyCentralLifecycleScope(input);
  const {
    accountId,
    eventId,
    contractName,
    contractVersion,
    kind,
    accountRevision,
    securityEpoch,
    attachmentGeneration,
  } = input;
  const occurredAt = timestamp(input.occurredAt);
  const counters = { accountRevision, securityEpoch, attachmentGeneration };
  if (
    typeof accountId !== "string" ||
    typeof eventId !== "string" ||
    !uuid.test(accountId) ||
    !uuid.test(eventId) ||
    contractName !== "identity.account.lifecycle" ||
    contractVersion !== 1 ||
    (kind !== "attached" && kind !== "eligibility-changed")
  )
    throw new CentralLifecycleFailure("invalid-evidence");
  compareCentralLifecycleCounters(counters, counters);
  return Object.freeze({
    ...scope,
    accountId,
    contractName,
    contractVersion,
    eventId,
    kind,
    ...counters,
    occurredAt,
  });
}

/** Copy timestamps and scalar fields before any SQL lock or asynchronous boundary. */
export function copyCentralLifecycleStatus(
  input: CentralLifecycleStatus,
): CentralLifecycleStatus {
  const scope = copyCentralLifecycleScope(input);
  const {
    accountId,
    eligibility,
    accountRevision,
    securityEpoch,
    attachmentGeneration,
  } = input;
  const authenticationCutoff = timestamp(input.authenticationCutoff, true);
  const reattachmentCutoff = timestamp(input.reattachmentCutoff, true);
  const observedAt = timestamp(input.observedAt);
  const validUntil = timestamp(input.validUntil);
  const counters = { accountRevision, securityEpoch, attachmentGeneration };
  if (
    typeof accountId !== "string" ||
    !uuid.test(accountId) ||
    (eligibility !== "active" &&
      eligibility !== "suspended" &&
      eligibility !== "closed")
  )
    throw new CentralLifecycleFailure("invalid-evidence");
  compareCentralLifecycleCounters(counters, counters);
  if (
    authenticationCutoff > observedAt ||
    reattachmentCutoff > observedAt ||
    validUntil <= observedAt
  )
    throw new CentralLifecycleFailure("invalid-evidence");
  return Object.freeze({
    ...scope,
    accountId,
    eligibility,
    ...counters,
    authenticationCutoff,
    reattachmentCutoff,
    observedAt,
    validUntil,
  });
}
