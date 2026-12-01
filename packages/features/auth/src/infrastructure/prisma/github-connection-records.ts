import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  GitHubConnectionFailure,
  isCentralConsentSessionId,
  isNativeConsentSessionId,
  type GitHubConnectionActor,
  type GitHubConnectionConfiguration,
} from "../../domain/github-connection";

export const consentLifetimeMilliseconds = 10 * 60 * 1000;
export const maximumRecentConsents = 32;

export function consentDigest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function validateConnectionActor(actor: GitHubConnectionActor): void {
  if (
    !actor.userId ||
    actor.userId.length > 256 ||
    actor.userId !== actor.userId.trim() ||
    !(
      isNativeConsentSessionId(actor.sessionId) ||
      isCentralConsentSessionId(actor.sessionId)
    )
  )
    throw new GitHubConnectionFailure("sign-in-required");
}

export function validateConnectionConfiguration(
  value: GitHubConnectionConfiguration,
): void {
  for (const item of [value.appSlug, value.clientId]) {
    if (!item || item.length > 256 || item !== item.trim() || /\s/u.test(item))
      throw new GitHubConnectionFailure("connection-unavailable");
  }
  const callback = new URL(value.callbackUrl);
  if (
    callback.username ||
    callback.password ||
    callback.search ||
    callback.hash ||
    callback.pathname !== "/api/connections/github/callback" ||
    (callback.protocol !== "https:" &&
      !(
        callback.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(callback.hostname)
      ))
  )
    throw new GitHubConnectionFailure("connection-unavailable");
}

export function validateConsentState(state: string): void {
  if (!/^[A-Za-z0-9_-]{43}$/u.test(state))
    throw new GitHubConnectionFailure("intent-unavailable");
}

export function validateConnectionRevision(revision: number | null): void {
  if (
    revision !== null &&
    (!Number.isSafeInteger(revision) ||
      revision < 0 ||
      revision > 2_147_483_645)
  )
    throw new GitHubConnectionFailure("connection-changed");
}

export async function lockConnectionUser(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  const rows = await tx.$queryRaw<readonly { id: string }[]>`
    SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE
  `;
  if (rows.length !== 1) throw new GitHubConnectionFailure("sign-in-required");
}

/** Serialize only consent work from this exact signed-in generation. */
export async function lockConsentSession(
  tx: Prisma.TransactionClient,
  sessionDigest: string,
): Promise<void> {
  if (!/^[0-9a-f]{64}$/u.test(sessionDigest))
    throw new GitHubConnectionFailure("sign-in-required");
  const key = "github-consent-session-v1:" + sessionDigest;
  await tx.$queryRaw`
    SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))
  `;
}

export async function assertConsentSessionOpen(
  tx: Prisma.TransactionClient,
  sessionDigest: string,
): Promise<void> {
  await lockConsentSession(tx, sessionDigest);
  const closed = await tx.gitHubConsentSessionFence.findUnique({
    where: { sessionDigest },
    select: { sessionDigest: true },
  });
  if (closed !== null) throw new GitHubConnectionFailure("sign-in-required");
}

/** Observe expiry after waiting for the owning user/intent row locks. */
export async function connectionDatabaseTime(
  tx: Prisma.TransactionClient,
): Promise<Date> {
  const rows = await tx.$queryRaw<readonly { now: Date }[]>`
    SELECT clock_timestamp() AS now
  `;
  const now = rows[0]?.now;
  if (!now || !Number.isFinite(now.getTime()))
    throw new GitHubConnectionFailure("connection-unavailable");
  return now;
}

export async function assertConnectionRevision(
  tx: Prisma.TransactionClient,
  userId: string,
  appSlug: string,
  expectedRevision: number | null,
): Promise<{
  readonly revision: number;
  readonly githubUserId: bigint;
} | null> {
  const rows = await tx.$queryRaw<
    readonly { revision: number; githubUserId: bigint }[]
  >`
    SELECT revision, "githubUserId" FROM "GitHubUserAuthorization"
    WHERE "userId" = ${userId} AND "appSlug" = ${appSlug} FOR UPDATE
  `;
  if ((rows[0]?.revision ?? null) !== expectedRevision)
    throw new GitHubConnectionFailure("connection-changed");
  return rows[0] ?? null;
}
