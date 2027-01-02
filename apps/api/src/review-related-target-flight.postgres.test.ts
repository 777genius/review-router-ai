import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";
import {
  AcquireOrJoinInvocationFlight,
  ReviewInvocationLeasePurpose,
} from "@reviewrouter/features-review-executions";
import {
  lockReviewExecutionScopeForStaged,
  PrismaReviewExecutionStore,
} from "@reviewrouter/features-review-executions/composition";
import { createReviewMemoryInputAdmission } from "./review-memory-admission";
import { reviewMemoryBinding } from "./review-memory-wire";
import {
  memoryKnowledgeDigest,
  memoryKnowledgeScopeKey,
} from "../../../packages/features/memory/src/domain/memory-knowledge";
import { defaultMemoryPolicyConfig } from "../../../packages/features/memory/src/application/ports/memory-policy-config-port";
import {
  createPrismaReviewRunControlRepositories,
  PrismaLockedReviewRunPrincipalReader,
} from "@reviewrouter/features-review-run-control/composition";
import { createReviewRunControlTestKit } from "@reviewrouter/features-review-run-control/testing";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import { createReviewDispatchDatabaseFixture } from "./test-support/review-dispatch-database-fixture";

const url = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
describe.skipIf(!url)("guarded flight on PostgreSQL", () => {
  it("preserves owner replay and join and denies replay after revoke", async () => {
    const prefix = `r01-flight-${randomUUID()}`;
    const fixture = await createReviewDispatchDatabaseFixture(url!, prefix, {
      skipInitialLease: true,
    });
    const { prisma, executionId, scope } = fixture;
    const generation = `${prefix}-memory`;
    const memoryScope = {
      kind: "workspace" as const,
      workspaceId: scope.workspaceId,
    };
    const memoryScopeKey = memoryKnowledgeScopeKey(memoryScope);
    const memoryHash = hash(`${prefix}-memory-snapshot`);
    try {
      const repositories = createPrismaReviewRunControlRepositories(prisma);
      const auth =
        await repositories.authorizations.findReviewRunAuthorizationById(
          `${prefix}-auth`,
        );
      if (!auth) throw new Error("missing_authorization");
      const expiresAt = new Date(Date.now() + 120_000);
      await prisma.memoryKnowledgeMaintenanceFence.create({
        data: {
          generation,
          epoch: 0n,
          paused: false,
          actor: "fixture",
          updatedAt: new Date(),
        },
      });
      await prisma.memoryKnowledgeScopeState.create({
        data: {
          generation,
          scopeKey: memoryScopeKey,
          workspaceId: scope.workspaceId,
          epoch: 1n,
          updatedAt: new Date(),
        },
      });
      await prisma.memoryKnowledgeBundleReceipt.create({
        data: {
          id: randomUUID(),
          authorizationId: auth.authorizationId,
          workspaceId: scope.workspaceId,
          bindingDigest: memoryKnowledgeDigest(reviewMemoryBinding(auth)),
          snapshotHash: memoryHash,
          receipt: {
            generation,
            bundleHash: hash("bundle"),
            expiresAt: expiresAt.toISOString(),
            scopes: [{ scope: memoryScope, epoch: "1", entries: [] }],
          },
          policyVersion: 1,
          eligibilityEpoch: "epoch",
          expiresAt,
        },
      });
      const memory = createReviewMemoryInputAdmission({
        enabled: true,
        generation,
        policy: { getPolicy: async () => defaultMemoryPolicyConfig },
      } as never);
      const executions = new PrismaReviewExecutionStore(prisma, {
        inputAdmission: memory,
      });
      const kit = createReviewRunControlTestKit({ now: new Date() });
      const bearer = (await kit.tokens.issue(auth)).token;
      const reader = new PrismaLockedReviewRunPrincipalReader(kit.tokens);
      const principal = await reader.preflight(bearer);
      let lockCount = 0,
        validateCount = 0,
        holdNext = false;
      let entered!: () => void, release!: () => void;
      const held = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const resume = new Promise<void>((resolve) => {
        release = resolve;
      });
      const internal = {
        guard: {
          lock: async (value: unknown) => {
            const tx = value as Prisma.TransactionClient;
            await acquireCurrentScopeGuards(tx, [
              {
                scope: "repository",
                mode: "shared",
                workspaceId: scope.workspaceId,
                repositoryId: scope.repositoryConnectionId,
              },
            ]);
            await reader.lockCommandAdvisory(tx, principal);
            await lockReviewExecutionScopeForStaged(tx, scope);
            const locked = await reader.lock(tx, principal);
            lockCount++;
            return {
              validate: async (rawTx: unknown) => {
                const t = rawTx as Prisma.TransactionClient;
                const [sample] = await t.$queryRaw<
                  readonly { now: Date }[]
                >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
                locked.assert(Math.max(sample!.now.getTime(), Date.now()));
                validateCount++;
                if (holdNext) {
                  entered();
                  await resume;
                }
              },
              close: () => locked.close(),
            };
          },
        },
      };
      const now = new Date();
      const command = {
        scope,
        executionId,
        workSlotId: "discovery",
        purpose: ReviewInvocationLeasePurpose.ProviderExecution,
        providerInvocationKey: hash(`${prefix}-invocation-0`),
        preparedManifestKey: hash(`${prefix}-manifest-0`),
        preparedManifestCanonicalJson: canonicalJson({
          taskKindSet: ["finding_discovery"],
          providerRequestEnvelopeHash: hash("request"),
          memoryBundleHash: memoryHash,
        }),
        providerVoteIdentityHash: hash(`${prefix}-vote`),
        leaseId: `${prefix}-lease`,
        attemptId: `${prefix}-attempt`,
        sourceObservationId: null,
        acquireRequestIdHash: hash("request-id"),
        acquireRequestHash: hash("request-body"),
        ownerIdHash: hash("owner"),
        leaseCapabilityId: `${prefix}-cap`,
        capabilitySigningKeyId: "test-key",
        leaseSafetyDecisionHash: hash("safety"),
        now,
        expiresAt: new Date(now.getTime() + 60_000),
        resultReportUntil: new Date(now.getTime() + 120_000),
        retainUntil: new Date(now.getTime() + 600_000),
        limits: {
          profileId: `${prefix}-limits`,
          maxWorkSlots: 200,
          maxAttemptBudget: 4,
          maxProjectionBytes: 2_000_000,
          maxFindingCount: 2_000,
          maxLeaseDurationMs: 600_000,
          maxResultReportDurationMs: 600_000,
        },
      };
      const flights = new AcquireOrJoinInvocationFlight(
        executions,
        executions,
        executions,
      );
      const owner = await flights.execute(command, internal);
      expect(owner.status).toBe("owner_acquired");
      const replay = await flights.execute(command, internal);
      expect(replay.status).toBe("owner_restored");
      expect(replay.flight?.ownerLeaseId).toBe(owner.flight?.ownerLeaseId);
      expect(lockCount).toBe(2);
      expect(validateCount).toBe(2);
      const joined = await flights.execute(
        {
          ...command,
          acquireRequestIdHash: hash("other-request"),
          ownerIdHash: hash("other-owner"),
          leaseId: `${prefix}-other`,
          attemptId: `${prefix}-other-attempt`,
        },
        internal,
      );
      expect(joined.status).toBe("joined");
      expect(lockCount).toBe(2);
      holdNext = true;
      const concurrentReplay = flights.execute(command, internal);
      await held;
      const client = new pg.Client({ connectionString: url! });
      await client.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL lock_timeout = '150ms'");
        await expect(
          client.query(
            'UPDATE "ReviewRunAuthorization" SET state = $1 WHERE "authorizationId" = $2',
            ["revoked", auth.authorizationId],
          ),
        ).rejects.toMatchObject({ code: "55P03" });
        await client.query("ROLLBACK");
        await client.query("BEGIN");
        await client.query("SET LOCAL lock_timeout = '150ms'");
        await expect(
          client.query(
            'UPDATE "MemoryKnowledgeScopeState" SET epoch=epoch+1 WHERE generation=$1 AND "scopeKey"=$2',
            [generation, memoryScopeKey],
          ),
        ).rejects.toMatchObject({ code: "55P03" });
        await client.query("ROLLBACK");
      } finally {
        await client.end();
        release();
      }
      expect((await concurrentReplay).status).toBe("owner_restored");
      holdNext = false;
      await prisma.memoryKnowledgeScopeState.update({
        where: {
          generation_scopeKey: { generation, scopeKey: memoryScopeKey },
        },
        data: { epoch: 2n },
      });
      expect((await flights.execute(command, internal)).status).toBe(
        "input_stale",
      );
      await prisma.reviewRunAuthorization.update({
        where: { authorizationId: auth.authorizationId },
        data: { state: "revoked", revokedAt: new Date() },
      });
      await expect(flights.execute(command, internal)).rejects.toThrow();
      expect(
        await prisma.reviewInvocationLeaseV2.count({ where: { executionId } }),
      ).toBe(1);
    } finally {
      await prisma.memoryKnowledgeBundleReceipt.deleteMany({
        where: { authorizationId: `${prefix}-auth` },
      });
      await prisma.memoryKnowledgeScopeState.deleteMany({
        where: { generation },
      });
      await prisma.memoryKnowledgeMaintenanceFence.deleteMany({
        where: { generation },
      });
      await fixture.dispose();
    }
  });
});
