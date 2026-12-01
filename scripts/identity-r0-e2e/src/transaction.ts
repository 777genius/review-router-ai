import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { AdapterSession } from "next-auth/adapters";
import type { Pool } from "pg";
import type {
  CentralLoginTransactionPort,
  CentralSessionStorePort,
  CentralSessionFacts,
  CentralSessionRead,
  CentralSessionTransactionPort,
} from "@reviewrouter/features-auth/central-session";
import type { Admission } from "./admission.ts";
import type { LiveProofs, LiveReservation, LiveUse } from "./live-proof.ts";
import { authorityId, origin, sessionCookie } from "./config.ts";

export function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The public auth store owns SQL; this request owns framework adoption and response delivery. */
export class CallbackTransaction {
  private connection: Promise<CentralSessionTransactionPort> | undefined;
  private completion: Promise<boolean> | undefined;
  private complete: ((commit: boolean) => void) | undefined;
  private loginContext: CentralLoginTransactionPort | undefined;
  private finished = false;
  private committed = false;
  private failed = false;
  private proof: Admission | undefined;
  private issued: AdapterSession | undefined;
  private reservation: LiveReservation | undefined;
  private readonly uses = new Map<string, LiveUse>();
  private readonly revocations = new Set<string>();

  constructor(
    private readonly store: CentralSessionStorePort,
    private readonly evidence: Pool,
    private readonly proofs: LiveProofs,
  ) {}

  private open(
    begin: (
      work: (context: CentralSessionTransactionPort) => Promise<boolean>,
    ) => Promise<boolean>,
  ): Promise<CentralSessionTransactionPort> {
    let deliver: (context: CentralSessionTransactionPort) => void = () => {
      throw new Error("R0 transaction delivery is not initialized");
    };
    let fail: (reason: unknown) => void = () => {
      throw new Error("R0 transaction failure is not initialized");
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
    // Observe an acquisition/validation failure even before the framework asks
    // for the transaction. finish still awaits the original completion promise.
    void this.completion.catch(fail);
    return opened;
  }

  async session(): Promise<CentralSessionTransactionPort> {
    assert.equal(this.finished, false, "The request transaction has finished");
    this.connection ??= this.open((work) => this.store.withSession(work));
    return this.connection;
  }

  async login(): Promise<CentralLoginTransactionPort> {
    await this.session();
    assert.ok(
      this.loginContext !== undefined,
      "Verified login context required",
    );
    assert.ok(
      this.authorityLive(),
      "The original callback proof must remain live",
    );
    return this.loginContext;
  }

  async operation<T>(work: () => Promise<T>): Promise<T> {
    try {
      const result = await work();
      assert.ok(
        this.authorityLive(),
        "Original runtime authority expired during adapter work",
      );
      return result;
    } catch (error) {
      this.failed = true;
      throw error;
    }
  }

  async admit(proof: Admission): Promise<void> {
    assert.equal(
      this.connection,
      undefined,
      "Provider IO must finish before BEGIN",
    );
    assert.equal(this.proof, undefined);
    assert.ok(this.proofs.live(proof.liveProof));
    this.proof = proof;
    const reference = {
      authorityId,
      authorityIncarnation: proof.incarnation,
      accountId: proof.accountId,
    };
    // Only selects the TEST flow. The later transaction locks and rechecks the
    // complete tuple; a racing new binding conflicts instead of changing intent.
    const choice = (await this.store.hasBinding(reference))
      ? "existing-bound"
      : "explicit-new";
    assert.ok(
      this.authorityLive(),
      "The original callback proof survived the binding read",
    );
    this.connection = this.open((work) =>
      this.store.withLogin(
        {
          ...reference,
          accountRevision: proof.revision,
          securityEpoch: proof.epoch,
          attachmentGeneration: proof.generation,
          authoritySessionId: proof.authoritySessionId,
          authenticatedAt: proof.authenticatedAt,
          admissionExpiresAt: proof.admissionExpiresAt,
          sessionDeadline: proof.expiresAt,
        },
        // This sole-purpose TEST flow has already passed real one-use OAuth
        // state/nonce/PKCE. No request-supplied UserId or legacy claim is admitted.
        choice,
        async (context) => {
          this.loginContext = context;
          return work(context);
        },
      ),
    );
    await this.connection;
    assert.ok(
      this.authorityLive(),
      "The original callback proof survived transaction acquisition",
    );
  }

  admission(): Admission {
    assert.ok(
      this.proof !== undefined,
      "A real resolver admission is required",
    );
    assert.ok(this.authorityLive());
    return this.proof;
  }

  issue(session: AdapterSession, facts: CentralSessionFacts): void {
    assert.equal(
      this.issued,
      undefined,
      "A callback must adopt one new session",
    );
    this.reservation = this.proofs.reserve(
      digest(session.sessionToken),
      facts,
      this.admission().liveProof,
    );
    this.issued = { ...session, expires: new Date(session.expires.getTime()) };
  }

  async rollingAttempt(
    sessionId: string,
    requestedExpiresAt: Date,
  ): Promise<void> {
    // This separate TEST observation is not business state or an auth receipt.
    // It records that the real public library asked to roll an immutable deadline.
    await this.evidence.query(
      "INSERT INTO r0_adapter_events(session_id,event,requested_expires_at) VALUES ($1,'rolling-update-refused',$2)",
      [sessionId, requestedExpiresAt],
    );
  }

  async accepts(response: Response): Promise<boolean> {
    const issued = this.issued;
    if (this.failed || issued === undefined || this.proof === undefined)
      return false;
    const location = response.headers.get("location");
    if (response.status !== 302 || location === null) return false;
    const redirect = new URL(location, origin);
    if (redirect.href !== origin && redirect.href !== origin + "/")
      return false;
    const tokens = response.headers
      .getSetCookie()
      .filter((cookie) => cookie.startsWith(sessionCookie + "="))
      .map((cookie) => cookie.slice(sessionCookie.length + 1).split(";")[0]);
    if (tokens.length !== 1 || tokens[0] !== issued.sessionToken) return false;
    const adopted = await (
      await this.login()
    ).isIssuedSession({
      tokenDigest: digest(issued.sessionToken),
      userId: issued.userId,
      expiresAt: issued.expires,
    });
    return adopted && this.authorityLive();
  }

  async readSession(tokenDigest: string): Promise<CentralSessionRead | null> {
    const facts = await (await this.session()).findSession(tokenDigest);
    if (facts === null) {
      this.proofs.forget(tokenDigest);
      return null;
    }
    const use = this.proofs.use(tokenDigest, facts.session);
    if (use === undefined) return null;
    this.uses.set(tokenDigest, use);
    return facts;
  }

  async revokeSession(tokenDigest: string): Promise<void> {
    await (await this.session()).revokeSession(tokenDigest);
    this.revocations.add(tokenDigest);
  }

  private authorityLive(): boolean {
    return (
      (this.proof === undefined || this.proofs.live(this.proof.liveProof)) &&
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
      this.proofs.forget(tokenDigest);
    }
    return true;
  }

  /** Withholding a new cookie releases only this request's live reservation. */
  discardUndeliveredReservation(): void {
    this.reservation?.discard();
  }

  /** Recheck after request-resource cleanup, immediately before response delivery. */
  canDeliver(): boolean {
    assert.ok(this.finished);
    if (!this.committed || !this.authorityLive()) {
      this.reservation?.discard();
      return false;
    }
    return true;
  }

  async finish(commit: boolean): Promise<boolean> {
    if (this.finished) return this.committed;
    this.finished = true;
    const accepted = commit && !this.failed && this.authorityLive();
    if (this.connection === undefined) return this.acceptCommitted(accepted);
    assert.ok(this.complete !== undefined && this.completion !== undefined);
    this.complete(accepted);
    try {
      // SQL may already have committed when this await completes. If runtime
      // authority has expired, those retained facts still cannot release a
      // successful response or activate a cache entry; no rollback is claimed.
      return this.acceptCommitted(await this.completion);
    } catch (error) {
      this.reservation?.discard();
      throw error;
    }
  }
}
