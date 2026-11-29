import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type {
  Adapter,
  AdapterAccount,
  AdapterSession,
  AdapterUser,
} from "next-auth/adapters";
import { CallbackTransaction, digest } from "./transaction.ts";

interface UserRow {
  readonly id: string;
  readonly display_name: string;
  readonly email: null;
}

interface SessionRow extends UserRow {
  readonly session_id: string;
  readonly expires_at: Date;
}

function user(row: UserRow): AdapterUser {
  assert.equal(row.email, null);
  // The pinned public type requires string. This empty presentation value is
  // never stored, looked up or used as an ownership key, and is removed again
  // before the public session is returned.
  return { id: row.id, name: row.display_name, email: "", emailVerified: null };
}

/** Candidate fixture adapter; all persistence is confined to its TEST tables. */
export function createAdapter(owner: CallbackTransaction): Adapter {
  const read = async (token: string): Promise<SessionRow | undefined> => {
    const database = await owner.database();
    const result = await database.query<SessionRow>(
      `SELECT u.id, u.display_name, u.email, s.id AS session_id, s.expires_at
         FROM r0_sessions s JOIN r0_users u ON u.id=s.user_id
        WHERE s.token_digest=$1 AND s.revoked_at IS NULL
          AND s.expires_at > clock_timestamp()`,
      [digest(token)],
    );
    return result.rows[0];
  };
  return {
    async getUser(id) {
      return owner.operation(async () => {
        const database = await owner.database();
        const result = await database.query<UserRow>(
          "SELECT id, display_name, email FROM r0_users WHERE id=$1",
          [id],
        );
        return result.rows[0] === undefined ? null : user(result.rows[0]);
      });
    },
    async getUserByAccount(account) {
      return owner.operation(async () => {
        const proof = owner.admission();
        assert.equal(account.provider, "keycloak");
        assert.equal(account.providerAccountId, proof.accountId);
        const database = await owner.database();
        const result = await database.query<UserRow>(
          `SELECT u.id, u.display_name, u.email
             FROM r0_bindings b JOIN r0_users u ON u.id=b.user_id
            WHERE b.authority_incarnation=$1 AND b.account_id=$2`,
          [proof.incarnation, proof.accountId],
        );
        return result.rows[0] === undefined ? null : user(result.rows[0]);
      });
    },
    async getUserByEmail() {
      return owner.operation(async () => {
        throw new Error("R0 never resolves ownership by email");
      });
    },
    async createUser() {
      return owner.operation(async () => {
        owner.admission();
        const database = await owner.database();
        const result = await database.query<UserRow>(
          `INSERT INTO r0_users(id, display_name, email)
           VALUES ($1, 'R0 fixture person', NULL) RETURNING *`,
          [randomUUID()],
        );
        assert.ok(result.rows[0] !== undefined);
        return user(result.rows[0]);
      });
    },
    async linkAccount(account: AdapterAccount) {
      return owner.operation(async () => {
        const proof = owner.admission();
        assert.equal(account.provider, "keycloak");
        assert.equal(account.providerAccountId, proof.accountId);
        const database = await owner.database();
        await database.query(
          `INSERT INTO r0_bindings(authority_incarnation, account_id, user_id)
           VALUES ($1, $2, $3)`,
          [proof.incarnation, proof.accountId, account.userId],
        );
        // Provider tokens on AdapterAccount deliberately have no SQL columns.
      });
    },
    async createSession(input) {
      return owner.operation(async () => {
        const proof = owner.admission();
        const expires = new Date(
          Math.min(input.expires.getTime(), proof.expiresAt.getTime()),
        );
        const database = await owner.database();
        const result = await database.query<{ expires_at: Date }>(
          `INSERT INTO r0_sessions(
             id, token_digest, user_id, authority_incarnation, account_id,
             issued_revision, issued_epoch, issued_generation,
             authority_session_id, authenticated_at, admission_expires_at, expires_at)
           SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12
            WHERE $12::timestamptz > clock_timestamp()
              AND EXISTS (SELECT 1 FROM r0_bindings
                WHERE authority_incarnation=$4 AND account_id=$5 AND user_id=$3)
           RETURNING expires_at`,
          [
            randomUUID(),
            digest(input.sessionToken),
            input.userId,
            proof.incarnation,
            proof.accountId,
            proof.revision.toString(),
            proof.epoch.toString(),
            proof.generation.toString(),
            proof.authoritySessionId,
            proof.authenticatedAt,
            proof.admissionExpiresAt,
            expires,
          ],
        );
        assert.ok(
          result.rows[0] !== undefined,
          "Expired or unbound admission cannot issue",
        );
        const session: AdapterSession = {
          sessionToken: input.sessionToken,
          userId: input.userId,
          expires: result.rows[0].expires_at,
        };
        owner.issue(session);
        return session;
      });
    },
    async getSessionAndUser(token) {
      return owner.operation(async () => {
        const row = await read(token);
        return row === undefined
          ? null
          : {
              user: user(row),
              session: {
                sessionToken: token,
                userId: row.id,
                expires: row.expires_at,
              },
            };
      });
    },
    async updateSession(input) {
      return owner.operation(async () => {
        const row = await read(input.sessionToken);
        if (row === undefined) return null;
        assert.ok(input.expires !== undefined);
        const database = await owner.database();
        await database.query(
          `INSERT INTO r0_adapter_events(session_id,event,requested_expires_at)
           VALUES ($1,'rolling-update-refused',$2)`,
          [row.session_id, input.expires],
        );
        return {
          sessionToken: input.sessionToken,
          userId: row.id,
          expires: row.expires_at,
        };
      });
    },
    async deleteSession(token) {
      await owner.operation(async () => {
        const database = await owner.database();
        await database.query(
          `UPDATE r0_sessions SET revoked_at=COALESCE(revoked_at,clock_timestamp())
            WHERE token_digest=$1`,
          [digest(token)],
        );
      });
    },
    async updateUser() {
      return owner.operation(async () => {
        throw new Error("Profile mutation is outside the R0 fixture");
      });
    },
  };
}
