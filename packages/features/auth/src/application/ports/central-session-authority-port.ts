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
  /** Refresh existing live authority before SQL; never renew the human proof. */
  prepare?(tokenDigest: string): Promise<void>;
  use(
    tokenDigest: string,
    facts: CentralSessionFacts,
  ): CentralSessionUse | undefined;
  forget(tokenDigest: string): void;
}
