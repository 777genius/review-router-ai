import type {
  CentralLoginTransactionPort,
  CentralSessionRenewalStorePort,
  CentralSessionStorePort,
  CentralSessionTransactionPort,
} from "../../application/ports/central-session-store-port";
import type {
  CentralAdoptionReference,
  CentralAdoptionStorePort,
  CentralNativeAdoptionProof,
} from "../../application/ports/central-adoption-store-port";
import {
  beginAdoption,
  claimAdoption,
  copyAdoptionReference,
  proveNativeAdoption,
  readAdoption,
} from "./central-adoption-records";
import {
  claimRenewal,
  endRenewal,
  extendSession,
  releaseRenewal,
} from "./central-session-renewal";
import { PrismaCentralAdoptionTransaction } from "./prisma-central-adoption-transaction";
import {
  CentralSessionFailure,
  copyCentralAdmission,
  copyCentralClosure,
  copyCentralReference,
  type CentralAccountReference,
  type CentralAdmissionFacts,
  type CentralClosureReference,
  type CentralLoginChoice,
  type CentralSessionFacts,
} from "../../domain/central-session";
import {
  accountWhere,
  createCentralSessionQueryClient,
  databaseTime,
  lockAccount,
  type PrismaCentralSessionClientSource,
  type PrismaCentralSessionQueryClient,
  type PrismaCentralSessionTransaction,
} from "./central-session-records";
import {
  PrismaCentralLoginTransaction,
  PrismaLocalSessionTransaction,
} from "./prisma-central-session-transaction";

import { copyCentralLifecycleConsumerId } from "../../domain/central-lifecycle";
import {
  assertAdmissionFloor,
  assertLifecycleConsumer,
  recordAdmissionFloor,
} from "./central-lifecycle-records";

class DeclinedTransaction extends Error {}

/** Borrows Prisma from the outer owner; it owns no token, clock origin or network client. */
export class PrismaCentralSessionStore
  implements
    CentralSessionStorePort,
    CentralSessionRenewalStorePort,
    CentralAdoptionStorePort
{
  private readonly prisma: Pick<
    PrismaCentralSessionQueryClient,
    "$transaction"
  >;

  private readonly consumerId: string;

  constructor(
    prisma: PrismaCentralSessionClientSource,
    configuration: { readonly consumerId: string },
  ) {
    this.consumerId = copyCentralLifecycleConsumerId(configuration.consumerId);
    this.prisma = createCentralSessionQueryClient(prisma);
  }

  async hasBinding(input: CentralAccountReference): Promise<boolean> {
    const reference = copyCentralReference(input);
    return this.prisma.$transaction(
      async (transaction) => {
        await transaction.$executeRaw`SET LOCAL statement_timeout = '5s'`;
        return (
          (await transaction.centralAccountBinding.findUnique({
            where: accountWhere(reference),
            select: { id: true },
          })) !== null
        );
      },
      { maxWait: 5_000, timeout: 5_000, isolationLevel: "ReadCommitted" },
    );
  }

  async withLogin(
    input: CentralAdmissionFacts,
    choice: CentralLoginChoice,
    work: (transaction: CentralLoginTransactionPort) => Promise<boolean>,
  ): Promise<boolean> {
    const admission = copyCentralAdmission(input);
    if (
      choice !== "automatic" &&
      choice !== "existing-bound" &&
      choice !== "explicit-new"
    ) {
      throw new CentralSessionFailure("invalid-input");
    }
    return this.run<PrismaCentralLoginTransaction>(
      async (transaction) => {
        const admitted = await this.prepareLogin(
          transaction,
          admission,
          choice,
        );
        return new PrismaCentralLoginTransaction(
          transaction,
          admission,
          admitted,
          this.consumerId,
        );
      },
      work,
      (transaction) => transaction.verifyAdoptionBeforeCommit(),
    );
  }

  async withSession(
    work: (transaction: CentralSessionTransactionPort) => Promise<boolean>,
  ): Promise<boolean> {
    return this.run(
      async (transaction) =>
        new PrismaLocalSessionTransaction(transaction, this.consumerId),
      work,
    );
  }

  claimRenewal(tokenDigest: string) {
    return this.bounded((transaction) =>
      claimRenewal(transaction, tokenDigest),
    );
  }

  async releaseRenewal(tokenDigest: string, claimedUntil: Date): Promise<void> {
    await this.bounded((transaction) =>
      releaseRenewal(transaction, tokenDigest, claimedUntil),
    );
  }

  saveRenewal(tokenDigest: string, claimedUntil: Date, refreshToken: string) {
    return this.bounded((transaction) =>
      releaseRenewal(transaction, tokenDigest, claimedUntil, refreshToken),
    );
  }

  endRenewal(tokenDigest: string): Promise<void> {
    return this.bounded((transaction) => endRenewal(transaction, tokenDigest));
  }

  renewSession(
    tokenDigest: string,
    input: CentralAdmissionFacts,
  ): Promise<CentralSessionFacts | null> {
    const admission = copyCentralAdmission(input);
    return this.bounded(async (transaction) => {
      await this.prepareLogin(transaction, admission, "existing-bound");
      return extendSession(transaction, tokenDigest, admission);
    });
  }

  private bounded<T>(
    work: (transaction: PrismaCentralSessionTransaction) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (transaction) => {
        await transaction.$executeRaw`SET LOCAL statement_timeout = '5s'`;
        await transaction.$executeRaw`SET LOCAL lock_timeout = '5s'`;
        return work(transaction);
      },
      { maxWait: 5_000, timeout: 5_000, isolationLevel: "ReadCommitted" },
    );
  }

  beginAdoption(
    input: CentralAdoptionReference & { readonly expiresAt: Date },
  ) {
    return beginAdoption(this.prisma, input);
  }

  proveNativeAdoption(input: CentralNativeAdoptionProof) {
    return proveNativeAdoption(this.prisma, input);
  }

  readAdoption(input: CentralAdoptionReference) {
    return readAdoption(this.prisma, input);
  }

  async withAdoption(
    input: CentralAdmissionFacts,
    reference: CentralAdoptionReference,
    work: (transaction: CentralLoginTransactionPort) => Promise<boolean>,
    validBeforeCommit: () => boolean,
  ): Promise<boolean> {
    const admission = copyCentralAdmission(input);
    const intent = copyAdoptionReference(reference);
    return this.run<PrismaCentralAdoptionTransaction>(
      async (transaction) => {
        // The explicit-new preparation requires no existing central binding;
        // it acquires the same account lock and checks existing lifecycle fences.
        await this.prepareLogin(transaction, admission, "explicit-new");
        const owner = await claimAdoption(transaction, intent);
        const now = await databaseTime(transaction);
        await transaction.centralAccountBinding.create({
          data: {
            ...accountWhere(admission)
              .authorityId_authorityIncarnation_accountId,
            userId: owner.userId,
            observedAccountRevision: admission.accountRevision,
            observedSecurityEpoch: admission.securityEpoch,
            observedAttachmentGeneration: admission.attachmentGeneration,
            createdAt: now,
            factsRecordedAt: now,
          },
        });
        return new PrismaCentralAdoptionTransaction(
          transaction,
          admission,
          this.consumerId,
          owner,
        );
      },
      work,
      async (transaction) => {
        await transaction.verifyAdoptionBeforeCommit();
        if (!validBeforeCommit())
          throw new CentralSessionFailure("stale-admission");
      },
    );
  }

  private async run<T extends PrismaLocalSessionTransaction>(
    prepare: (transaction: PrismaCentralSessionTransaction) => Promise<T>,
    work: (transaction: T) => Promise<boolean>,
    verify?: (transaction: T) => Promise<void>,
  ): Promise<boolean> {
    try {
      return await this.prisma.$transaction(
        async (transaction) => {
          await transaction.$executeRaw`SET LOCAL statement_timeout = '5s'`;
          await transaction.$executeRaw`SET LOCAL lock_timeout = '5s'`;
          const context = await prepare(transaction);
          try {
            if (!(await work(context)) || !context.canCommit()) {
              throw new DeclinedTransaction();
            }
            await verify?.(context);
            // Verification itself awaits SQL. A caught or overlapping adapter
            // operation during that wait must poison this same transaction.
            if (!context.canCommit()) throw new DeclinedTransaction();
            return true;
          } finally {
            context.close();
          }
        },
        { maxWait: 5_000, timeout: 5_000, isolationLevel: "ReadCommitted" },
      );
    } catch (error) {
      if (error instanceof DeclinedTransaction) return false;
      throw error;
    }
  }

  /**
   * Resolves the admitted choice under the account lock, after the closure
   * fence, lifecycle floor and deadline checks. Concurrent `automatic` first
   * logins serialize here: one creates the owner, the rest see its binding.
   */
  private async prepareLogin(
    transaction: PrismaCentralSessionTransaction,
    admission: CentralAdmissionFacts,
    choice: CentralLoginChoice,
  ): Promise<"existing-bound" | "explicit-new"> {
    await lockAccount(transaction, admission);
    const floor = await transaction.centralLifecycleFloor.findUnique({
      where: accountWhere(admission),
    });
    assertAdmissionFloor(floor, this.consumerId, admission);
    const fence = await transaction.centralClosedAccountFence.findUnique({
      where: accountWhere(admission),
    });
    const binding = await transaction.centralAccountBinding.findUnique({
      where: accountWhere(admission),
    });
    const now = await databaseTime(transaction);
    if (fence !== null || binding?.closedAt != null) {
      throw new CentralSessionFailure("repair-required");
    }
    if (admission.sessionDeadline <= now) {
      throw new CentralSessionFailure("expired-admission");
    }
    if (binding === null) {
      if (choice === "existing-bound") {
        throw new CentralSessionFailure("migration-required");
      }
      await recordAdmissionFloor(transaction, this.consumerId, admission, now);
      return "explicit-new";
    }
    if (choice === "explicit-new") {
      throw new CentralSessionFailure("owner-conflict");
    }
    if (
      admission.accountRevision < binding.observedAccountRevision ||
      admission.securityEpoch < binding.observedSecurityEpoch ||
      admission.attachmentGeneration < binding.observedAttachmentGeneration ||
      (admission.accountRevision === binding.observedAccountRevision &&
        (admission.securityEpoch !== binding.observedSecurityEpoch ||
          admission.attachmentGeneration !==
            binding.observedAttachmentGeneration))
    ) {
      throw new CentralSessionFailure("stale-admission");
    }
    await recordAdmissionFloor(transaction, this.consumerId, admission, now);
    if (admission.accountRevision === binding.observedAccountRevision)
      return "existing-bound";
    await transaction.centralAccountBinding.update({
      where: { id: binding.id },
      data: {
        observedAccountRevision: admission.accountRevision,
        observedSecurityEpoch: admission.securityEpoch,
        observedAttachmentGeneration: admission.attachmentGeneration,
        factsRecordedAt: now,
      },
    });
    if (
      admission.securityEpoch !== binding.observedSecurityEpoch ||
      admission.attachmentGeneration !== binding.observedAttachmentGeneration
    ) {
      await transaction.authSession.updateMany({
        where: { bindingId: binding.id, revokedAt: null },
        data: { revokedAt: now },
      });
    }
    return "existing-bound";
  }

  async recordClosureFence(
    input: CentralClosureReference,
  ): Promise<{ readonly recordedAt: Date }> {
    const reference = copyCentralClosure(input);
    return this.prisma.$transaction(
      async (transaction) => {
        await transaction.$executeRaw`SET LOCAL statement_timeout = '5s'`;
        await transaction.$executeRaw`SET LOCAL lock_timeout = '5s'`;
        await lockAccount(transaction, reference);
        const floor = await transaction.centralLifecycleFloor.findUnique({
          where: accountWhere(reference),
        });
        assertLifecycleConsumer(floor, this.consumerId);
        if (
          floor !== null &&
          (reference.closureRevision < floor.accountRevision ||
            reference.participantGeneration < floor.attachmentGeneration)
        )
          throw new CentralSessionFailure("stale-admission");
        const existing = await transaction.centralClosedAccountFence.findUnique(
          {
            where: accountWhere(reference),
          },
        );
        if (existing !== null) {
          if (
            existing.closureRevision !== reference.closureRevision ||
            existing.participantGeneration !==
              reference.participantGeneration ||
            existing.manifestVersion !== reference.manifestVersion
          ) {
            throw new CentralSessionFailure("repair-required");
          }
          return { recordedAt: new Date(existing.recordedAt.getTime()) };
        }
        const binding = await transaction.centralAccountBinding.findUnique({
          where: accountWhere(reference),
        });
        if (
          binding !== null &&
          (binding.closedAt !== null ||
            reference.closureRevision <= binding.observedAccountRevision ||
            reference.participantGeneration <
              binding.observedAttachmentGeneration ||
            binding.bindingRevision >= 9_223_372_036_854_775_807n)
        ) {
          throw new CentralSessionFailure("stale-admission");
        }
        const now = await databaseTime(transaction);
        await transaction.centralClosedAccountFence.create({
          data: { ...reference, recordedAt: now },
        });
        if (binding !== null) {
          await transaction.centralAccountBinding.update({
            where: { id: binding.id },
            data: {
              closedAt: now,
              bindingRevision: { increment: 1 },
              observedAccountRevision: reference.closureRevision,
              observedAttachmentGeneration: reference.participantGeneration,
              factsRecordedAt: now,
            },
          });
          await transaction.authSession.updateMany({
            where: { bindingId: binding.id, revokedAt: null },
            data: { revokedAt: now },
          });
        }
        return { recordedAt: new Date(now.getTime()) };
      },
      { maxWait: 5_000, timeout: 5_000, isolationLevel: "ReadCommitted" },
    );
  }
}
