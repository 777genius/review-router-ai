/** Durable local facts. These records cannot reconstruct an authenticated principal or proof clock. */
export interface CentralAccountReference {
  readonly authorityId: string;
  readonly authorityIncarnation: string;
  readonly accountId: string;
}

/** Supplied only by the owning verified login flow, after all provider IO. */
export interface CentralAdmissionFacts extends CentralAccountReference {
  readonly accountRevision: bigint;
  readonly securityEpoch: bigint;
  readonly attachmentGeneration: bigint;
  readonly authoritySessionId: string;
  readonly authenticatedAt: Date;
  readonly admissionExpiresAt: Date;
  readonly sessionDeadline: Date;
}

/**
 * `automatic` is the ordinary sign-in: under the central account lock an
 * existing binding signs in as `existing-bound`, and an unbound, unfenced
 * account becomes `explicit-new`. It never looks up a local owner by email,
 * login or provider identity.
 */
export type CentralLoginChoice =
  | "automatic"
  | "existing-bound"
  | "explicit-new"
  | "adopt-existing";

export interface CentralUserFacts {
  readonly userId: string;
  readonly primaryEmail: string | null;
  readonly avatarUrl: string | null;
}

export interface CentralSessionFacts extends CentralAdmissionFacts {
  readonly sessionId: string;
  readonly tokenDigest: string;
  readonly userId: string;
  readonly bindingId: string;
  readonly bindingRevision: bigint;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
}

export interface CentralClosureReference extends CentralAccountReference {
  readonly closureRevision: bigint;
  readonly participantGeneration: bigint;
  readonly manifestVersion: number;
}

export type CentralSessionFailureReason =
  | "invalid-input"
  | "intent-unavailable"
  | "migration-required"
  | "repair-required"
  | "owner-conflict"
  | "consumer-scope-conflict"
  | "stale-admission"
  | "expired-admission"
  | "session-not-adopted"
  | "transaction-finished";

export class CentralSessionFailure extends Error {
  constructor(readonly reason: CentralSessionFailureReason) {
    super(reason);
    this.name = "CentralSessionFailure";
  }
}

function identifier(value: string, maximum: number): void {
  if (
    value.length === 0 ||
    value.length > maximum ||
    value !== value.trim() ||
    value.includes("\0")
  ) {
    throw new CentralSessionFailure("invalid-input");
  }
}

function positive(value: bigint): void {
  if (value <= 0n || value > 9_223_372_036_854_775_807n) {
    throw new CentralSessionFailure("invalid-input");
  }
}

function date(value: Date): Date {
  const milliseconds = value.getTime();
  if (!Number.isSafeInteger(milliseconds) || milliseconds <= 0) {
    throw new CentralSessionFailure("invalid-input");
  }
  return new Date(milliseconds);
}

export function copyCentralReference(
  input: CentralAccountReference,
): CentralAccountReference {
  identifier(input.authorityId, 128);
  identifier(input.authorityIncarnation, 128);
  identifier(input.accountId, 128);
  return {
    authorityId: input.authorityId,
    authorityIncarnation: input.authorityIncarnation,
    accountId: input.accountId,
  };
}

/** Snapshot mutable Date/object inputs before any transaction or lock wait. */
export function copyCentralAdmission(
  input: CentralAdmissionFacts,
): CentralAdmissionFacts {
  const reference = copyCentralReference(input);
  positive(input.accountRevision);
  positive(input.securityEpoch);
  positive(input.attachmentGeneration);
  identifier(input.authoritySessionId, 256);
  const authenticatedAt = date(input.authenticatedAt);
  const admissionExpiresAt = date(input.admissionExpiresAt);
  const sessionDeadline = date(input.sessionDeadline);
  if (
    authenticatedAt >= admissionExpiresAt ||
    sessionDeadline > admissionExpiresAt
  ) {
    throw new CentralSessionFailure("invalid-input");
  }
  return {
    ...reference,
    accountRevision: input.accountRevision,
    securityEpoch: input.securityEpoch,
    attachmentGeneration: input.attachmentGeneration,
    authoritySessionId: input.authoritySessionId,
    authenticatedAt,
    admissionExpiresAt,
    sessionDeadline,
  };
}

export function copyCentralClosure(
  input: CentralClosureReference,
): CentralClosureReference {
  const reference = copyCentralReference(input);
  positive(input.closureRevision);
  positive(input.participantGeneration);
  if (input.manifestVersion !== 1) {
    throw new CentralSessionFailure("invalid-input");
  }
  return {
    ...reference,
    closureRevision: input.closureRevision,
    participantGeneration: input.participantGeneration,
    manifestVersion: input.manifestVersion,
  };
}

export function assertSessionDigest(value: string): void {
  if (!/^[0-9a-f]{64}$/u.test(value)) {
    throw new CentralSessionFailure("invalid-input");
  }
}
