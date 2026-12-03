import { Prisma, type PrismaClient } from "@prisma/client";
import { isPrismaTransactionConflictError } from "../infrastructure/prisma/prisma-review-run-control-utils";
import { describe, expect, it, vi } from "vitest";
import { ReviewRunAuthorizationCreateStatus } from "../application/ports/review-run-authorization-ports";
import {
  canonicalJson,
  ProducerReleaseState,
  ReviewMutationMode,
} from "../domain/review-run-control-types";
import { PrismaReviewRunAuthorizationRepository } from "../infrastructure/prisma/prisma-review-run-authorization-repository";
import { createReviewRunControlTestKit } from "../testing/review-run-control-test-kit";
import { provisionV2AuthorizationContext } from "./fixtures";

// Execute the production transaction callback without opening a database connection.
describe("Prisma selected-release admission precondition", () => {
  it("recognizes the real Prisma 7 adapter's nested serialization code for Skills fence retries", () => {
    const failure = (originalCode: string) =>
      new Prisma.PrismaClientKnownRequestError("Raw query failed", {
        code: "P2010",
        clientVersion: "7.8.0",
        meta: {
          driverAdapterError: {
            cause: {
              originalCode,
              originalMessage:
                "could not serialize access due to concurrent update",
              kind: "TransactionWriteConflict",
            },
          },
        },
      });
    expect(isPrismaTransactionConflictError(failure("40001"))).toBe(true);
    expect(isPrismaTransactionConflictError(failure("40P01"))).toBe(true);
    expect(isPrismaTransactionConflictError(failure("42501"))).toBe(false);
  });
  it.each(["missing", "revoked", "identity drift", "registered", "unmatched"])(
    "checks the attested base inside the transaction: %s",
    async (state) => {
      const kit = createReviewRunControlTestKit();
      const fixture = await provisionV2AuthorizationContext(kit);
      const admit = vi.spyOn(
        kit.store,
        "createOrRestoreReviewRunAuthorizationAtomically",
      );
      await kit.control.authorizations.authorizeReviewRun(
        fixture.authorizeInput,
      );
      const original = admit.mock.calls[0]![0];
      const expectedBase = {
        ...original.fence.producerRelease,
        producerReleaseId: "attested_base",
      };
      const row = {
        ...expectedBase,
        agentProfilesJson: expectedBase.agentProfiles
          ? JSON.stringify(expectedBase.agentProfiles)
          : null,
        state:
          state === "revoked"
            ? ProducerReleaseState.Revoked
            : ProducerReleaseState.Registered,
        runtimeCommitSha:
          state === "identity drift"
            ? "f".repeat(40)
            : expectedBase.runtimeCommitSha,
        reviewInvestigationCapability: null,
        reviewInvestigationCoverageProfileHash: null,
        reviewInvestigationPolicyHash: null,
      };
      const create = vi.fn();
      const furtherFenceRead = new Error("base_precondition_passed");
      const transaction = {
        $queryRaw: vi.fn(schedulingRows),
        $executeRaw: vi.fn(async () => 0),
        repositoryConnection: {
          findFirst: async ({ where }: { where: { id: string } }) => ({
            id: where.id,
          }),
        },
        reviewRunAuthorization: { findUnique: vi.fn(async () => null), create },
        scmRepositoryIdentity: { findUnique: vi.fn(async () => ({})) },
        reviewMutationAuthority: { findUnique: vi.fn(async () => ({})) },
        producerRelease: {
          findUnique: vi.fn(
            async ({ where }: { where: { producerReleaseId: string } }) =>
              where.producerReleaseId === expectedBase.producerReleaseId &&
              state === "missing"
                ? null
                : row,
          ),
        },
        reviewProtocolLimitsV2: {
          findUnique: vi.fn(async () => {
            throw furtherFenceRead;
          }),
        },
      };
      const transact = vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      );
      const repository = new PrismaReviewRunAuthorizationRepository({
        $transaction: transact,
      } as unknown as PrismaClient);
      const result = repository.createOrRestoreReviewRunAuthorizationAtomically(
        {
          candidate: original.candidate,
          fence: {
            ...original.fence,
            ...(state === "unmatched"
              ? {}
              : { expectedBaseProducerRelease: expectedBase }),
          },
        },
      );
      if (state === "registered" || state === "unmatched") {
        // Remaining fence checks still execute; this is not a full admission success mock.
        await expect(result).rejects.toBe(furtherFenceRead);
      } else {
        await expect(result).resolves.toEqual({
          status: ReviewRunAuthorizationCreateStatus.EligibilityChanged,
        });
        expect(
          transaction.reviewProtocolLimitsV2.findUnique,
        ).not.toHaveBeenCalled();
      }
      expect(
        transaction.producerRelease.findUnique.mock.calls.map(
          ([input]) => input.where.producerReleaseId,
        ),
      ).toEqual(
        state === "unmatched"
          ? [original.candidate.producerReleaseId]
          : [
              original.candidate.producerReleaseId,
              expectedBase.producerReleaseId,
            ],
      );
      expect(transact).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: "Serializable",
      });
      expect(create).not.toHaveBeenCalled();
    },
  );
});

/** Execute the production transaction callback and record commit versus rollback.
 * The fake does not convert a false result into rollback: only a thrown failure does. */
async function freshnessFixture(
  expireAt?: "authority" | "authorization" | "outbox",
) {
  const kit = createReviewRunControlTestKit();
  const fixture = await provisionV2AuthorizationContext(kit);
  const admit = vi.spyOn(
    kit.store,
    "createOrRestoreReviewRunAuthorizationAtomically",
  );
  await kit.control.authorizations.authorizeReviewRun(fixture.authorizeInput);
  const original = admit.mock.calls[0]![0];
  const snapshot = canonicalJson({
    snapshotVersion: 3,
    configurationSource: "workspace",
    configurationVersion: 1,
    workspaceConfigurationVersion: 1,
    repositoryConfigurationVersion: null,
    effectivePolicyDigest: `sha256:${"a".repeat(64)}`,
    agent: {
      profileRef: "codex-default",
      agentKind: "codex",
      binarySha256: "a".repeat(64),
      packageVersion: "1.0.0",
      modelTransports: ["account_gateway"],
      contextGateway: true,
      cancellation: true,
    },
    agentProfileDigest: "b".repeat(64),
    producer: {
      producerReleaseId: original.candidate.producerReleaseId,
      actionCommitSha: original.fence.producerRelease.actionCommitSha,
      runtimeCommitSha: original.fence.producerRelease.runtimeCommitSha,
    },
    configurationCanonicalJson: canonicalJson({ schemaVersion: 3 }),
    deadline: original.candidate.maxExpiresAt.toISOString(),
    gateway: {
      providerIndex: 0,
      bindingId: "binding",
      connectionId: "connection",
      bindingRevision: 1,
      policySubject: "binding",
      policyRevision: 1,
      permittedAccountRef: "account",
      profileRef: "profile",
      invocationId: "invocation",
      attemptId: "attempt",
      operationId: "operation",
      limits: {
        requests: 1,
        concurrency: 1,
        requestBytes: 1024,
        outputBytes: 2048,
        tokens: 100,
      },
    },
  });
  const input = {
    ...original,
    candidate: {
      ...original.candidate,
      runtimeSnapshotCanonicalJson: snapshot,
    },
  };
  const release = original.fence.producerRelease;
  let now = 29_999;
  let rollbacks = 0;
  let authorityVersion = input.fence.mutationAuthorityVersion;
  type AuthorizationData = Prisma.ReviewRunAuthorizationUncheckedCreateInput;
  type OutboxData = Prisma.OutboxEventUncheckedCreateInput;
  let committedAuthorizations: AuthorizationData[] = [];
  let committedOutbox: OutboxData[] = [];
  const authorizationWrites: AuthorizationData[] = [];
  const outboxWrites: OutboxData[] = [];
  const failures: { error: unknown; afterRollback?: () => void }[] = [];
  let lostCommitAcknowledgment: Error | undefined;
  const writes: string[] = [];
  const runtimeFence = vi.fn(async () => true);
  const fresh = vi.fn(() => now < 30_000);
  const transact = vi.fn(
    async <T>(callback: (transaction: unknown) => Promise<T>) => {
      const failure = failures.shift();
      const authorizations = [...committedAuthorizations];
      const outbox = [...committedOutbox];
      const transaction = {
        $queryRaw: schedulingRows,
        $executeRaw: vi.fn(async () => 0),
        repositoryConnection: {
          findFirst: async ({ where }: { where: { id: string } }) => ({
            id: where.id,
          }),
        },
        reviewRunAuthorization: {
          findUnique: async ({
            where,
          }: {
            where: { oidcReplayKeyHash?: string; authorizationId?: string };
          }) =>
            authorizations.find((row) =>
              where.authorizationId
                ? row.authorizationId === where.authorizationId
                : row.oidcReplayKeyHash === where.oidcReplayKeyHash,
            ) ?? null,
          findFirst: async () => authorizations[0] ?? null,
          create: async ({ data }: { data: AuthorizationData }) => {
            writes.push("authorization");
            authorizationWrites.push(data);
            authorizations.push(data);
            if (expireAt === "authorization") now = 30_000;
            return data;
          },
        },
        outboxEvent: {
          findUnique: async () => outbox[0] ?? null,
          create: async ({ data }: { data: OutboxData }) => {
            writes.push("outbox");
            outboxWrites.push(data);
            outbox.push(data);
            if (expireAt === "outbox") now = 30_000;
            return data;
          },
        },
        scmRepositoryIdentity: {
          findUnique: async () => ({
            version: input.fence.repositoryIdentityVersion,
            currentWorkspaceId: input.candidate.workspaceId,
            currentRepositoryConnectionId:
              input.candidate.repositoryConnectionId,
          }),
        },
        reviewMutationAuthority: {
          findUnique: async () => {
            if (expireAt === "authority") now = 30_000;
            return {
              version: authorityVersion,
              mode: ReviewMutationMode.V2Active,
              epoch: input.candidate.mutationEpoch,
            };
          },
        },
        producerRelease: {
          findUnique: async () => ({
            ...release,
            agentProfilesJson: release.agentProfiles
              ? JSON.stringify(release.agentProfiles)
              : null,
            reviewInvestigationCapability: null,
            reviewInvestigationCoverageProfileHash: null,
            reviewInvestigationPolicyHash: null,
          }),
        },
        reviewProtocolLimitsV2: {
          findUnique: async () => ({
            limitsDigest: input.fence.protocolLimitsDigest,
          }),
        },
        reviewOperationalSloProfileV2: {
          findUnique: async () => ({
            sloDigest: input.fence.operationalSloDigest,
          }),
        },
        reviewSafetyPolicy: {
          findMany: async () => {
            const versions =
              input.fence.safetySnapshot.capabilityDecisions.find(
                (decision) => decision.capability === "run_authorization_v2",
              )!.contributingPolicyVersions;
            return versions.map((entry) => {
              const [policyId, version, rolloutMode] = entry.split(":");
              return {
                policyId,
                version: Number(version),
                rolloutMode,
                policyScope: "global",
              };
            });
          },
        },
        reviewSafetyEmergencyControl: {
          findMany: async () => {
            const [emergencyControlId, version, state] =
              input.fence.safetySnapshot.emergencyVersionVector[0]!.split(":");
            return [
              {
                emergencyControlId,
                version: Number(version),
                stopped: state === "stopped",
                policyScope: "global",
                workspaceId: null,
                repositoryConnectionId: null,
                scmRepositoryIdentityId: null,
              },
            ];
          },
        },
      };
      let result: T;
      try {
        result = await callback(transaction);
        if (failure) throw failure.error;
      } catch (error) {
        rollbacks++;
        failure?.afterRollback?.();
        throw error;
      }
      committedAuthorizations = authorizations;
      committedOutbox = outbox;
      // A transport failure after commit does not prove rollback and must not
      // cause the repository to execute another transaction automatically.
      if (lostCommitAcknowledgment) {
        const error = lostCommitAcknowledgment;
        lostCommitAcknowledgment = undefined;
        throw error;
      }
      return result;
    },
  );
  const repository = new PrismaReviewRunAuthorizationRepository(
    { $transaction: transact } as unknown as PrismaClient,
    runtimeFence,
    fresh,
  );
  return {
    repository,
    input,
    fresh,
    runtimeFence,
    transact,
    writes,
    authorizationWrites,
    outboxWrites,
    failNextTransaction(error: unknown, afterRollback?: () => void) {
      failures.push({
        error,
        ...(afterRollback === undefined ? {} : { afterRollback }),
      });
    },
    loseNextCommitAcknowledgment(error: Error) {
      lostCommitAcknowledgment = error;
    },
    changeAuthority() {
      authorityVersion++;
    },
    expire() {
      now = 30_000;
    },
    committed() {
      return {
        authorizations: committedAuthorizations.length,
        outbox: committedOutbox.length,
        rollbacks,
      };
    },
  };
}

function prismaTransactionFailure(
  code: string,
  meta?: Record<string, unknown>,
): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError("transaction failed", {
    code,
    clientVersion: "7.9.0",
    ...(meta === undefined ? {} : { meta }),
  });
}

function driverAdapterFailure(cause: Record<string, unknown>): Error {
  return Object.assign(new Error("adapter transaction failed"), {
    name: "DriverAdapterError",
    cause,
  });
}

describe("atomic authorization transaction retries", () => {
  it.each([
    { label: "P2034", error: prismaTransactionFailure("P2034") },
    {
      label: "raw serialization",
      error: prismaTransactionFailure("P2010", { code: "40001" }),
    },
    {
      label: "raw deadlock",
      error: prismaTransactionFailure("P2010", { code: "40P01" }),
    },
    {
      label: "nested adapter serialization",
      error: prismaTransactionFailure("P2010", {
        driverAdapterError: { cause: { originalCode: "40001" } },
      }),
    },
    {
      label: "nested adapter with N/A outer code",
      error: prismaTransactionFailure("P2010", {
        code: "N/A",
        driverAdapterError: { cause: { originalCode: "40001" } },
      }),
    },
    {
      label: "nested adapter deadlock",
      error: prismaTransactionFailure("P2010", {
        driverAdapterError: { cause: { originalCode: "40P01" } },
      }),
    },
    {
      label: "ORM deadlock",
      error: prismaTransactionFailure("P2039", {
        driverAdapterError: {
          cause: { kind: "postgres", originalCode: "40P01" },
        },
      }),
    },
    {
      label: "direct adapter serialization",
      error: driverAdapterFailure({
        kind: "TransactionWriteConflict",
        originalCode: "40001",
      }),
    },
    {
      label: "direct adapter deadlock",
      error: driverAdapterFailure({
        kind: "TransactionWriteConflict",
        originalCode: "40P01",
      }),
    },
    {
      label: "direct adapter write conflict without SQLSTATE",
      error: driverAdapterFailure({ kind: "TransactionWriteConflict" }),
    },
  ])(
    "retries the rolled-back transaction for $label with one durable authorization and event",
    async ({ error }) => {
      const f = await freshnessFixture();
      const originalInput = structuredClone(f.input);
      f.failNextTransaction(error);
      await expect(
        f.repository.createOrRestoreReviewRunAuthorizationAtomically(f.input),
      ).resolves.toMatchObject({
        status: ReviewRunAuthorizationCreateStatus.Created,
        authorization: {
          authorizationId: f.input.candidate.authorizationId,
          createdAt: f.input.candidate.createdAt,
          expiresAt: f.input.candidate.expiresAt,
          maxExpiresAt: f.input.candidate.maxExpiresAt,
        },
      });
      expect(f.transact).toHaveBeenCalledTimes(2);
      expect(f.transact).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: "Serializable",
      });
      expect(f.runtimeFence).toHaveBeenCalledTimes(2);
      expect(f.fresh).toHaveBeenCalledTimes(2);
      expect(f.authorizationWrites).toHaveLength(2);
      expect(f.authorizationWrites[0]).toEqual(f.authorizationWrites[1]);
      expect(f.outboxWrites).toHaveLength(2);
      expect(f.outboxWrites[0]).toEqual(f.outboxWrites[1]);
      expect(f.input).toEqual(originalInput);
      expect(f.committed()).toEqual({
        authorizations: 1,
        outbox: 1,
        rollbacks: 1,
      });
    },
  );

  it.each([
    { label: "transaction timeout", error: prismaTransactionFailure("P2028") },
    { label: "unique violation", error: prismaTransactionFailure("P2002") },
    {
      label: "ORM connection failure with deadlock diagnostic text",
      error: prismaTransactionFailure("P2039", {
        driverAdapterError: { cause: { originalCode: "08006" } },
        message: "deadlock detected 40P01",
      }),
    },
    {
      label: "ORM wrapper without driver SQLSTATE",
      error: prismaTransactionFailure("P2039", { code: "40P01" }),
    },
    {
      label: "ORM wrapper with contradictory SQLSTATE",
      error: prismaTransactionFailure("P2039", {
        code: "40001",
        driverAdapterError: { cause: { originalCode: "40P01" } },
      }),
    },
    {
      label: "ORM wrapper without a deadlock",
      error: prismaTransactionFailure("P2039", {
        driverAdapterError: { cause: { originalCode: "40001" } },
      }),
    },
    {
      label: "untyped ORM error",
      error: Object.assign(new Error("40P01"), {
        code: "P2039",
        meta: { driverAdapterError: { cause: { originalCode: "40P01" } } },
      }),
    },
    {
      label: "permission failure",
      error: prismaTransactionFailure("P2010", { code: "42501" }),
    },
    {
      label: "false SQLSTATE in diagnostic text",
      error: prismaTransactionFailure("P2010", {
        code: "23505",
        message: "duplicate key 40001",
      }),
      eligibilityChanged: true,
    },
    {
      label: "contradictory SQLSTATE metadata",
      error: prismaTransactionFailure("P2010", {
        code: "23505",
        driverAdapterError: { cause: { originalCode: "40001" } },
      }),
      eligibilityChanged: true,
    },
    {
      label: "adapter write conflict with connection failure SQLSTATE",
      error: driverAdapterFailure({
        kind: "TransactionWriteConflict",
        originalCode: "08006",
      }),
    },
    {
      label: "adapter without a write conflict kind",
      error: driverAdapterFailure({ originalCode: "40001" }),
    },
    {
      label: "untyped error code",
      error: Object.assign(new Error("P2034"), { code: "P2034" }),
    },
    {
      label: "network failure",
      error: Object.assign(new Error("socket closed"), { code: "ECONNRESET" }),
    },
    {
      label: "domain failure",
      error: new Error("authorization_fence_changed"),
    },
  ])("does not retry $label", async ({ error, eligibilityChanged }) => {
    const f = await freshnessFixture();
    f.failNextTransaction(error);
    const result = f.repository.createOrRestoreReviewRunAuthorizationAtomically(
      f.input,
    );
    // Preserve the prior public mapping without using its broad diagnostic
    // match as proof that repeating the SQL transaction is safe.
    if (eligibilityChanged)
      await expect(result).resolves.toEqual({
        status: ReviewRunAuthorizationCreateStatus.EligibilityChanged,
      });
    else await expect(result).rejects.toBe(error);
    expect(f.transact).toHaveBeenCalledOnce();
    expect(f.committed()).toEqual({
      authorizations: 0,
      outbox: 0,
      rollbacks: 1,
    });
  });

  it("does not repeat an unknown commit; an explicit replay restores the durable winner", async () => {
    const f = await freshnessFixture();
    const error = Object.assign(new Error("commit acknowledgment lost"), {
      code: "ECONNRESET",
    });
    f.loseNextCommitAcknowledgment(error);
    await expect(
      f.repository.createOrRestoreReviewRunAuthorizationAtomically(f.input),
    ).rejects.toBe(error);
    expect(f.transact).toHaveBeenCalledOnce();
    expect(f.committed()).toEqual({
      authorizations: 1,
      outbox: 1,
      rollbacks: 0,
    });
    f.expire();
    await expect(
      f.repository.createOrRestoreReviewRunAuthorizationAtomically(f.input),
    ).resolves.toMatchObject({
      status: ReviewRunAuthorizationCreateStatus.Restored,
      authorization: { authorizationId: f.input.candidate.authorizationId },
    });
    expect(f.runtimeFence).toHaveBeenCalledOnce();
    expect(f.fresh).toHaveBeenCalledOnce();
    expect(f.writes).toEqual(["authorization", "outbox"]);
    expect(f.committed()).toEqual({
      authorizations: 1,
      outbox: 1,
      rollbacks: 0,
    });
  });

  it("rereads the admission fence after rollback and stops when authority changes", async () => {
    const f = await freshnessFixture();
    f.failNextTransaction(prismaTransactionFailure("P2034"), f.changeAuthority);
    await expect(
      f.repository.createOrRestoreReviewRunAuthorizationAtomically(f.input),
    ).resolves.toEqual({
      status: ReviewRunAuthorizationCreateStatus.EligibilityChanged,
    });
    expect(f.transact).toHaveBeenCalledTimes(2);
    expect(f.runtimeFence).toHaveBeenCalledTimes(2);
    expect(f.fresh).toHaveBeenCalledOnce();
    expect(f.writes).toEqual(["authorization", "outbox"]);
    expect(f.committed()).toEqual({
      authorizations: 0,
      outbox: 0,
      rollbacks: 1,
    });
  });

  it("does not retry a runtime fence refusal returned by the next transaction", async () => {
    const f = await freshnessFixture();
    f.runtimeFence.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    f.failNextTransaction(prismaTransactionFailure("P2034"));
    await expect(
      f.repository.createOrRestoreReviewRunAuthorizationAtomically(f.input),
    ).resolves.toEqual({
      status: ReviewRunAuthorizationCreateStatus.EligibilityChanged,
    });
    expect(f.transact).toHaveBeenCalledTimes(2);
    expect(f.runtimeFence).toHaveBeenCalledTimes(2);
    expect(f.writes).toEqual(["authorization", "outbox"]);
    expect(f.committed()).toEqual({
      authorizations: 0,
      outbox: 0,
      rollbacks: 1,
    });
  });

  it("rolls back the retry when native freshness expires without extending deadlines", async () => {
    const f = await freshnessFixture();
    const originalInput = structuredClone(f.input);
    f.failNextTransaction(prismaTransactionFailure("P2034"), f.expire);
    await expect(
      f.repository.createOrRestoreReviewRunAuthorizationAtomically(f.input),
    ).resolves.toEqual({
      status: ReviewRunAuthorizationCreateStatus.EligibilityChanged,
    });
    expect(f.transact).toHaveBeenCalledTimes(2);
    expect(f.runtimeFence).toHaveBeenCalledTimes(2);
    expect(f.fresh).toHaveBeenCalledTimes(2);
    expect(f.authorizationWrites[0]).toEqual(f.authorizationWrites[1]);
    expect(f.input).toEqual(originalInput);
    expect(f.committed()).toEqual({
      authorizations: 0,
      outbox: 0,
      rollbacks: 2,
    });
  });

  it("preserves exact persisted replay across a conflict after native freshness expires", async () => {
    const f = await freshnessFixture();
    await f.repository.createOrRestoreReviewRunAuthorizationAtomically(f.input);
    f.expire();
    f.failNextTransaction(prismaTransactionFailure("P2034"));
    await expect(
      f.repository.createOrRestoreReviewRunAuthorizationAtomically(f.input),
    ).resolves.toMatchObject({
      status: ReviewRunAuthorizationCreateStatus.Restored,
      authorization: { authorizationId: f.input.candidate.authorizationId },
    });
    expect(f.transact).toHaveBeenCalledTimes(3);
    expect(f.runtimeFence).toHaveBeenCalledOnce();
    expect(f.fresh).toHaveBeenCalledOnce();
    expect(f.writes).toEqual(["authorization", "outbox"]);
    expect(f.committed()).toEqual({
      authorizations: 1,
      outbox: 1,
      rollbacks: 1,
    });
  });

  it.each([
    ["serialization", prismaTransactionFailure("P2034")],
    [
      "ORM deadlock",
      prismaTransactionFailure("P2039", {
        driverAdapterError: {
          cause: { kind: "postgres", originalCode: "40P01" },
        },
      }),
    ],
  ])("stops after five proven %s rollbacks", async (_label, failure) => {
    const f = await freshnessFixture();
    for (let attempt = 0; attempt < 5; attempt++)
      f.failNextTransaction(failure);
    await expect(
      f.repository.createOrRestoreReviewRunAuthorizationAtomically(f.input),
    ).resolves.toEqual({
      status: ReviewRunAuthorizationCreateStatus.EligibilityChanged,
    });
    expect(f.transact).toHaveBeenCalledTimes(5);
    expect(f.runtimeFence).toHaveBeenCalledTimes(5);
    expect(f.committed()).toEqual({
      authorizations: 0,
      outbox: 0,
      rollbacks: 5,
    });
  });
});

it.each(["authority", "authorization", "outbox"] as const)(
  "rolls back the actual admission callback when qualification expires during later %s SQL",
  async (phase) => {
    const f = await freshnessFixture(phase);
    expect(
      await f.repository.createOrRestoreReviewRunAuthorizationAtomically(
        f.input,
      ),
    ).toEqual({
      status: ReviewRunAuthorizationCreateStatus.EligibilityChanged,
    });
    expect(f.runtimeFence).toHaveBeenCalledOnce();
    expect(f.fresh).toHaveBeenCalledOnce();
    expect(f.writes).toEqual(["authorization", "outbox"]);
    expect(f.committed()).toEqual({
      authorizations: 0,
      outbox: 0,
      rollbacks: 1,
    });
  },
);

it("keeps exact persisted replay independent of expired native qualification", async () => {
  const f = await freshnessFixture();
  expect(
    (
      await f.repository.createOrRestoreReviewRunAuthorizationAtomically(
        f.input,
      )
    ).status,
  ).toBe(ReviewRunAuthorizationCreateStatus.Created);
  f.expire();
  expect(
    (
      await f.repository.createOrRestoreReviewRunAuthorizationAtomically(
        f.input,
      )
    ).status,
  ).toBe(ReviewRunAuthorizationCreateStatus.Restored);
  expect(f.runtimeFence).toHaveBeenCalledOnce();
  expect(f.fresh).toHaveBeenCalledOnce();
  expect(f.committed()).toEqual({ authorizations: 1, outbox: 1, rollbacks: 0 });
});

it("keeps legacy admissions without a runtime snapshot outside the native final validator", async () => {
  const f = await freshnessFixture();
  f.expire();
  expect(
    (
      await f.repository.createOrRestoreReviewRunAuthorizationAtomically({
        ...f.input,
        candidate: { ...f.input.candidate, runtimeSnapshotCanonicalJson: null },
      })
    ).status,
  ).toBe(ReviewRunAuthorizationCreateStatus.Created);
  expect(f.runtimeFence).not.toHaveBeenCalled();
  expect(f.fresh).not.toHaveBeenCalled();
  expect(f.committed()).toEqual({ authorizations: 1, outbox: 1, rollbacks: 0 });
});

function schedulingRows(
  query: TemplateStringsArray | Prisma.Sql,
  ...values: unknown[]
) {
  const text = Array.isArray(query)
    ? query.join("")
    : (query as Prisma.Sql).sql;
  const parameters = Array.isArray(query)
    ? values
    : (query as Prisma.Sql).values;
  const scopeKey = parameters.find(
    (value) => typeof value === "string" && value.startsWith("repo:"),
  );
  return Promise.resolve(
    text.includes('FROM "ReviewSchedulingPause"')
      ? [
          { scopeKey: "workspace", paused: false },
          { scopeKey, paused: false },
        ]
      : [],
  );
}
