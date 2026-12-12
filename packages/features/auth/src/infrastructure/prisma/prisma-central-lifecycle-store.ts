import type { CentralAccountBinding } from "@prisma/client";
import type { CentralLifecycleStorePort } from "../../application/ports/central-lifecycle-ports";
import {
  CentralLifecycleFailure,
  assertCentralLifecycleScope,
  compareCentralLifecycleCounters,
  copyCentralLifecycleEvent,
  copyCentralLifecycleScope,
  copyCentralLifecycleStatus,
  type CentralLifecycleCounters,
  type CentralLifecycleEvent,
  type CentralLifecycleScope,
} from "../../domain/central-lifecycle";
import type { CentralLifecycleObservation } from "../../domain/central-lifecycle-observation";
import {
  accountWhere,
  createCentralSessionQueryClient,
  databaseTime,
  lockAccount,
  type PrismaCentralSessionClientSource,
  type PrismaCentralSessionQueryClient,
  type PrismaCentralSessionTransaction,
} from "./central-session-records";
import { assertLifecycleConsumer } from "./central-lifecycle-records";
import {
  assertReconciledLifecycleStatus,
  assertSameLifecycleEvent,
} from "./central-lifecycle-reconciliation";

/**
 * A terminal closure fence records only the closure revision and participant
 * generation, never the security epoch, so a closed binding's counters cannot
 * be compared with an ordinary status at the same revision. The fence already
 * denies the account; the status only has to reach the floor.
 */
function bindingCounters(
  binding: CentralAccountBinding,
): CentralLifecycleCounters | null {
  if (binding.closedAt !== null) return null;
  return {
    accountRevision: binding.observedAccountRevision,
    securityEpoch: binding.observedSecurityEpoch,
    attachmentGeneration: binding.observedAttachmentGeneration,
  };
}

function eventWhere(event: CentralLifecycleEvent) {
  return {
    authorityId_authorityIncarnation_eventId: {
      authorityId: event.authorityId,
      authorityIncarnation: event.authorityIncarnation,
      eventId: event.eventId,
    },
  };
}

/** Two bounded transactions borrow the existing pool; no transaction owns network IO. */
export class PrismaCentralLifecycleStore implements CentralLifecycleStorePort {
  readonly scope: CentralLifecycleScope;
  private readonly prisma: Pick<
    PrismaCentralSessionQueryClient,
    "$transaction"
  >;

  constructor(
    prisma: PrismaCentralSessionClientSource,
    scope: CentralLifecycleScope,
  ) {
    this.prisma = createCentralSessionQueryClient(prisma);
    this.scope = copyCentralLifecycleScope(scope);
  }

  private transaction<T>(
    reference: CentralLifecycleEvent,
    work: (transaction: PrismaCentralSessionTransaction) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (transaction) => {
        await transaction.$executeRaw`SET LOCAL statement_timeout = '5s'`;
        await transaction.$executeRaw`SET LOCAL lock_timeout = '5s'`;
        await lockAccount(transaction, reference);
        return work(transaction);
      },
      { maxWait: 5_000, timeout: 5_000, isolationLevel: "ReadCommitted" },
    );
  }

  /** Retain denial even when no local account binding or session has ever existed. */
  async receive(input: CentralLifecycleEvent): Promise<"pending" | "applied"> {
    const event = copyCentralLifecycleEvent(input);
    assertCentralLifecycleScope(this.scope, event);
    return this.transaction(event, async (transaction) => {
      const existing = await transaction.centralLifecycleInbox.findUnique({
        where: eventWhere(event),
      });
      if (existing !== null) {
        assertSameLifecycleEvent(existing, event);
        return existing.appliedAt === null ? "pending" : "applied";
      }
      const where = accountWhere(event);
      const floor = await transaction.centralLifecycleFloor.findUnique({
        where,
      });
      assertLifecycleConsumer(floor, this.scope.consumerId);
      const binding = await transaction.centralAccountBinding.findUnique({
        where,
      });
      let next: CentralLifecycleCounters = event;
      const observed = binding === null ? null : bindingCounters(binding);
      if (
        observed !== null &&
        compareCentralLifecycleCounters(next, observed) < 0
      ) {
        next = observed;
      }
      if (floor !== null && compareCentralLifecycleCounters(next, floor) < 0)
        next = floor;
      const now = await databaseTime(transaction);
      const counters = {
        accountRevision: next.accountRevision,
        securityEpoch: next.securityEpoch,
        attachmentGeneration: next.attachmentGeneration,
      };
      if (floor === null) {
        await transaction.centralLifecycleFloor.create({
          data: {
            ...where.authorityId_authorityIncarnation_accountId,
            consumerId: this.scope.consumerId,
            ...counters,
            createdAt: now,
            factsRecordedAt: now,
          },
        });
      } else if (next.accountRevision > floor.accountRevision) {
        await transaction.centralLifecycleFloor.update({
          where,
          data: { ...counters, factsRecordedAt: now },
        });
      }
      await transaction.centralLifecycleInbox.create({
        data: { ...event, receivedAt: now },
      });
      return "pending";
    });
  }

  /** Reconciliation never changes issuance facts, expiry, token digests or terminal closure receipts. */
  async apply(
    input: CentralLifecycleEvent,
    observation: CentralLifecycleObservation,
  ): Promise<void> {
    const event = copyCentralLifecycleEvent(input);
    const status = copyCentralLifecycleStatus(observation.status);
    const expiresAt = new Date(observation.expiresAt.getTime());
    const originalValid = observation.valid.bind(observation);
    assertCentralLifecycleScope(this.scope, event);
    assertCentralLifecycleScope(this.scope, status);
    if (
      status.accountId !== event.accountId ||
      !Number.isSafeInteger(expiresAt.getTime()) ||
      expiresAt <= status.observedAt ||
      expiresAt > status.validUntil
    )
      throw new CentralLifecycleFailure("invalid-evidence");
    await this.transaction(event, async (transaction) => {
      const receipt = await transaction.centralLifecycleInbox.findUnique({
        where: eventWhere(event),
      });
      if (receipt === null)
        throw new CentralLifecycleFailure("receipt-missing");
      assertSameLifecycleEvent(receipt, event);
      if (receipt.appliedAt !== null) return;
      const where = accountWhere(event);
      const floor = await transaction.centralLifecycleFloor.findUniqueOrThrow({
        where,
      });
      assertLifecycleConsumer(floor, this.scope.consumerId);
      assertReconciledLifecycleStatus(floor, status);
      const binding = await transaction.centralAccountBinding.findUnique({
        where,
      });
      const fence = await transaction.centralClosedAccountFence.findUnique({
        where,
      });
      if (
        (fence !== null || binding?.closedAt != null) &&
        status.eligibility !== "closed"
      )
        throw new CentralLifecycleFailure("terminal-conflict");
      const observed = binding === null ? null : bindingCounters(binding);
      if (
        observed !== null &&
        compareCentralLifecycleCounters(status, observed) < 0
      ) {
        throw new CentralLifecycleFailure("stale-status");
      }
      const assertLive = async (): Promise<Date> => {
        const now = await databaseTime(transaction);
        if (!originalValid() || expiresAt <= now) {
          throw new CentralLifecycleFailure("expired-status");
        }
        return now;
      };
      const now = await assertLive();
      await transaction.centralLifecycleFloor.update({
        where,
        data: {
          accountRevision: status.accountRevision,
          securityEpoch: status.securityEpoch,
          attachmentGeneration: status.attachmentGeneration,
          appliedAccountRevision: status.accountRevision,
          eligibility: status.eligibility,
          statusAccountRevision: status.accountRevision,
          authenticationCutoff: status.authenticationCutoff,
          reattachmentCutoff: status.reattachmentCutoff,
          statusObservedAt: status.observedAt,
          factsRecordedAt: now,
        },
      });
      if (binding !== null) {
        // Ordinary CLOSED only denies. Advancing the binding here would block
        // the original terminal receipt's strictly-new closure revision check.
        if (status.eligibility !== "closed") {
          await transaction.centralAccountBinding.update({
            where: { id: binding.id },
            data: {
              observedAccountRevision: status.accountRevision,
              observedSecurityEpoch: status.securityEpoch,
              observedAttachmentGeneration: status.attachmentGeneration,
              factsRecordedAt: now,
            },
          });
        }
        if (status.eligibility !== "active") {
          await transaction.authSession.updateMany({
            where: { bindingId: binding.id, revokedAt: null },
            data: { revokedAt: now },
          });
        } else {
          await transaction.authSession.updateMany({
            where: {
              bindingId: binding.id,
              revokedAt: null,
              OR: [
                { issuedSecurityEpoch: { not: status.securityEpoch } },
                {
                  issuedAttachmentGeneration: {
                    not: status.attachmentGeneration,
                  },
                },
                { authenticatedAt: { lte: status.authenticationCutoff } },
                { authenticatedAt: { lte: status.reattachmentCutoff } },
              ],
            },
            data: { revokedAt: now },
          });
        }
      }
      const appliedAt = await assertLive();
      await transaction.centralLifecycleInbox.update({
        where: eventWhere(event),
        data: { appliedAt, appliedAccountRevision: status.accountRevision },
      });
      await assertLive();
    });
  }
}
