import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { AdapterSession } from "next-auth/adapters";
import type { Pool } from "pg";
import type {
  CentralLoginTransactionPort,
  CentralSessionStorePort,
  CentralSessionTransactionPort,
} from "@reviewrouter/features-auth/central-session";
import type { Admission } from "./admission.ts";
import { origin, sessionCookie } from "./config.ts";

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

  constructor(
    private readonly store: CentralSessionStorePort,
    private readonly evidence: Pool,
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
    return this.loginContext;
  }

  async operation<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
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
    this.proof = proof;
    const reference = {
      authorityId: "identity-r0",
      authorityIncarnation: proof.incarnation,
      accountId: proof.accountId,
    };
    // Only selects the TEST flow. The later transaction locks and rechecks the
    // complete tuple; a racing new binding conflicts instead of changing intent.
    const choice = (await this.store.hasBinding(reference))
      ? "existing-bound"
      : "explicit-new";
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
  }

  admission(): Admission {
    assert.ok(
      this.proof !== undefined,
      "A real resolver admission is required",
    );
    return this.proof;
  }

  issue(session: AdapterSession): void {
    assert.equal(
      this.issued,
      undefined,
      "A callback must adopt one new session",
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
    return (await this.login()).isIssuedSession({
      tokenDigest: digest(issued.sessionToken),
      userId: issued.userId,
      expiresAt: issued.expires,
    });
  }

  async finish(commit: boolean): Promise<boolean> {
    if (this.finished) return this.committed;
    this.finished = true;
    const accepted = commit && !this.failed;
    if (this.connection === undefined) {
      this.committed = accepted;
      return accepted;
    }
    assert.ok(this.complete !== undefined && this.completion !== undefined);
    this.complete(accepted);
    this.committed = await this.completion;
    return this.committed;
  }
}
