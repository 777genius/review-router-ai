import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  markReviewGatewayV3ForwardStarted,
  reserveReviewGatewayV3ForwardFence,
  markReviewGatewayV4ForwardStarted,
  reserveReviewGatewayV4ForwardFence,
  readReviewGatewayV4ForwardFence,
} from "../../../packages/features/review-run-control/src/infrastructure/prisma/review-gateway-v3-forward-fence";
import { createReviewDispatchDatabaseFixture } from "./test-support/review-dispatch-database-fixture";
import { createPrismaClient } from "@reviewrouter/platform-db";
import { runtimeGrantStatements } from "../../../scripts/run-codex-rotating-release-migration.mjs";

const databaseUrl = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

describe.skipIf(!databaseUrl)("V3 internal forward fence on PostgreSQL", () => {
  it.skipIf(process.env.RR_V3_FENCE_ROLE_TEST !== "1")(
    "applies the actual canonical ACL and exposes the old ACL replay boundary",
    async () => {
      const url = new URL(databaseUrl!);
      if (
        !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
        !/test|ci/i.test(url.pathname)
      )
        throw new Error("disposable_postgres_required");
      const prisma = createPrismaClient({
        databaseUrl: databaseUrl!,
        poolMax: 4,
      });
      const suffix = randomUUID().replaceAll("-", "");
      const api = `rr_v3_api_${suffix}`;
      const worker = `rr_v3_worker_${suffix}`;
      const roleNames = [api, worker];
      const createdRoles: string[] = [];
      const privilege = async (role: string, operation: string) => {
        const rows = await prisma.$queryRaw<
          readonly { ok: boolean }[]
        >`SELECT has_table_privilege(${role}, 'public."ReviewGatewayV3ForwardFence"', ${operation}) AS ok`;
        return rows[0]!.ok;
      };
      try {
        for (const role of roleNames) {
          await prisma.$executeRawUnsafe(`CREATE ROLE "${role}" NOLOGIN`);
          createdRoles.push(role);
          await prisma.$executeRawUnsafe(
            `GRANT USAGE ON SCHEMA public TO "${role}"`,
          );
          // Simulate permissive default/old blanket ACL before canonical ACL.
          await prisma.$executeRawUnsafe(
            `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."ReviewGatewayV3ForwardFence" TO "${role}"`,
          );
          expect(await privilege(role, "DELETE")).toBe(true);
        }
        for (const [kind, role] of [
          ["api", api],
          ["worker", worker],
        ] as const) {
          const sql = runtimeGrantStatements({
            roles: [{ role: kind, username: role }],
          });
          const block = sql.match(
            /DO \$gateway_v3_forward_fence_acl\$[\s\S]*?\$gateway_v3_forward_fence_acl\$;/,
          )?.[0];
          if (!block) throw new Error("canonical_fence_acl_missing");
          await prisma.$executeRawUnsafe(block);
        }
        expect(await privilege(api, "SELECT")).toBe(true);
        expect(await privilege(api, "INSERT")).toBe(true);
        expect(await privilege(api, "UPDATE")).toBe(true);
        expect(await privilege(api, "DELETE")).toBe(false);
        expect(await privilege(worker, "SELECT")).toBe(false);
        await prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL ROLE "${api}"`);
          await tx.$queryRawUnsafe(
            'SELECT 1 FROM public."ReviewGatewayV3ForwardFence" LIMIT 1',
          );
          await tx.$executeRawUnsafe(
            'UPDATE public."ReviewGatewayV3ForwardFence" SET "state" = \'forward_started\' WHERE false',
          );
        });
        await expect(
          prisma.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(`SET LOCAL ROLE "${api}"`);
            await tx.$executeRawUnsafe(
              'DELETE FROM public."ReviewGatewayV3ForwardFence" WHERE false',
            );
          }),
        ).rejects.toThrow();
        await expect(
          prisma.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(`SET LOCAL ROLE "${worker}"`);
            await tx.$queryRawUnsafe(
              'SELECT 1 FROM public."ReviewGatewayV3ForwardFence" LIMIT 1',
            );
          }),
        ).rejects.toThrow();
        // Parent DELETE is part of the trusted-runtime boundary: even with no
        // direct marker DELETE, the FK cascade removes it. Production pruning
        // is expected to delete slots only after the existing retention gates.
        const fixture = await createReviewDispatchDatabaseFixture(
          databaseUrl!,
          `v3-role-${suffix}`,
        );
        try {
          const lease = fixture.claims[0]!;
          await prisma.$executeRaw`INSERT INTO "ReviewGatewayV3ForwardFence" ("authorizationId", "executionId", "workSlotId", "attemptOrdinal", "requestOrdinal", "dispatchId", "claimCanonicalJson") VALUES (${lease.authorizationId}, ${lease.executionId}, ${lease.workSlotId}, 1, 1, 'test-internal-only', '{}')`;
          await fixture.releaseClaim(lease);
          await prisma.reviewInvocationLeaseV2.delete({
            where: { leaseId: lease.leaseId },
          });
          await prisma.$executeRawUnsafe(
            `GRANT SELECT, DELETE ON TABLE public."ReviewExecutionWorkSlotV2" TO "${api}"`,
          );
          await prisma.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(`SET LOCAL ROLE "${api}"`);
            await tx.$executeRaw`DELETE FROM "ReviewExecutionWorkSlotV2" WHERE "executionId" = ${lease.executionId} AND "workSlotId" = ${lease.workSlotId}`;
          });
          const rows = await prisma.$queryRaw<
            readonly { count: bigint }[]
          >`SELECT count(*) FROM "ReviewGatewayV3ForwardFence" WHERE "executionId" = ${lease.executionId}`;
          expect(rows[0]?.count).toBe(0n);
        } finally {
          await fixture.dispose();
        }
        // An old release's blanket grant can reopen DELETE; activation therefore
        // requires a mixed-version rollout fence beyond this primitive.
        await prisma.$executeRawUnsafe(
          `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${api}"`,
        );
        expect(await privilege(api, "DELETE")).toBe(true);
      } finally {
        for (const role of createdRoles) {
          await prisma.$executeRawUnsafe(`DROP OWNED BY "${role}"`);
          await prisma.$executeRawUnsafe(`DROP ROLE "${role}"`);
        }
        await prisma.$disconnect();
      }
    },
  );
  it.each([3, 4])(
    "restores V%s and permits one committed forward marker",
    async (version) => {
      const prefix = `v3-fence-${randomUUID()}`;
      const fixture = await createReviewDispatchDatabaseFixture(
        databaseUrl!,
        prefix,
      );
      const { prisma } = fixture;
      const lease = fixture.claims[0]!;
      const claim = {
        version,
        authorizationId: lease.authorizationId,
        producerReleaseId: `${prefix}-release`,
        executionId: lease.executionId,
        workSlotId: lease.workSlotId,
        leaseId: lease.leaseId,
        fencingToken: String(lease.fencingToken),
        attemptOrdinal: 1,
        requestOrdinal: 1,
        reviewerId: "reviewer",
        allocationId: "allocation",
        snapshotHash: digest("snapshot"),
        staticPlanHash: digest("plan"),
        headSha: "a".repeat(40),
        reviewRevisionHash: digest("revision"),
        routeIdentityHash: digest("route"),
        preparedManifestKey: lease.preparedManifestKey,
        providerRequestEnvelopeHash: digest("request"),
        requestBytes: 123,
        maxOutputTokens: 64,
        pairCommitmentHash: null,
        ...(version === 4
          ? {
              normalization: "codex-subscription-v1",
              upstreamRequestEnvelopeHash: digest("upstream"),
              upstreamRequestBytes: 124,
            }
          : {}),
      };
      try {
        const reserveFence =
          version === 4
            ? reserveReviewGatewayV4ForwardFence
            : reserveReviewGatewayV3ForwardFence;
        const markForward =
          version === 4
            ? markReviewGatewayV4ForwardStarted
            : markReviewGatewayV3ForwardStarted;
        if (version === 4)
          expect(
            await prisma.$transaction((tx) =>
              readReviewGatewayV4ForwardFence(tx, claim),
            ),
          ).toBe("absent");
        const reserve = () =>
          prisma.$transaction((tx) => reserveFence(tx, claim));
        expect((await Promise.all([reserve(), reserve()])).sort()).toEqual([
          "created",
          "restored",
        ]);
        if (version === 4)
          expect(
            await prisma.$transaction((tx) =>
              readReviewGatewayV4ForwardFence(tx, claim),
            ),
          ).toBe("reserved");
        await expect(
          prisma.$transaction((tx) =>
            reserveFence(tx, {
              ...claim,
              providerRequestEnvelopeHash: digest("changed"),
            }),
          ),
        ).rejects.toThrow("gateway_v3_fence_conflict");
        if (version === 4) {
          await expect(
            prisma.$transaction((tx) =>
              reserveFence(tx, {
                ...claim,
                upstreamRequestEnvelopeHash: digest("other-upstream"),
              }),
            ),
          ).rejects.toThrow("gateway_v3_fence_conflict");
        }
        await expect(
          prisma.$transaction(async (tx) => {
            expect(await markForward(tx, claim)).toBe(true);
            throw new Error("simulate transaction rollback");
          }),
        ).rejects.toThrow("simulate transaction rollback");
        const forward = () =>
          prisma.$transaction((tx) => markForward(tx, claim));
        expect((await Promise.all([forward(), forward()])).sort()).toEqual([
          false,
          true,
        ]);
        expect(await forward()).toBe(false); // Restore/crash after commit remains unknown.
        if (version === 4)
          expect(
            await prisma.$transaction((tx) =>
              readReviewGatewayV4ForwardFence(tx, claim),
            ),
          ).toBe("effect_unknown");
        expect(
          await prisma.$transaction((tx) =>
            markForward(tx, {
              ...claim,
              routeIdentityHash: digest("other"),
            }),
          ),
        ).toBe(false);
        expect(await reserve()).toBe("restored");
        await expect(
          prisma.$executeRaw`UPDATE "ReviewGatewayV3ForwardFence" SET "state" = 'reserved', "forwardStartedAt" = NULL WHERE "executionId" = ${claim.executionId} AND "workSlotId" = ${claim.workSlotId}`,
        ).rejects.toThrow();
        await fixture.releaseClaim(lease);
        await prisma.reviewInvocationLeaseV2.delete({
          where: { leaseId: lease.leaseId },
        });
        await prisma.reviewExecutionWorkSlotV2.delete({
          where: {
            executionId_workSlotId: {
              executionId: claim.executionId,
              workSlotId: claim.workSlotId,
            },
          },
        });
        const rows = await prisma.$queryRaw<
          readonly { count: bigint }[]
        >`SELECT count(*) FROM "ReviewGatewayV3ForwardFence" WHERE "executionId" = ${claim.executionId}`;
        expect(rows[0]?.count).toBe(0n);
      } finally {
        await fixture.dispose();
      }
    },
  );
});
