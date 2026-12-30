import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";
import { lockReviewExecutionScopeForStaged } from "@reviewrouter/features-review-executions/composition";
import {
  PrismaLockedReviewRunPrincipalReader,
  createPrismaReviewRunControlRepositories,
} from "@reviewrouter/features-review-run-control/composition";
import { createReviewRunControlTestKit } from "@reviewrouter/features-review-run-control/testing";
import { createReviewDispatchDatabaseFixture } from "./test-support/review-dispatch-database-fixture";
import { stageAcceptedDiscoveryFixture } from "./test-support/staged-pair-plan-fixture";
import { assertFreshRelatedTargetLeaseState } from "./review-related-target-fresh-attachment";
const url = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
describe.skipIf(!url)(
  "guarded fresh attachment transaction on PostgreSQL",
  () => {
    it("rolls back guard denial and rechecks authority for attachment and replay", async () => {
      const prefix = `r01-attach-${randomUUID()}`;
      const f = await createReviewDispatchDatabaseFixture(url!, prefix, {
        skipInitialLease: true,
      });
      let staged:
        | { observationId: string; observationRefId: string }
        | undefined;
      try {
        const claim = await f.acquireClaim(0);
        staged = await stageAcceptedDiscoveryFixture(f.prisma, claim);
        await f.prisma.reviewExecutionWorkSlotV2.update({
          where: {
            executionId_workSlotId: {
              executionId: f.executionId,
              workSlotId: "discovery",
            },
          },
          data: {
            state: "leased",
            activeLeaseId: claim.leaseId,
            acceptedObservationRefId: null,
          },
        });
        await f.prisma.reviewExecutionObservationRefV2.delete({
          where: { observationRefId: staged.observationRefId },
        });
        const o = await f.prisma.reviewEvidenceObservation.findUniqueOrThrow({
          where: { observationId: staged.observationId },
        });
        const auth = await createPrismaReviewRunControlRepositories(
          f.prisma,
        ).authorizations.findReviewRunAuthorizationById(claim.authorizationId);
        if (!auth) throw new Error("missing_test_auth");
        const kit = createReviewRunControlTestKit({ now: new Date() });
        const reader = new PrismaLockedReviewRunPrincipalReader(kit.tokens);
        const principal = await reader.preflight(
          (await kit.tokens.issue(auth)).token,
        );
        let deny = true,
          validations = 0,
          enforceSourceState = false,
          pause = false;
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
                  workspaceId: f.scope.workspaceId,
                  repositoryId: f.scope.repositoryConnectionId,
                },
              ]);
              await reader.lockCommandAdvisory(tx, principal);
              await lockReviewExecutionScopeForStaged(tx, f.scope);
              const locked = await reader.lock(tx, principal);
              return {
                validate: async (raw: unknown) => {
                  const t = raw as Prisma.TransactionClient;
                  const [sample] = await t.$queryRaw<
                    readonly { now: Date }[]
                  >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
                  locked.assert(Math.max(sample!.now.getTime(), Date.now()));
                  validations++;
                  if (deny) throw new Error("fixture_guard_denied");
                  if (pause) {
                    pause = false;
                    entered();
                    await resume;
                  }
                  if (enforceSourceState) {
                    const slot =
                      await t.reviewExecutionWorkSlotV2.findUniqueOrThrow({
                        where: {
                          executionId_workSlotId: {
                            executionId: f.executionId,
                            workSlotId: "discovery",
                          },
                        },
                      });
                    const lease =
                      await t.reviewInvocationLeaseV2.findUniqueOrThrow({
                        where: { leaseId: claim.leaseId },
                      });
                    assertFreshRelatedTargetLeaseState({
                      slotState: slot.state,
                      activeLeaseId: slot.activeLeaseId,
                      acceptedObservationRefId: slot.acceptedObservationRefId,
                      expectedRefId: staged!.observationRefId,
                      leaseId: lease.leaseId,
                      leaseState: lease.state,
                      expiresAt: lease.expiresAt,
                      now: sample!.now.getTime(),
                    });
                  }
                },
                close: () => locked.close(),
              };
            },
          },
        };
        const command = {
          scope: f.scope,
          executionId: f.executionId,
          workSlotId: "discovery",
          observationRefId: staged.observationRefId,
          observationId: staged.observationId,
          providerInvocationKey: claim.providerInvocationKey,
          providerVoteIdentityHash: o.providerVoteIdentityHash,
          payloadHash: o.payloadHash,
          byteCount: o.byteCount,
          findingCount: o.findingCount,
          eligibilityPolicyVersion: "fixture",
          leaseId: claim.leaseId,
          ownerIdHash: claim.ownerIdHash,
          leaseCapabilityId: claim.leaseCapabilityId,
          fencingToken: claim.fencingToken,
          now: new Date(),
        };
        await expect(
          f.executions.attachObservation(command, internal),
        ).rejects.toThrow("fixture_guard_denied");
        expect(
          await f.prisma.reviewExecutionObservationRefV2.findUnique({
            where: { observationRefId: staged.observationRefId },
          }),
        ).toBeNull();
        expect(
          (
            await f.prisma.reviewInvocationLeaseV2.findUniqueOrThrow({
              where: { leaseId: claim.leaseId },
            })
          ).state,
        ).toBe("active");
        deny = false;
        expect(
          (await f.executions.attachObservation(command, internal)).status,
        ).toBe("attached");
        expect(
          (await f.executions.attachObservation(command, internal)).status,
        ).toBe("restored");
        pause = true;
        const replay = f.executions.attachObservation(command, internal);
        await held;
        const client = new pg.Client({ connectionString: url! });
        await client.connect();
        try {
          await client.query("BEGIN");
          await client.query("SET LOCAL lock_timeout = '150ms'");
          await expect(
            client.query(
              'UPDATE "ReviewRunAuthorization" SET state=$1 WHERE "authorizationId"=$2',
              ["revoked", auth.authorizationId],
            ),
          ).rejects.toMatchObject({ code: "55P03" });
          await client.query("ROLLBACK");
        } finally {
          await client.end();
          release();
        }
        expect((await replay).status).toBe("restored");
        expect(
          (
            await f.prisma.reviewInvocationLeaseV2.findUniqueOrThrow({
              where: { leaseId: claim.leaseId },
            })
          ).state,
        ).toBe("released");
        // Simulate a valid preflight, then revocation before the transaction locks.
        await f.prisma.reviewInvocationLeaseV2.update({
          where: { leaseId: claim.leaseId },
          data: { state: "revoked" },
        });
        enforceSourceState = true;
        await expect(
          f.executions.attachObservation(command, internal),
        ).rejects.toThrow("related_target_attachment_unavailable");
        expect(validations).toBeGreaterThanOrEqual(8);
      } finally {
        if (staged) {
          await f.prisma.reviewExecutionWorkSlotV2.updateMany({
            where: { executionId: f.executionId },
            data: { acceptedObservationRefId: null },
          });
          await f.prisma.reviewExecutionObservationRefV2.deleteMany({
            where: { observationId: staged.observationId },
          });
          await f.prisma.reviewEvidenceObservation.deleteMany({
            where: { observationId: staged.observationId },
          });
        }
        await f.dispose();
      }
    });
  },
);
