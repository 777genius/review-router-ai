import type {
  CentralAdmissionFacts,
  CentralSessionFacts,
} from "../../domain/central-session";

export interface CentralSessionUse {
  /** Recheck the original process-local proof, not a reconstructed SQL deadline. */
  valid(): boolean;
}

export interface CentralSessionReservation extends CentralSessionUse {
  activate(): boolean;
  discard(): void;
}

/** The resolver adapter owns verification and its original monotonic operation. */
export interface CentralResolvedAdmission extends CentralSessionUse {
  readonly facts: CentralAdmissionFacts;
  reserve(
    tokenDigest: string,
    facts: CentralSessionFacts,
  ): CentralSessionReservation;
}

export interface CentralSessionAuthorityPort {
  resolve(accessToken: string): Promise<CentralResolvedAdmission>;
  /**
   * Before SQL: refresh live authority and, for a session with a stored refresh
   * token, obtain a new Identity proof when the current one is missing or ending.
   * Rejects while Identity is unreachable, so an outage is never a sign-out.
   */
  prepare?(tokenDigest: string): Promise<void>;
  use(
    tokenDigest: string,
    facts: CentralSessionFacts,
  ): CentralSessionUse | undefined;
  forget(tokenDigest: string): void;
  /** End the sign-in at Identity after local revocation. */
  endSignIn?(refreshToken: string): Promise<void>;
}
