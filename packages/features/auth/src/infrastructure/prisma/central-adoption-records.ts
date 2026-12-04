import { Prisma } from "@prisma/client";
import type {
  CentralAdoptionIntent,
  CentralAdoptionReference,
  CentralNativeAdoptionProof,
} from "../../application/ports/central-adoption-store-port";
import {
  assertSessionDigest,
  CentralSessionFailure,
} from "../../domain/central-session";
import {
  databaseTime,
  type PrismaCentralSessionQueryClient,
  type PrismaCentralSessionTransaction,
} from "./central-session-records";
import { lockExternalIdentityOwner } from "./external-identity-owner";

type QueryOwner = Pick<PrismaCentralSessionQueryClient, "$transaction">;
type IntentRecord = Prisma.CentralAdoptionIntentGetPayload<
  Record<string, never>
>;

export interface ProvenAdoption extends CentralAdoptionReference {
  readonly userId: string;
  readonly githubUserId: bigint;
  readonly expiresAt: Date;
}

export function copyAdoptionReference(
  input: CentralAdoptionReference,
): CentralAdoptionReference {
  assertSessionDigest(input.intentDigest);
  assertSessionDigest(input.browserDigest);
  return {
    intentDigest: input.intentDigest,
    browserDigest: input.browserDigest,
  };
}

function copyDate(input: Date): Date {
  const value = input.getTime();
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new CentralSessionFailure("invalid-input");
  return new Date(value);
}

async function local<T>(
  prisma: QueryOwner,
  work: (transaction: PrismaCentralSessionTransaction) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(
    async (transaction) => {
      await transaction.$executeRaw`SET LOCAL statement_timeout = '5s'`;
      await transaction.$executeRaw`SET LOCAL lock_timeout = '5s'`;
      return work(transaction);
    },
    { maxWait: 5_000, timeout: 5_000, isolationLevel: "ReadCommitted" },
  );
}

function isOpen(
  row: IntentRecord | null,
  input: CentralAdoptionReference,
  now: Date,
): row is IntentRecord {
  return (
    row !== null &&
    row.browserDigest === input.browserDigest &&
    row.consumedAt === null &&
    row.expiresAt > now
  );
}

function proven(
  row: IntentRecord | null,
  reference: CentralAdoptionReference,
  now: Date,
): ProvenAdoption | null {
  if (
    !isOpen(row, reference, now) ||
    row.userId === null ||
    row.githubUserId === null ||
    row.nativeProofStartedAt === null ||
    row.nativeProofStartedAt > now ||
    row.nativeProofExpiresAt === null ||
    row.nativeProofExpiresAt <= now
  )
    return null;
  return {
    ...reference,
    userId: row.userId,
    githubUserId: row.githubUserId,
    expiresAt: new Date(row.nativeProofExpiresAt.getTime()),
  };
}

async function lockIntent(
  transaction: PrismaCentralSessionTransaction,
  digest: string,
): Promise<IntentRecord | null> {
  await transaction.$queryRaw`SELECT "intentDigest" FROM "CentralAdoptionIntent"
    WHERE "intentDigest" = ${digest} FOR UPDATE`;
  return transaction.centralAdoptionIntent.findUnique({
    where: { intentDigest: digest },
  });
}

/** Both native mappings must agree; a connection grant or email is never identity. */
async function existingNativeOwner(
  transaction: PrismaCentralSessionTransaction,
  githubUserId: bigint,
): Promise<string> {
  const legacy = await transaction.user.findUnique({
    where: { githubUserId },
    select: {
      id: true,
      externalIdentities: {
        where: { provider: "github" },
        select: { externalUserId: true },
      },
    },
  });
  const external = await transaction.userExternalIdentity.findUnique({
    where: {
      provider_externalUserId: {
        provider: "github",
        externalUserId: githubUserId.toString(),
      },
    },
    include: { user: { select: { githubUserId: true } } },
  });
  if (
    (legacy !== null && external !== null && legacy.id !== external.userId) ||
    legacy?.externalIdentities.some(
      (identity) => identity.externalUserId !== githubUserId.toString(),
    ) ||
    (external?.user.githubUserId != null &&
      external.user.githubUserId !== githubUserId)
  )
    throw new CentralSessionFailure("owner-conflict");
  const userId = legacy?.id ?? external?.userId;
  if (userId === undefined)
    throw new CentralSessionFailure("migration-required");
  return userId;
}

async function lockUnboundOwner(
  transaction: PrismaCentralSessionTransaction,
  githubUserId: bigint,
): Promise<string> {
  await lockExternalIdentityOwner(
    transaction,
    "github",
    githubUserId.toString(),
  );
  const userId = await existingNativeOwner(transaction, githubUserId);
  const rows = await transaction.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  if (
    rows.length !== 1 ||
    (await existingNativeOwner(transaction, githubUserId)) !== userId
  )
    throw new CentralSessionFailure("owner-conflict");
  if (
    (await transaction.centralAccountBinding.findFirst({
      where: { userId },
      select: { id: true },
    })) !== null
  )
    throw new CentralSessionFailure("owner-conflict");
  return userId;
}

export async function beginAdoption(
  prisma: QueryOwner,
  input: CentralAdoptionReference & { readonly expiresAt: Date },
): Promise<void> {
  const reference = copyAdoptionReference(input);
  const expiresAt = copyDate(input.expiresAt);
  try {
    await local(prisma, async (transaction) => {
      const createdAt = await databaseTime(transaction);
      if (expiresAt <= createdAt)
        throw new CentralSessionFailure("expired-admission");
      // Bounded opportunistic cleanup; consumed outcomes are retained.
      await transaction.$executeRaw`DELETE FROM "CentralAdoptionIntent"
        WHERE "intentDigest" IN (SELECT "intentDigest" FROM "CentralAdoptionIntent"
          WHERE "consumedAt" IS NULL AND "expiresAt" <= ${createdAt}
          ORDER BY "expiresAt" LIMIT 64 FOR UPDATE SKIP LOCKED)`;
      await transaction.centralAdoptionIntent.create({
        data: { ...reference, createdAt, expiresAt },
      });
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      throw new CentralSessionFailure("intent-unavailable");
    throw error;
  }
}

export async function proveNativeAdoption(
  prisma: QueryOwner,
  input: CentralNativeAdoptionProof,
): Promise<CentralAdoptionIntent> {
  const reference = copyAdoptionReference(input);
  if (
    !/^[1-9][0-9]{0,18}$/u.test(input.githubUserId) ||
    BigInt(input.githubUserId) > 9_223_372_036_854_775_807n
  )
    throw new CentralSessionFailure("invalid-input");
  const githubUserId = BigInt(input.githubUserId);
  const proofStartedAt = copyDate(input.proofStartedAt);
  const proofExpiresAt = copyDate(input.proofExpiresAt);
  return local(prisma, async (transaction) => {
    const userId = await lockUnboundOwner(transaction, githubUserId);
    const row = await lockIntent(transaction, reference.intentDigest);
    const now = await databaseTime(transaction);
    if (
      !isOpen(row, reference, now) ||
      row.userId !== null ||
      proofStartedAt < row.createdAt ||
      proofStartedAt > now ||
      proofExpiresAt <= now ||
      proofExpiresAt <= proofStartedAt ||
      proofExpiresAt > row.expiresAt
    )
      throw new CentralSessionFailure("intent-unavailable");
    await transaction.centralAdoptionIntent.update({
      where: { intentDigest: reference.intentDigest },
      data: {
        userId,
        githubUserId,
        nativeProofStartedAt: proofStartedAt,
        nativeProofExpiresAt: proofExpiresAt,
      },
    });
    return { userId, expiresAt: new Date(proofExpiresAt.getTime()) };
  });
}

export async function readAdoption(
  prisma: QueryOwner,
  input: CentralAdoptionReference,
): Promise<CentralAdoptionIntent | null> {
  const reference = copyAdoptionReference(input);
  return local(prisma, async (transaction) => {
    const row = await transaction.centralAdoptionIntent.findUnique({
      where: { intentDigest: reference.intentDigest },
    });
    const intent = proven(row, reference, await databaseTime(transaction));
    return intent === null
      ? null
      : { userId: intent.userId, expiresAt: intent.expiresAt };
  });
}

/** Called after the existing central account lock, before binding creation. */
export async function claimAdoption(
  transaction: PrismaCentralSessionTransaction,
  reference: CentralAdoptionReference,
): Promise<ProvenAdoption> {
  const observed = await transaction.centralAdoptionIntent.findUnique({
    where: { intentDigest: reference.intentDigest },
  });
  const initial = proven(observed, reference, await databaseTime(transaction));
  if (initial === null) throw new CentralSessionFailure("intent-unavailable");
  const userId = await lockUnboundOwner(transaction, initial.githubUserId);
  const row = await lockIntent(transaction, reference.intentDigest);
  const intent = proven(row, reference, await databaseTime(transaction));
  if (
    intent === null ||
    intent.userId !== userId ||
    intent.githubUserId !== initial.githubUserId
  )
    throw new CentralSessionFailure("intent-unavailable");
  return intent;
}
