import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Pool } from "pg";
import {
  authorityId,
  consumerId,
  incarnation,
  type ActualHostScope,
} from "./config.ts";

// The owning actual-host gate independently validates the exact ordered case names.
// The joint stage requires every case in the explicitly selected predecessor.
export function priorActualHostCaseCount(scope: ActualHostScope): number {
  assert.equal(scope, "identity");
  return 26;
}

export const jointBrowserCases = [
  "one-provider-credential-two-real-applications",
  "separate-local-owners-and-cookies-one-account",
  "gettok-local-logout-preserves-reviewrouter-session",
  "reviewrouter-local-logout-preserves-gettok-session",
  "both-real-intakes-apply-the-same-suspension",
  "both-original-sessions-denied-before-original-expiry",
] as const;

export type JointProvider = "native" | "github" | "google";

export function jointProvider(value: string | undefined): JointProvider {
  assert.ok(
    value === undefined ||
      value === "" ||
      value === "github" ||
      value === "google",
  );
  return value === "github" || value === "google" ? value : "native";
}

export function selectedJointCases(provider: JointProvider) {
  return [
    provider === "native"
      ? jointBrowserCases[0]
      : "one-" + provider + "-authentication-two-real-applications",
    jointBrowserCases[1],
    jointBrowserCases[2],
    jointBrowserCases[3],
    jointBrowserCases[4],
    jointBrowserCases[5],
  ] as const;
}

export interface GetTokSession {
  readonly tokenHash: string;
  readonly localUserId: string;
  readonly accountId: string;
  readonly incarnation: string;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  readonly facts: string;
  readonly balance: string;
}

export async function gettokSession(
  database: Pool,
  cookie: string,
): Promise<GetTokSession> {
  assert.match(cookie, /^[a-f0-9]{64}$/u);
  const result = await database.query<GetTokSession>(
    'SELECT s.token_hash AS "tokenHash", s.local_user_id::text AS "localUserId", ' +
      'b.account_id AS "accountId", b.authority_incarnation AS incarnation, ' +
      's.expires_at AS "expiresAt", s.revoked_at AS "revokedAt", ' +
      "to_jsonb(s)::text AS facts, u.balance::text AS balance " +
      "FROM central_identity_sessions s JOIN central_identity_bindings b ON b.local_user_id=s.local_user_id " +
      "JOIN users u ON u.id=s.local_user_id WHERE s.token_hash=$1",
    [createHash("sha256").update(cookie).digest("hex")],
  );
  assert.equal(result.rows.length, 1);
  const row = result.rows[0];
  assert.ok(row !== undefined);
  assert.equal(row.incarnation, incarnation);
  assert.match(row.accountId, /^[0-9a-f-]{36}$/u);
  assert.ok(Number.isFinite(row.expiresAt.getTime()));
  assert.equal(Number(row.balance), 17);
  return row;
}

interface AppliedState {
  readonly revision: string;
  readonly eligibility: "active" | "suspended";
  readonly receipts: number;
}

/** Read real applied receipts; a status-only HTTP refresh cannot satisfy intake. */
export async function appliedJointState(
  rr: Pool,
  gettok: Pool,
  accountId: string,
): Promise<{ rr?: AppliedState; gettok?: AppliedState }> {
  const [left, right] = await Promise.all([
    rr.query<{ revision: string; eligibility: string; receipts: number }>(
      'SELECT f."accountRevision"::text AS revision, f.eligibility, ' +
        '(SELECT count(*)::int FROM "CentralLifecycleInbox" i WHERE i."authorityId"=f."authorityId" ' +
        'AND i."authorityIncarnation"=f."authorityIncarnation" AND i."accountId"=f."accountId" ' +
        'AND i."appliedAt" IS NOT NULL) AS receipts FROM "CentralLifecycleFloor" f ' +
        'WHERE f."authorityId"=$1 AND f."authorityIncarnation"=$2 AND f."accountId"=$3 ' +
        'AND f."consumerId"=$4 AND f."appliedAccountRevision"=f."accountRevision" ' +
        'AND f."statusAccountRevision">=f."accountRevision" AND NOT EXISTS ' +
        '(SELECT 1 FROM "CentralLifecycleInbox" i WHERE i."authorityId"=f."authorityId" ' +
        'AND i."authorityIncarnation"=f."authorityIncarnation" AND i."accountId"=f."accountId" ' +
        'AND i."appliedAt" IS NULL)',
      [authorityId, incarnation, accountId, consumerId],
    ),
    gettok.query<{ revision: string; eligibility: number; receipts: number }>(
      "SELECT f.account_revision::text AS revision, (b.status_evidence->>'Eligibility')::int AS eligibility, " +
        "(SELECT count(*)::int FROM central_identity_lifecycle_inbox i WHERE " +
        "i.authority_incarnation=f.authority_incarnation AND i.account_id=f.account_id AND i.state='applied') AS receipts " +
        "FROM central_identity_lifecycle_floors f JOIN central_identity_bindings b " +
        "ON b.authority_incarnation=f.authority_incarnation AND b.account_id=f.account_id " +
        "WHERE f.authority_incarnation=$1 AND f.account_id=$2 AND f.consumer_id='gettok' " +
        "AND (b.status_evidence->>'Revision')::bigint>=f.account_revision AND NOT EXISTS " +
        "(SELECT 1 FROM central_identity_lifecycle_inbox i WHERE i.authority_incarnation=f.authority_incarnation " +
        "AND i.account_id=f.account_id AND (i.state<>'applied' OR i.applied_at IS NULL))",
      [incarnation, accountId],
    ),
  ]);
  assert.ok(left.rows.length <= 1 && right.rows.length <= 1);
  const convert = (
    value: { revision: string; receipts: number } | undefined,
    eligibility: unknown,
  ): AppliedState | undefined => {
    if (value === undefined || value.receipts === 0) return undefined;
    assert.match(value.revision, /^[1-9][0-9]{0,18}$/u);
    assert.ok(
      Number.isSafeInteger(value.receipts) &&
        value.receipts > 0 &&
        value.receipts <= 16,
    );
    assert.ok(eligibility === "active" || eligibility === "suspended");
    return { revision: value.revision, receipts: value.receipts, eligibility };
  };
  const r = convert(left.rows[0], left.rows[0]?.eligibility);
  const raw = right.rows[0];
  const g = convert(
    raw,
    raw?.eligibility === 1
      ? "active"
      : raw?.eligibility === 2
        ? "suspended"
        : undefined,
  );
  return {
    ...(r === undefined ? {} : { rr: r }),
    ...(g === undefined ? {} : { gettok: g }),
  };
}

export async function waitForJointState(
  observe: () => Promise<Awaited<ReturnType<typeof appliedJointState>>>,
  eligibility: "active" | "suspended",
  deadline: number,
  signal: AbortSignal,
  alive: () => void,
) {
  assert.ok(Number.isFinite(deadline) && deadline > Date.now());
  for (;;) {
    signal.throwIfAborted();
    alive();
    const state = await observe();
    signal.throwIfAborted();
    alive();
    assert.ok(Date.now() < deadline, "joint_lifecycle_observation_expired");
    if (
      state.rr?.eligibility === eligibility &&
      state.gettok?.eligibility === eligibility
    )
      return { rr: state.rr, gettok: state.gettok };
    assert.ok(Date.now() < deadline, "joint_lifecycle_observation_expired");
    await delay(25, undefined, { signal });
  }
}

/** Both databases must still contain exactly the one actually admitted owner. */
export async function assertJointOwners(
  rr: Pool,
  gettok: Pool,
  rrUserId: string,
  gettokUserId: string,
): Promise<void> {
  const [left, right] = await Promise.all([
    rr.query<{ id: string }>('SELECT id FROM "User"'),
    gettok.query<{ id: string }>("SELECT id::text FROM users"),
  ]);
  assert.deepEqual(left.rows, [{ id: rrUserId }]);
  assert.deepEqual(right.rows, [{ id: gettokUserId }]);
}
