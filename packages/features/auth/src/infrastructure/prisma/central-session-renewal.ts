import type { CentralSessionRenewalClaim } from "../../application/ports/central-session-store-port";
import {
  assertSessionDigest,
  type CentralAdmissionFacts,
  type CentralSessionFacts,
} from "../../domain/central-session";
import { decryptServerToken, encryptServerToken } from "../github/token-crypto";
import {
  accountWhere,
  databaseTime,
  sessionFacts,
  sessionRecord,
  type PrismaCentralSessionTransaction,
} from "./central-session-records";

/** Outlasts one bounded Identity request; a crashed holder frees itself. */
const claimLeaseMs = 30_000;

/** Null when absent or no longer readable with the current encryption key. */
export function openRefreshToken(ciphertext: string | null): string | null {
  if (ciphertext === null) return null;
  try {
    return decryptServerToken(ciphertext);
  } catch {
    return null;
  }
}

export async function claimRenewal(
  transaction: PrismaCentralSessionTransaction,
  tokenDigest: string,
): Promise<CentralSessionRenewalClaim | "busy" | null> {
  assertSessionDigest(tokenDigest);
  const now = await databaseTime(transaction);
  const claimedUntil = new Date(now.getTime() + claimLeaseMs);
  const renewable = {
    tokenDigest,
    revokedAt: null,
    refreshTokenCiphertext: { not: null },
  };
  // Concurrent claims meet on this row: the losers re-check the lease and miss.
  const [claimed] = await transaction.authSession.updateManyAndReturn({
    where: {
      ...renewable,
      OR: [
        { refreshClaimedUntil: null },
        { refreshClaimedUntil: { lte: now } },
      ],
    },
    data: { refreshClaimedUntil: claimedUntil },
    select: { refreshTokenCiphertext: true },
  });
  if (claimed === undefined)
    return (await transaction.authSession.count({ where: renewable })) > 0
      ? "busy"
      : null;
  const refreshToken = openRefreshToken(claimed.refreshTokenCiphertext);
  if (refreshToken !== null) return { refreshToken, claimedUntil };
  await endRenewal(transaction, tokenDigest);
  return null;
}

export async function releaseRenewal(
  transaction: PrismaCentralSessionTransaction,
  tokenDigest: string,
  claimedUntil: Date,
  rotated?: string,
): Promise<boolean> {
  const { count } = await transaction.authSession.updateMany({
    where: { tokenDigest, revokedAt: null, refreshClaimedUntil: claimedUntil },
    data: {
      refreshClaimedUntil: null,
      ...(rotated === undefined
        ? {}
        : { refreshTokenCiphertext: encryptServerToken(rotated) }),
    },
  });
  return count === 1;
}

export async function endRenewal(
  transaction: PrismaCentralSessionTransaction,
  tokenDigest: string,
): Promise<void> {
  await transaction.authSession.updateMany({
    where: { tokenDigest, revokedAt: null },
    data: { revokedAt: await databaseTime(transaction) },
  });
}

const later = (left: Date, right: Date): Date => (left > right ? left : right);

/** The caller holds the account lock and has admitted the same account. */
export async function extendSession(
  transaction: PrismaCentralSessionTransaction,
  tokenDigest: string,
  admission: CentralAdmissionFacts,
): Promise<CentralSessionFacts | null> {
  const row = await transaction.authSession.findFirst({
    where: {
      tokenDigest,
      revokedAt: null,
      refreshTokenCiphertext: { not: null },
      authoritySessionId: admission.authoritySessionId,
      authenticatedAt: admission.authenticatedAt,
      issuedSecurityEpoch: admission.securityEpoch,
      issuedAttachmentGeneration: admission.attachmentGeneration,
      binding:
        accountWhere(admission).authorityId_authorityIncarnation_accountId,
    },
    ...sessionRecord,
  });
  if (row === null) return null;
  // Two processes may renew in either order; a session never gets shorter.
  return sessionFacts(
    await transaction.authSession.update({
      where: { id: row.id },
      data: {
        issuedAccountRevision:
          admission.accountRevision > row.issuedAccountRevision
            ? admission.accountRevision
            : row.issuedAccountRevision,
        admissionExpiresAt: later(
          admission.admissionExpiresAt,
          row.admissionExpiresAt,
        ),
        sessionDeadline: later(admission.sessionDeadline, row.sessionDeadline),
        expiresAt: later(admission.sessionDeadline, row.expiresAt),
      },
      ...sessionRecord,
    }),
  );
}
