import type { Prisma } from "@prisma/client";
import type { ExternalIdentity } from "../../domain/external-identity";

/** Sign-in, installation enrollment and SCM consent share this native-owner lock. */
export async function lockExternalIdentityOwner(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  provider: ExternalIdentity["provider"],
  externalUserId: string,
): Promise<void> {
  const key = `auth-external-identity-v1:${JSON.stringify([provider, externalUserId])}`;
  await tx.$queryRaw`
    SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))
  `;
}

/** After the native-owner lock, an SCM grant cannot prove identity enrollment. */
export async function assertGitHubIdentityOwner(
  tx: Prisma.TransactionClient,
  githubUserId: bigint,
  knownUserId: string | undefined,
): Promise<void> {
  const conflict = await tx.gitHubUserAuthorization.findFirst({
    where: {
      githubUserId,
      ...(knownUserId === undefined ? {} : { userId: { not: knownUserId } }),
    },
    select: { userId: true },
  });
  if (conflict !== null) throw new Error("external_identity_owner_conflict");
}
