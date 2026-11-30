import type { PrismaClient } from "@prisma/client";
import { connectionDatabaseTime } from "./github-connection-records";

/** Bounded existing-worker retention; expiration denies use before this physical erase. */
export async function pruneGitLabConsent(
  prisma: PrismaClient,
): Promise<{ intents: number; grants: number }> {
  const intents = await prisma.$transaction(async (tx) => {
    const now = await connectionDatabaseTime(tx);
    const rows = await tx.$queryRaw<readonly { stateDigest: string }[]>`
      SELECT "stateDigest" FROM "GitHubConnectionIntent"
      WHERE provider = 'gitlab' AND "expiresAt" <= ${now}
      ORDER BY "expiresAt", "stateDigest" LIMIT 100 FOR UPDATE SKIP LOCKED
    `;
    const removed = await tx.gitHubConnectionIntent.deleteMany({
      where: { stateDigest: { in: rows.map((row) => row.stateDigest) } },
    });
    return removed.count;
  });
  const grants = await prisma.$transaction(async (tx) => {
    const now = await connectionDatabaseTime(tx);
    const rows = await tx.$queryRaw<readonly { id: string; purpose: string }[]>`
      SELECT id, purpose FROM "GitLabUserAuthorization"
      WHERE (purpose = 'setup' AND status IN ('active', 'in-use') AND
        ("setupExpiresAt" <= ${now} OR "accessTokenExpiresAt" <= ${now}))
        OR (status = 'refreshing' AND "refreshDeadline" <= ${now})
      ORDER BY "updatedAt", id LIMIT 100 FOR UPDATE SKIP LOCKED
    `;
    let count = 0;
    for (const row of rows) {
      await tx.gitLabUserAuthorization.update({
        where: { id: row.id },
        data: {
          status: row.purpose === "setup" ? "revoked" : "reconnect-required",
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          refreshAttemptId: null,
          refreshDeadline: null,
          revision: { increment: 1 },
          updatedAt: now,
        },
      });
      count += 1;
    }
    return count;
  });
  return { intents, grants };
}
