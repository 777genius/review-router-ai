import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { AdapterSession } from "next-auth/adapters";
import type { Pool, PoolClient } from "pg";
import type { Admission } from "./admission.ts";
import { origin, sessionCookie } from "./config.ts";

export function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** One request owns acquisition, commit/rollback and release of its SQL client. */
export class CallbackTransaction {
  private connection: Promise<PoolClient> | undefined;
  private finished = false;
  private committed = false;
  private failed = false;
  private proof: Admission | undefined;
  private issued: AdapterSession | undefined;

  constructor(private readonly pool: Pool) {}

  async database(): Promise<PoolClient> {
    assert.equal(this.finished, false, "The request transaction has finished");
    this.connection ??= this.acquire();
    return this.connection;
  }

  private async acquire(): Promise<PoolClient> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout = '5s'");
      await client.query("SET LOCAL lock_timeout = '5s'");
      return client;
    } catch (error) {
      client.release(true);
      throw error;
    }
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
    const client = await this.database();
    // Hash collisions serialize unrelated accounts; they never alias identities.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [JSON.stringify([proof.incarnation, proof.accountId])],
    );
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
    this.issued = session;
  }

  async accepts(response: Response): Promise<boolean> {
    const issued = this.issued;
    if (this.failed || issued === undefined || this.proof === undefined) {
      return false;
    }
    const location = response.headers.get("location");
    if (response.status !== 302 || location === null) {
      return false;
    }
    const redirect = new URL(location, origin);
    if (redirect.href !== origin && redirect.href !== `${origin}/`) {
      return false;
    }
    const cookies = response.headers.getSetCookie();
    const tokens = cookies
      .filter((cookie) => cookie.startsWith(`${sessionCookie}=`))
      .map((cookie) => cookie.slice(sessionCookie.length + 1).split(";")[0]);
    if (tokens.length !== 1 || tokens[0] !== issued.sessionToken) {
      return false;
    }
    // This is a separate statement after all adapter locks and writes. A caught
    // framework error, old cookie or expired wait cannot stand in for adoption.
    const client = await this.database();
    const result = await client.query<{ accepted: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM r0_sessions s JOIN r0_bindings b
           ON b.authority_incarnation=s.authority_incarnation
          AND b.account_id=s.account_id AND b.user_id=s.user_id
         WHERE s.token_digest=$1 AND s.user_id=$2
           AND s.authority_incarnation=$3 AND s.account_id=$4
           AND s.expires_at=$5 AND s.revoked_at IS NULL
           AND s.expires_at > clock_timestamp()
       ) AS accepted`,
      [
        digest(issued.sessionToken),
        issued.userId,
        this.proof.incarnation,
        this.proof.accountId,
        issued.expires,
      ],
    );
    return result.rows[0]?.accepted === true;
  }

  async finish(commit: boolean): Promise<boolean> {
    if (this.finished) return this.committed;
    this.finished = true;
    const accepted = commit && !this.failed;
    if (this.connection === undefined) {
      this.committed = accepted;
      return accepted;
    }
    const client = await this.connection;
    let destroy = false;
    try {
      await client.query(accepted ? "COMMIT" : "ROLLBACK");
      this.committed = accepted;
      return accepted;
    } catch (error) {
      destroy = true;
      throw error;
    } finally {
      client.release(destroy);
    }
  }
}
