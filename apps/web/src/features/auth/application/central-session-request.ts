import { createHash } from "node:crypto";
import type { AdapterSession } from "next-auth/adapters";
import {
  CentralSessionFailure,
  type CentralLoginChoice,
  type CentralLoginTransactionPort,
  type CentralResolvedAdmission,
  type CentralSessionAuthorityPort,
  type CentralSessionFacts,
  type CentralSessionFailureReason,
  type CentralSessionRead,
  type CentralSessionReservation,
  type CentralSessionStorePort,
  type CentralSessionTransactionPort,
  type CentralSessionUse,
  type CentralAdoptionStorePort,
} from "@reviewrouter/features-auth/central-session";

export interface CentralSessionAdoption {
  valid(): boolean;
  readonly store: CentralAdoptionStorePort;
  readonly reference: {
    readonly intentDigest: string;
    readonly browserDigest: string;
  };
}

export function centralSessionDigest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A request owns adapter work and delivery; the host owns live authority. */
export class CentralSessionRequest {
  private connection: Promise<CentralSessionTransactionPort> | undefined;
  private completion: Promise<boolean> | undefined;
  private complete: ((commit: boolean) => void) | undefined;
  private loginContext: CentralLoginTransactionPort | undefined;
  private finished = false;
  private committed = false;
  private failed = false;
  private failure: CentralSessionFailureReason | undefined;
  private proof: CentralResolvedAdmission | undefined;
  private issued: AdapterSession | undefined;
  private reservation: CentralSessionReservation | undefined;
  private readonly uses = new Map<string, CentralSessionUse>();
  private readonly revocations = new Set<string>();
  private readonly endedSignIns: string[] = [];
  private refreshToken: string | undefined;
  /** Until known otherwise, the overwritten session continues this sign-in. */
  private sharesReplacedSignIn: boolean;
  private lastRead: CentralSessionRead | null = null;

  constructor(
    private readonly store: CentralSessionStorePort,
    private readonly authority: CentralSessionAuthorityPort,
    private readonly choice: CentralLoginChoice,
    private readonly callbackUrl: string,
    private readonly sessionCookie: string,
    private readonly cancelConsent: (sessionId: string) => Promise<void>,
    private readonly adoption?: CentralSessionAdoption,
    /** The session of the cookie that a completed sign-in overwrites. */
    private readonly replacedDigest?: string,
  ) {
    this.sharesReplacedSignIn = replacedDigest !== undefined;
  }

  private require(condition: unknown): asserts condition {
    if (!condition) throw new CentralSessionFailure("stale-admission");
  }

  private open(
    begin: (
      work: (context: CentralSessionTransactionPort) => Promise<boolean>,
    ) => Promise<boolean>,
  ): Promise<CentralSessionTransactionPort> {
    let deliver: (context: CentralSessionTransactionPort) => void = () => {
      throw new Error("central_session_transaction_uninitialized");
    };
    let fail: (reason: unknown) => void = () => {
      throw new Error("central_session_transaction_uninitialized");
    };
    const opened = new Promise<CentralSessionTransactionPort>(
      (resolve, reject) => {
        deliver = resolve;
        fail = reject;
      },
    );
    const consent = new Promise<boolean>((resolve) => {
      this.complete = resolve;
    });
    this.completion = begin(async (context) => {
      deliver(context);
      return consent;
    });
    void this.completion.catch(fail);
    return opened;
  }

  async session(): Promise<CentralSessionTransactionPort> {
    if (this.finished) throw new CentralSessionFailure("transaction-finished");
    this.connection ??= this.open((work) => this.store.withSession(work));
    return this.connection;
  }

  async login(): Promise<CentralLoginTransactionPort> {
    await this.session();
    this.require(this.loginContext !== undefined && this.authorityLive());
    return this.loginContext;
  }

  async operation<T>(work: () => Promise<T>): Promise<T> {
    try {
      const result = await work();
      this.require(this.authorityLive());
      return result;
    } catch (error) {
      this.failed = true;
      this.record(error);
      throw error;
    }
  }

  /** From here the sign-in exists at Identity, whatever this callback does. */
  holdRefreshToken(refreshToken: string): void {
    this.refreshToken = refreshToken;
  }

  /** A failed callback leaves no session that could ever end its sign-in. */
  async abandonSignIn(): Promise<void> {
    const refreshToken = this.refreshToken;
    this.refreshToken = undefined;
    // Ending a shared sign-in would end the session that stays in the cookie.
    if (refreshToken === undefined || this.sharesReplacedSignIn) return;
    await this.endAtIdentity(refreshToken);
  }

  async admit(proof: CentralResolvedAdmission): Promise<void> {
    try {
      this.require(this.connection === undefined && this.proof === undefined);
      this.require(proof.valid());
      this.proof = proof;
      this.require(this.authorityLive());
      // The store resolves `automatic` under its account lock; no pre-read here.
      this.connection = this.open((work) => {
        const adopt = async (context: CentralLoginTransactionPort) => {
          this.loginContext = context;
          return work(context);
        };
        return this.adoption === undefined
          ? this.store.withLogin(proof.facts, this.choice, adopt)
          : this.adoption.store.withAdoption(
              proof.facts,
              this.adoption.reference,
              adopt,
              () => this.authorityLive(),
            );
      });
      const transaction = await this.connection;
      // No browser can sign out of an overwritten cookie's session. It ends
      // with this sign-in's commit, and stays if the sign-in fails.
      if (this.replacedDigest !== undefined)
        await this.revoke(transaction, this.replacedDigest);
      this.require(this.authorityLive());
    } catch (error) {
      this.record(error);
      throw error;
    }
  }

  /** The first closed failure class, for a safe sign-in page message only. */
  failureReason(): CentralSessionFailureReason | undefined {
    return this.failure;
  }

  private record(error: unknown): void {
    if (this.failure === undefined && error instanceof CentralSessionFailure)
      this.failure = error.reason;
  }

  admission(): CentralResolvedAdmission {
    this.require(this.proof !== undefined && this.authorityLive());
    return this.proof;
  }

  /** Present when the server can renew the session issued by this sign-in. */
  renewalToken(): string | undefined {
    return this.refreshToken;
  }

  issue(session: AdapterSession, facts: CentralSessionFacts): void {
    this.require(this.issued === undefined);
    this.reservation = this.admission().reserve(
      centralSessionDigest(session.sessionToken),
      facts,
    );
    this.issued = { ...session, expires: new Date(facts.expiresAt.getTime()) };
  }

  async accepts(response: Response): Promise<boolean> {
    const issued = this.issued;
    if (this.failed || issued === undefined || this.proof === undefined)
      return false;
    if (
      response.status !== 302 ||
      response.headers.get("location") !== this.callbackUrl
    )
      return false;
    const tokens = response.headers
      .getSetCookie()
      .filter((cookie) => cookie.startsWith(this.sessionCookie + "="))
      .map(
        (cookie) => cookie.slice(this.sessionCookie.length + 1).split(";")[0],
      );
    if (tokens.length !== 1 || tokens[0] !== issued.sessionToken) return false;
    const adopted = await (
      await this.login()
    ).isIssuedSession({
      tokenDigest: centralSessionDigest(issued.sessionToken),
      userId: issued.userId,
      expiresAt: issued.expires,
    });
    return adopted && this.authorityLive();
  }

  async readSession(tokenDigest: string): Promise<CentralSessionRead | null> {
    // NextAuth can read a session and then call updateSession in the same
    // request. A later database miss must invalidate the earlier projection;
    // otherwise its session callback could reuse stale authenticated facts.
    this.lastRead = null;
    this.uses.clear();
    if (this.revocations.has(tokenDigest)) return null;
    // Repeated library reads already own this request's transaction.
    // Only the initial preflight may perform remote status IO.
    if (this.connection === undefined)
      await this.authority.prepare?.(tokenDigest);
    const facts = await (await this.session()).findSession(tokenDigest);
    if (facts === null) {
      this.authority.forget(tokenDigest);
      return null;
    }
    const use = this.authority.use(tokenDigest, facts.session);
    if (use === undefined) return null;
    this.uses.set(tokenDigest, use);
    this.lastRead = facts;
    return facts;
  }

  async revokeSession(tokenDigest: string): Promise<void> {
    const facts = await (await this.session()).findSession(tokenDigest);
    if (facts !== null) await this.cancelConsent(facts.session.sessionId);
    await this.revoke(await this.session(), tokenDigest);
  }

  private async revoke(
    transaction: CentralSessionTransactionPort,
    tokenDigest: string,
  ): Promise<void> {
    const ended = await transaction.revokeSession(tokenDigest);
    // Signing in again through a live Identity session continues that sign-in:
    // ending it there would end the new session as well.
    const shared =
      ended !== null &&
      ended.authoritySessionId === this.proof?.facts.authoritySessionId;
    if (ended !== null && !shared) this.endedSignIns.push(ended.refreshToken);
    if (tokenDigest === this.replacedDigest) this.sharesReplacedSignIn = shared;
    this.revocations.add(tokenDigest);
  }

  private authorityLive(): boolean {
    return (
      (this.adoption === undefined || this.adoption.valid()) &&
      (this.proof === undefined || this.proof.valid()) &&
      (this.reservation === undefined || this.reservation.valid()) &&
      [...this.uses.values()].every((use) => use.valid())
    );
  }

  private acceptCommitted(accepted: boolean): boolean {
    this.committed =
      accepted &&
      this.authorityLive() &&
      (this.reservation === undefined || this.reservation.activate());
    if (!this.committed) {
      this.reservation?.discard();
      return false;
    }
    for (const tokenDigest of this.revocations) {
      this.uses.delete(tokenDigest);
      this.authority.forget(tokenDigest);
    }
    return true;
  }

  discardUndeliveredReservation(): void {
    this.reservation?.discard();
  }

  /** Called again after every await that precedes a returned principal/response. */
  canDeliver(): boolean {
    if (!this.finished || !this.committed || !this.authorityLive()) {
      this.reservation?.discard();
      return false;
    }
    return true;
  }

  presentedSessionExpiry(): string {
    this.require(this.lastRead !== null && this.authorityLive());
    return this.lastRead.session.expiresAt.toISOString();
  }

  authenticatedRead(): CentralSessionRead | null {
    return this.canDeliver() ? this.lastRead : null;
  }

  /** The local sign-out is final and its token erased, whatever Identity answers. */
  private async endSignIns(): Promise<void> {
    for (const refreshToken of this.endedSignIns)
      await this.endAtIdentity(refreshToken);
  }

  private async endAtIdentity(refreshToken: string): Promise<void> {
    try {
      await this.authority.endSignIn?.(refreshToken);
    } catch {
      process.stderr.write('{"webCentralAuth":"identity-sign-out-failure"}\n');
    }
  }

  async finish(commit: boolean): Promise<boolean> {
    if (this.finished) return this.committed;
    this.finished = true;
    const accepted = commit && !this.failed && this.authorityLive();
    if (this.connection === undefined) return this.acceptCommitted(accepted);
    this.require(this.complete !== undefined && this.completion !== undefined);
    this.complete(accepted);
    try {
      const committed = this.acceptCommitted(await this.completion);
      if (committed) await this.endSignIns();
      return committed;
    } catch (error) {
      this.reservation?.discard();
      throw error;
    }
  }
}
