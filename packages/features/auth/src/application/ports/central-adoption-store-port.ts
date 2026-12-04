import type { CentralAdmissionFacts } from "../../domain/central-session";
import type { CentralLoginTransactionPort } from "./central-session-store-port";

export interface CentralAdoptionReference {
  readonly intentDigest: string;
  readonly browserDigest: string;
}

export interface CentralNativeAdoptionProof extends CentralAdoptionReference {
  /** Exact ID from the freshly completed direct GitHub OAuth exchange. */
  readonly githubUserId: string;
  readonly proofStartedAt: Date;
  readonly proofExpiresAt: Date;
}

export interface CentralAdoptionIntent {
  readonly userId: string;
  readonly expiresAt: Date;
}

/** Browser/transport verification belongs to the caller; this port owns local facts. */
export interface CentralAdoptionStorePort {
  beginAdoption(
    input: CentralAdoptionReference & { readonly expiresAt: Date },
  ): Promise<void>;
  proveNativeAdoption(
    input: CentralNativeAdoptionProof,
  ): Promise<CentralAdoptionIntent>;
  /** A routing preflight, never a reservation or an authenticated principal. */
  readAdoption(
    reference: CentralAdoptionReference,
  ): Promise<CentralAdoptionIntent | null>;
  /** Consume native intent, bind its existing User and issue one session atomically. */
  withAdoption(
    admission: CentralAdmissionFacts,
    reference: CentralAdoptionReference,
    work: (transaction: CentralLoginTransactionPort) => Promise<boolean>,
    /** Synchronous original-proof validity, checked after the last local await. */
    validBeforeCommit: () => boolean,
  ): Promise<boolean>;
}
