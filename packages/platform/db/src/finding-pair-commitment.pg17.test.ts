import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { describe, expect, it } from "vitest";

const url = process.env.REVIEW_ROUTER_PAIR_PG17_TEST_URL;
describe.skipIf(!url)(
  "pair commitment ACL and retention on disposable PG17",
  () => {
    it("blocks direct mutation but documents that the trusted runtime may delete the live parent", async () => {
      const parsed = new URL(url!);
      if (
        !["postgres:", "postgresql:"].includes(parsed.protocol) ||
        !decodeURIComponent(parsed.pathname).toLowerCase().includes("test")
      )
        throw new Error("pair_disposable_test_db_required");
      const client = new Client({ connectionString: url });
      await client.connect();
      const suffix = randomUUID().replaceAll("-", "");
      const role = `rr_pair_acl_${suffix}`;
      const execution = `pair-test-${suffix}`;
      try {
        const version = await client.query<{ v: string }>(
          "SELECT current_setting('server_version_num') AS v",
        );
        expect(Number(version.rows[0]?.v)).toBeGreaterThanOrEqual(170000);
        expect(Number(version.rows[0]?.v)).toBeLessThan(180000);
        await client.query("BEGIN");
        await client.query(`CREATE ROLE "${role}" NOLOGIN`);
        await client.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
        await client.query(
          `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`,
        );
        await client.query(
          `REVOKE ALL ON TABLE public."ReviewFindingPairCommitmentV1" FROM "${role}"`,
        );
        await client.query(
          `GRANT SELECT, INSERT ON TABLE public."ReviewFindingPairCommitmentV1" TO "${role}"`,
        );
        // Fixture setup only: unrelated parent dependencies are outside this ACL test.
        await client.query("SET LOCAL session_replication_role=replica");
        await client.query(
          `INSERT INTO "ReviewExecutionV2" ("executionId","workspaceId","repositoryConnectionId","scmRepositoryIdentityId","pullRequestNumber","generation","baseSha","mergeBaseSha","headSha","reviewRevisionHash","compatibilityKey","planHash","startIdentityHash","canonicalStartHash","authorizationId","producerReleaseId","mutationEpoch","admissionSafetyDecisionHash","protocolLimitsProfileId","sourceRunId","sourceRunAttempt","createdAt","updatedAt","admissionDeadlineAt","executionDeadlineAt","retainUntil") VALUES ($1,'workspace','connection','repo',1,1,repeat('a',40),repeat('b',40),repeat('c',40),repeat('d',64),repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),'auth','release',1,repeat('3',64),'profile','run','1',now(),now(),now()+interval '1 hour',now()+interval '1 hour',now()+interval '1 day')`,
          [execution],
        );
        await client.query(
          `INSERT INTO "ReviewExecutionWorkSlotV2" ("executionId","workSlotId","planOrdinal","taskKind","providerKind","providerVoteIdentityHash","shardKey","required","attemptBudget","retryPolicyVersion") VALUES ($1,'slot',1,'finding_pair_verification','codex',repeat('4',64),'shard',false,1,'v1')`,
          [execution],
        );
        await client.query("SET LOCAL session_replication_role=origin");
        await client.query(`SET LOCAL ROLE "${role}"`);
        await client.query(
          `INSERT INTO "ReviewFindingPairCommitmentV1" ("executionId","workSlotId","authorizationId","leaseId","fencingToken","commitmentHash","commitmentCanonicalJson","retainUntil") VALUES ($1,'slot','auth','lease',1,repeat('a',64),'{}',now()+interval '1 hour')`,
          [execution],
        );
        const acl = await client.query<{
          can_update: boolean;
          can_delete: boolean;
        }>(
          `SELECT has_table_privilege(current_user, 'public."ReviewFindingPairCommitmentV1"','UPDATE') AS can_update, has_table_privilege(current_user, 'public."ReviewFindingPairCommitmentV1"','DELETE') AS can_delete`,
        );
        expect(acl.rows[0]).toEqual({ can_update: false, can_delete: false });
        // This is deliberately an observed limitation, not a security assertion:
        // runtime currently has DELETE on parent slots and a cascade is possible.
        const deleted = await client.query(
          `DELETE FROM "ReviewExecutionWorkSlotV2" WHERE "executionId"=$1 AND "workSlotId"='slot'`,
          [execution],
        );
        expect(deleted.rowCount).toBe(1);
        const remaining = await client.query(
          `SELECT 1 FROM "ReviewFindingPairCommitmentV1" WHERE "executionId"=$1`,
          [execution],
        );
        expect(remaining.rowCount).toBe(0);
      } finally {
        await client.query("ROLLBACK").catch(() => undefined);
        await client.end();
      }
    });
  },
);
