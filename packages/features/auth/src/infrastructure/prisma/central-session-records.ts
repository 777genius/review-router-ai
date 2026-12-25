import type { Prisma, PrismaClient, User } from "@prisma/client";
import {
  CentralSessionFailure,
  type CentralAccountReference,
  type CentralSessionFacts,
  type CentralUserFacts,
} from "../../domain/central-session";

export type PrismaCentralSessionClientSource = Pick<PrismaClient, "$extends">;

/** The empty public extension preserves query hooks and borrows the same pool. */
export function createCentralSessionQueryClient(
  prisma: PrismaCentralSessionClientSource,
) {
  return prisma.$extends({});
}

export type PrismaCentralSessionQueryClient = ReturnType<
  typeof createCentralSessionQueryClient
>;
export type PrismaCentralSessionTransaction = Parameters<
  Parameters<PrismaCentralSessionQueryClient["$transaction"]>[0]
>[0];

/** Ordinary session reads never load the encrypted refresh token. */
export const sessionRecord = {
  include: { binding: { include: { user: true } } },
  omit: { refreshTokenCiphertext: true },
} satisfies Prisma.AuthSessionDefaultArgs;

export type SessionRecord = Prisma.AuthSessionGetPayload<typeof sessionRecord>;

export function userFacts(
  user: Pick<User, "id" | "primaryEmail" | "avatarUrl">,
): CentralUserFacts {
  return {
    userId: user.id,
    primaryEmail: user.primaryEmail,
    avatarUrl: user.avatarUrl,
  };
}

export function sessionFacts(row: SessionRecord): CentralSessionFacts {
  return {
    authorityId: row.binding.authorityId,
    authorityIncarnation: row.binding.authorityIncarnation,
    accountId: row.binding.accountId,
    sessionId: row.id,
    tokenDigest: row.tokenDigest,
    userId: row.userId,
    bindingId: row.bindingId,
    bindingRevision: row.issuedBindingRevision,
    accountRevision: row.issuedAccountRevision,
    securityEpoch: row.issuedSecurityEpoch,
    attachmentGeneration: row.issuedAttachmentGeneration,
    authoritySessionId: row.authoritySessionId,
    authenticatedAt: new Date(row.authenticatedAt.getTime()),
    admissionExpiresAt: new Date(row.admissionExpiresAt.getTime()),
    sessionDeadline: new Date(row.sessionDeadline.getTime()),
    createdAt: new Date(row.createdAt.getTime()),
    expiresAt: new Date(row.expiresAt.getTime()),
    revokedAt:
      row.revokedAt === null ? null : new Date(row.revokedAt.getTime()),
  };
}

export function accountWhere(reference: CentralAccountReference) {
  return {
    authorityId_authorityIncarnation_accountId: {
      authorityId: reference.authorityId,
      authorityIncarnation: reference.authorityIncarnation,
      accountId: reference.accountId,
    },
  };
}

export async function lockAccount(
  transaction: Pick<Prisma.TransactionClient, "$queryRaw">,
  reference: CentralAccountReference,
): Promise<void> {
  const key = JSON.stringify([
    "auth-central-account-v1",
    reference.authorityId,
    reference.authorityIncarnation,
    reference.accountId,
  ]);
  // A hash collision only serializes unrelated accounts; reads use the full tuple.
  await transaction.$queryRaw`SELECT 1 AS "locked"
    FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export async function databaseTime(
  transaction: Pick<Prisma.TransactionClient, "$queryRaw">,
): Promise<Date> {
  const rows = await transaction.$queryRaw<{ now: Date }[]>`
    SELECT clock_timestamp() AS "now"
  `;
  const observed = rows[0]?.now;
  if (!(observed instanceof Date) || !Number.isFinite(observed.getTime())) {
    throw new CentralSessionFailure("invalid-input");
  }
  return observed;
}
