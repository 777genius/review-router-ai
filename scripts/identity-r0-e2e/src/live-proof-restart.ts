import assert from "node:assert/strict";
import type { Browser, BrowserContext } from "playwright-core";
import type { Pool } from "pg";
import {
  missingEmail,
  publicSession,
  session,
  signIn,
  token,
  type SessionRow,
} from "./browser.ts";
import {
  clockUncertaintyMilliseconds,
  consumerId,
  incarnation,
  issuer,
  localSessionMilliseconds,
} from "./config.ts";

interface Receipt {
  readonly key: string;
  readonly snapshot: string;
}

export async function originalReceipt(
  database: Pool,
  original: SessionRow,
  key?: string,
): Promise<Receipt> {
  const result = await database.query<{
    receipt_key: string;
    snapshot: string;
    status_live: boolean;
    proof_live: boolean;
    window_covers_cap: boolean;
  }>(
    `SELECT receipt_key, row_to_json(receipt)::text AS snapshot,
       status_valid_until_ms > floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS status_live,
       proof_valid_until_ms > floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS proof_live,
       LEAST(status_valid_until_ms, proof_valid_until_ms) - observed_at_ms >= $9::bigint AS window_covers_cap
     FROM identity_resolution_receipts AS receipt
     WHERE issuer=$1 AND account_id=$2 AND authority_incarnation=$3 AND consumer_id=$4
       AND authority_session_id=$5 AND proof_authenticated_at_ms=$6::bigint
       AND proof_valid_until_ms=$7::bigint AND ($8::text IS NULL OR receipt_key=$8)`,
    [
      issuer,
      original.account_id,
      original.authority_incarnation,
      consumerId,
      original.authority_session_id,
      original.authenticated_at.getTime().toString(),
      original.admission_expires_at.getTime().toString(),
      key ?? null,
      localSessionMilliseconds + clockUncertaintyMilliseconds,
    ],
  );
  assert.equal(
    result.rows.length,
    1,
    "The actual login has one exact authority receipt",
  );
  const row = result.rows[0];
  assert.ok(
    row !== undefined &&
      row.status_live &&
      row.proof_live &&
      row.window_covers_cap,
  );
  return { key: row.receipt_key, snapshot: row.snapshot };
}

async function originalStillLive(
  database: Pool,
  authority: Pool,
  originalToken: string,
  original: SessionRow,
  receipt: Receipt,
  observerDeadline: number,
): Promise<void> {
  assert.deepEqual(await session(database, originalToken), original);
  assert.deepEqual(
    (
      await database.query<{ live: boolean }>(
        'SELECT "expiresAt" > clock_timestamp() AS live FROM "AuthSession" WHERE "id"=$1',
        [original.id],
      )
    ).rows,
    [{ live: true }],
  );
  assert.deepEqual(
    await originalReceipt(authority, original, receipt.key),
    receipt,
  );
  // This observer starts before ResolveSelf. Elapsed time below 20 seconds
  // therefore proves the later original window is still live; it does not
  // reconstruct or compare monotonic origins belonging to separate processes.
  assert.ok(
    performance.now() < observerDeadline,
    "The original process-local 20-second window remains live after the assertion",
  );
}

/** Restarts the actual Next process while retained facts and original proof remain live. */
export async function exerciseLiveProofRestart(
  browser: Browser,
  database: Pool,
  authority: Pool,
  restart: () => Promise<void>,
): Promise<readonly string[]> {
  const context = await browser.newContext();
  let recoveredContext: BrowserContext | undefined;
  const failures: unknown[] = [];
  const completed: string[] = [];
  const complete = (name: string): void => {
    completed.push(name);
    process.stdout.write(
      JSON.stringify({ identityR0Case: name, result: "passed" }) + "\n",
    );
  };
  try {
    const observerDeadline = performance.now() + localSessionMilliseconds;
    const page = await signIn(context, "none");
    assert.equal(new URL(page.url()).pathname, "/");
    const originalToken = await token(context);
    const original = await session(database, originalToken);
    assert.equal(original.authority_incarnation, incarnation);
    assert.equal(original.revoked_at, null);
    missingEmail(await publicSession(context), original.expires_at);
    const receipt = await originalReceipt(authority, original);
    await originalStillLive(
      database,
      authority,
      originalToken,
      original,
      receipt,
      observerDeadline,
    );

    await restart();
    assert.deepEqual(await publicSession(context, originalToken), {});
    await originalStillLive(
      database,
      authority,
      originalToken,
      original,
      receipt,
      observerDeadline,
    );
    complete("process-restart-lost-origin");

    recoveredContext = await browser.newContext();
    const recoveredPage = await signIn(recoveredContext, "none");
    assert.equal(new URL(recoveredPage.url()).pathname, "/");
    const recoveredToken = await token(recoveredContext);
    assert.notEqual(recoveredToken, originalToken);
    const recovered = await session(database, recoveredToken);
    assert.notEqual(recovered.id, original.id);
    assert.equal(recovered.user_id, original.user_id);
    assert.equal(recovered.binding_id, original.binding_id);
    assert.equal(recovered.account_id, original.account_id);
    assert.equal(recovered.issued_epoch, original.issued_epoch);
    assert.equal(recovered.issued_generation, original.issued_generation);
    assert.equal(recovered.revoked_at, null);
    const newReceipt = await originalReceipt(authority, recovered);
    assert.notEqual(
      newReceipt.key,
      receipt.key,
      "Recovery uses a new explicit logical resolution",
    );
    missingEmail(await publicSession(recoveredContext), recovered.expires_at);
    // Explicitly replay the captured original cookie, even after NextAuth has
    // cleared the old browser jar. A new login must not revive that lost handle.
    assert.deepEqual(await publicSession(context, originalToken), {});
    await originalStillLive(
      database,
      authority,
      originalToken,
      original,
      receipt,
      observerDeadline,
    );
    missingEmail(await publicSession(recoveredContext), recovered.expires_at);
    await originalStillLive(
      database,
      authority,
      originalToken,
      original,
      receipt,
      observerDeadline,
    );
    complete("fresh-login-after-process-restart");
  } catch (error) {
    failures.push(error);
  }
  const cleanup = await Promise.allSettled([
    context.close(),
    recoveredContext?.close(),
  ]);
  failures.push(
    ...cleanup.flatMap((value) =>
      value.status === "rejected" ? [value.reason] : [],
    ),
  );
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1)
    throw new AggregateError(
      failures,
      "R3 live-proof exercise or cleanup failed",
    );
  return completed;
}
