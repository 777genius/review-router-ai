import type {
  CentralAdmissionFacts,
  CentralAccountReference,
  CentralClosureReference,
  CentralLoginChoice,
  CentralSessionFacts,
  CentralUserFacts,
} from "../../domain/central-session";

export interface CentralSessionRead {
  readonly session: CentralSessionFacts;
  readonly user: CentralUserFacts;
}

/** Identity's side of a revoked session, handed over once. */
export interface CentralEndedSignIn {
  readonly authoritySessionId: string;
  readonly refreshToken: string;
}

export interface CentralSessionTransactionPort {
  /** Returns locally unrevoked, unexpired facts, never an authenticated principal. */
  findSession(tokenDigest: string): Promise<CentralSessionRead | null>;
  /**
   * Idempotent local revocation; absence is not a central logout receipt.
   * Returns the erased Identity refresh token so the caller can end it there.
   */
  revokeSession(tokenDigest: string): Promise<CentralEndedSignIn | null>;
}

export interface CentralLoginTransactionPort extends CentralSessionTransactionPort {
  findBoundUser(): Promise<CentralUserFacts | null>;
  findBoundUserById(userId: string): Promise<CentralUserFacts | null>;
  /** Available only when the admission resolved to a new owner; no supplied UserId. */
  createNewUser(): Promise<CentralUserFacts>;
  /** Linking confirms the already bound owner; it never changes ownership. */
  assertBoundUser(userId: string): Promise<void>;
  issueSession(input: {
    readonly tokenDigest: string;
    readonly userId: string;
    readonly requestedExpiresAt: Date;
    /** Lets the server renew this session; stored encrypted. */
    readonly refreshToken?: string;
  }): Promise<CentralSessionFacts>;
  isIssuedSession(input: {
    readonly tokenDigest: string;
    readonly userId: string;
    readonly expiresAt: Date;
  }): Promise<boolean>;
}

/** The single right to use a one-time refresh token, until its lease ends. */
export interface CentralSessionRenewalClaim {
  readonly refreshToken: string;
  readonly claimedUntil: Date;
}

/**
 * Server-side renewal of one browser session. Identity ends the whole sign-in
 * when a rotated refresh token is presented twice, so every use needs a claim.
 * No method owns network IO.
 */
export interface CentralSessionRenewalStorePort {
  /** `busy`: another process holds the claim. `null`: not renewable. */
  claimRenewal(
    tokenDigest: string,
  ): Promise<CentralSessionRenewalClaim | "busy" | null>;
  releaseRenewal(tokenDigest: string, claimedUntil: Date): Promise<void>;
  /** Stores the rotated token and releases the claim; false after revocation. */
  saveRenewal(
    tokenDigest: string,
    claimedUntil: Date,
    refreshToken: string,
  ): Promise<boolean>;
  /**
   * Extends the same local session with a fresh admission of the same sign-in,
   * under the same lifecycle checks as a login. Null when it no longer applies.
   */
  renewSession(
    tokenDigest: string,
    admission: CentralAdmissionFacts,
  ): Promise<CentralSessionFacts | null>;
  /** Identity refused the sign-in for good. */
  endRenewal(tokenDigest: string): Promise<void>;
}

export interface CentralSessionStorePort {
  /** A routing hint only; retained/closed bindings count as present. No reservation or authority. */
  hasBinding(reference: CentralAccountReference): Promise<boolean>;
  /**
   * Begins after verified provider IO. The callback must do only bounded local
   * adapter work and return true only after positive session adoption. The
   * caller must withhold its response until this promise confirms the commit.
   * False, a thrown/caught adapter failure, or post-lock expiry rolls back.
   * `automatic` decides between signing in the bound owner and creating a new
   * one inside this same locked transaction.
   */
  withLogin(
    admission: CentralAdmissionFacts,
    choice: CentralLoginChoice,
    work: (transaction: CentralLoginTransactionPort) => Promise<boolean>,
  ): Promise<boolean>;
  withSession(
    work: (transaction: CentralSessionTransactionPort) => Promise<boolean>,
  ): Promise<boolean>;
  /**
   * Called with an authenticated terminal reference. Stores the irreversible
   * local fence and revokes this account's sessions before any remote report.
   * It proves neither product erasure nor an upstream acknowledgement.
   */
  recordClosureFence(
    reference: CentralClosureReference,
  ): Promise<{ readonly recordedAt: Date }>;
}
