import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { lockReviewExecutionScopeForStaged } from "@reviewrouter/features-review-executions/composition";
import { createReviewDispatchDatabaseFixture } from "./test-support/review-dispatch-database-fixture";
import { assertNoUnknownRelatedTargetEffect } from "./review-related-target-admission";

const url = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
describe.skipIf(!url)(
  "related-target unknown effect fence on PostgreSQL",
  () => {
    it("blocks prior leases and tombstones without complete attested dispatch coverage", async () => {
      const prefix = `r01-unknown-${randomUUID()}`;
      const f = await createReviewDispatchDatabaseFixture(url!, prefix, {
        skipInitialLease: true,
      });
      let tombstoneId: string | undefined;
      const dispatchId = `${prefix}-unbound-dispatch`;
      try {
        const claim = await f.acquireClaim(0);
        const row = await f.prisma.reviewInvocationLeaseV2.findUniqueOrThrow({
          where: { leaseId: claim.leaseId },
        });
        const check = (overrides: Record<string, unknown> = {}) =>
          f.prisma.$transaction(async (tx) => {
            await lockReviewExecutionScopeForStaged(tx, f.scope);
            await assertNoUnknownRelatedTargetEffect(tx, {
              scope: f.scope,
              providerInvocationKey: row.providerInvocationKey,
              providerVoteIdentityHash: row.providerVoteIdentityHash,
              ...overrides,
            });
          });
        await expect(
          check({ providerInvocationKey: hash("no-prior") }),
        ).resolves.toBeUndefined();
        await expect(check()).rejects.toMatchObject({
          statusCode: 409,
          errorCode: "ambiguous_outcome",
          issues: ["related_target_effect_unknown"],
        });
        // A single receipt is not proof that all V4 forwards passed through
        // this ledger. Until per-lane mandatory dispatch is attested, even a
        // matching not-dispatched row cannot authorize another model call.
        await f.prisma.reviewRunCompanionDispatchV1.create({
          data: {
            authorizationId: row.authorizationId,
            dispatchId,
            role: "finding_discovery",
            executionId: row.executionId,
            workSlotId: row.workSlotId,
            attemptOrdinal: row.attemptOrdinal,
            requestOrdinal: 1,
            dispatchVersion: 2,
            leaseId: row.leaseId,
            fencingToken: row.fencingToken,
            preparedManifestKey: row.preparedManifestKey ?? hash("manifest"),
            providerRequestEnvelopeHash: hash("envelope"),
            routeIdentityHash: hash("route"),
            receiptTokenHash: hash(dispatchId),
            requestBytes: 1,
            maxOutputTokens: 1,
            nativeRequestRef: `${prefix}-native-request`,
            state: "not_dispatched",
            forwardedAt: null,
            claimedAt: new Date(),
            completedAt: new Date(),
            retainUntil: new Date(Date.now() + 60_000),
          },
        });
        await expect(check()).rejects.toMatchObject({
          statusCode: 409,
          errorCode: "ambiguous_outcome",
          issues: ["related_target_effect_unknown"],
        });
        let entered!: () => void, release!: () => void;
        const held = new Promise<void>((r) => {
            entered = r;
          }),
          resume = new Promise<void>((r) => {
            release = r;
          });
        const guard = f.prisma.$transaction(async (tx) => {
          await lockReviewExecutionScopeForStaged(tx, f.scope);
          try {
            await assertNoUnknownRelatedTargetEffect(tx, {
              scope: f.scope,
              providerInvocationKey: row.providerInvocationKey,
              providerVoteIdentityHash: row.providerVoteIdentityHash,
            });
          } catch (error) {
            expect(error).toMatchObject({ statusCode: 409 });
          }
          entered();
          await resume;
        });
        await held;
        const client = new pg.Client({ connectionString: url! });
        await client.connect();
        try {
          await client.query("BEGIN");
          await client.query("SET LOCAL lock_timeout = '150ms'");
          await expect(
            client.query(
              'UPDATE "ReviewInvocationLeaseV2" SET state = $1 WHERE "leaseId" = $2',
              ["released", row.leaseId],
            ),
          ).rejects.toMatchObject({ code: "55P03" });
          await client.query("ROLLBACK");
        } finally {
          await client.end();
          release();
        }
        await guard;
        await f.releaseClaim(claim);
        await expect(check()).rejects.toMatchObject({ statusCode: 409 });
        tombstoneId = `${prefix}-tombstone`;
        const invocation = `${prefix}-tombstone-invocation`;
        await f.prisma.reviewInvocationLeaseTombstoneV2.create({
          data: {
            leaseId: tombstoneId,
            leaseCapabilityId: `${prefix}-tombstone-cap`,
            authorizationId: row.authorizationId,
            producerReleaseId: row.producerReleaseId,
            providerInvocationKeyHash: hash(
              `rr.review-invocation-lease-tombstone.v1\0${invocation}`,
            ),
            fencingToken: row.fencingToken + 1000000n,
            terminalState: "expired",
            expiresAt: row.expiresAt,
            resultReportUntil: row.resultReportUntil,
            compactedAt: new Date(),
          },
        });
        await expect(
          check({ providerInvocationKey: invocation }),
        ).rejects.toMatchObject({ statusCode: 409 });
      } finally {
        await f.prisma.reviewRunCompanionDispatchV1.deleteMany({
          where: { dispatchId },
        });
        if (tombstoneId)
          await f.prisma.reviewInvocationLeaseTombstoneV2.deleteMany({
            where: { leaseId: tombstoneId },
          });
        await f.dispose();
      }
    });
  },
);
