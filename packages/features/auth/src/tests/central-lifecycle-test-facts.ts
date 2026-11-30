import { randomBytes, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type {
  CentralLifecycleEvent,
  CentralLifecycleStatus,
} from "../domain/central-lifecycle";
import {
  observeCentralLifecycleStatus,
  type CentralLifecycleObservation,
} from "../domain/central-lifecycle-observation";
import type {
  CentralAdmissionFacts,
  CentralSessionFacts,
} from "../domain/central-session";
import {
  centralTestConsumerId,
  type CentralSessionTestDatabase,
} from "./central-session-postgres-fixture";

/** Explicit TEST boundary facts; these helpers do not claim public transport authentication. */
export function lifecycleEvent(
  admission: CentralAdmissionFacts,
  change: Partial<CentralLifecycleEvent> = {},
): CentralLifecycleEvent {
  return {
    authorityId: admission.authorityId,
    authorityIncarnation: admission.authorityIncarnation,
    consumerId: centralTestConsumerId,
    accountId: admission.accountId,
    accountRevision: admission.accountRevision,
    securityEpoch: admission.securityEpoch,
    attachmentGeneration: admission.attachmentGeneration,
    contractName: "identity.account.lifecycle",
    contractVersion: 1,
    eventId: randomUUID(),
    kind: "eligibility-changed",
    occurredAt: new Date(),
    ...change,
  };
}

export async function lifecycleObservation(
  sql: Pool,
  event: CentralLifecycleEvent,
  change: Partial<CentralLifecycleStatus> = {},
): Promise<CentralLifecycleObservation> {
  const started = performance.now();
  const result = await sql.query<{ now: Date }>(
    "SELECT clock_timestamp() AS now",
  );
  const now = result.rows[0]?.now;
  if (!(now instanceof Date))
    throw new Error("lifecycle_test_database_clock_required");
  return observeCentralLifecycleStatus(
    {
      authorityId: event.authorityId,
      authorityIncarnation: event.authorityIncarnation,
      consumerId: event.consumerId,
      accountId: event.accountId,
      accountRevision: event.accountRevision,
      securityEpoch: event.securityEpoch,
      attachmentGeneration: event.attachmentGeneration,
      eligibility: "active",
      authenticationCutoff: new Date(0),
      reattachmentCutoff: new Date(0),
      observedAt: now,
      validUntil: new Date(now.getTime() + 30_000),
      ...change,
    },
    started,
    {
      monotonicMilliseconds: () => performance.now(),
      wallMilliseconds: () => Date.now(),
    },
    {
      maximumStatusAgeMilliseconds: 60_000,
      clockUncertaintyMilliseconds: 1_000,
    },
  );
}

export async function issueLifecycleTestSession(
  database: CentralSessionTestDatabase,
  admission: CentralAdmissionFacts,
  choice: "explicit-new" | "existing-bound" = "explicit-new",
): Promise<CentralSessionFacts> {
  let issued: CentralSessionFacts | undefined;
  const committed = await database.store.withLogin(
    admission,
    choice,
    async (transaction) => {
      const owner =
        (await transaction.findBoundUser()) ??
        (await transaction.createNewUser());
      issued = await transaction.issueSession({
        tokenDigest: randomBytes(32).toString("hex"),
        userId: owner.userId,
        requestedExpiresAt: new Date(Date.now() + 120_000),
      });
      return true;
    },
  );
  if (!committed || issued === undefined)
    throw new Error("lifecycle_test_session_not_committed");
  return issued;
}

export function lifecycleAccountWhere(event: CentralLifecycleEvent) {
  return {
    authorityId_authorityIncarnation_accountId: {
      authorityId: event.authorityId,
      authorityIncarnation: event.authorityIncarnation,
      accountId: event.accountId,
    },
  };
}

export function lifecycleReceiptWhere(event: CentralLifecycleEvent) {
  return {
    authorityId_authorityIncarnation_eventId: {
      authorityId: event.authorityId,
      authorityIncarnation: event.authorityIncarnation,
      eventId: event.eventId,
    },
  };
}

export function lifecycleLockKey(event: CentralLifecycleEvent): string {
  return JSON.stringify([
    "auth-central-account-v1",
    event.authorityId,
    event.authorityIncarnation,
    event.accountId,
  ]);
}
