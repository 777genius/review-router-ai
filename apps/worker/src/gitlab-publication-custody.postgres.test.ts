import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const url = process.env.GITLAB_PUBLICATION_CUSTODY_TEST_DATABASE_URL;
if (process.env.GITLAB_PUBLICATION_CUSTODY_REQUIRE_POSTGRES === "1" && !url)
  throw new Error("gitlab_publication_custody_test_database_required");

describe.skipIf(!url)(
  "GitLab publication credential custody on PostgreSQL",
  () => {
    let db: Client;
    beforeAll(async () => {
      const target = new URL(url!);
      if (
        process.env.CI !== "true" ||
        target.hostname !== "postgres" ||
        target.pathname !== "/TEST_gitlab_publication"
      )
        throw new Error("disposable_gitlab_publication_database_required");
      db = new Client({ connectionString: url });
      await db.connect();
      const existing = await db.query(
        `SELECT to_regclass('public."ReviewPublicationAttemptV2"') AS value`,
      );
      if (existing.rows[0].value !== null)
        throw new Error("gitlab_publication_database_not_empty");
      await db.query(`
      CREATE ROLE gitlab_publication_test_worker NOLOGIN;
      CREATE ROLE gitlab_publication_test_owner NOLOGIN;
      CREATE TABLE "ReviewPublicationAttemptV2" ("publicationAttemptId" text, "activeClaimId" text, "executionId" text, "authorizationId" text, "workspaceId" text, "repositoryConnectionId" text, "scmRepositoryIdentityId" text, "pullRequestNumber" int, "reviewedHeadSha" text, "reviewRevisionHash" text, "producerReleaseId" text, "permitEpoch" bigint, "state" text, "publicationNotAfter" timestamp);
      CREATE TABLE "ReviewPublicationClaimTermV2" ("claimId" text, "publicationAttemptId" text, "fencingToken" bigint, "state" text, "expiresAt" timestamp);
      CREATE TABLE "ReviewPublicationOperationV2" ("publicationOperationId" text, "publicationAttemptId" text, "targetCommitId" text, "reviewRevisionHash" text, "publicationKind" text, "state" text);
      CREATE TABLE "ReviewPublicationOperationAttemptV2" ("operationAttemptId" text, "publicationAttemptId" text, "publicationOperationId" text, "operationCapabilityId" text, "effectReportUntil" timestamp, "state" text, "claimId" text, "claimFencingToken" bigint);
      CREATE TABLE "ReviewRequestedIntent" ("requestId" text, "executionId" text, "authorizationId" text, "workspaceId" text, "repositoryConnectionId" text, "scmRepositoryIdentityId" text, "pullRequestNumber" int, "headSha" text, "reviewRevisionHash" text, "sourceRunId" text, "sourceRunAttempt" text, "state" text, "supersededByRequestId" text, "baseSha" text, "mergeBaseSha" text, "admissionState" text);
      CREATE TABLE "ReviewRunAuthorization" ("authorizationId" text, "workspaceId" text, "repositoryConnectionId" text, "scmRepositoryIdentityId" text, "pullRequestNumber" int, "sourceRunId" text, "sourceRunAttempt" text, "headSha" text, "reviewRevisionHash" text, "producerReleaseId" text, "mutationEpoch" bigint, "state" text, "expiresAt" timestamp, "maxExpiresAt" timestamp, "baseSha" text, "mergeBaseSha" text);
      CREATE TABLE "GitLabProtectedReviewConfig" ("requestId" text, "protectedBranch" text, "runtimeImage" text, "configRefUri" text, "configSha" text);
      CREATE TABLE "RepositoryConnection" ("id" text, "workspaceId" text, "scmRepositoryIdentityId" text, "gitlabInstallationId" text, "externalRepositoryId" text, "provider" text, "sourceBaseUrl" text, "selected" boolean, "archived" boolean, "defaultBranch" text, "fullName" text, "retiredAt" timestamp);
      CREATE TABLE "GitLabInstallation" ("id" text, "workspaceId" text, "status" text, "sourceBaseUrl" text DEFAULT 'https://gitlab.com');
      CREATE TABLE "ScmRepositoryIdentity" ("scmRepositoryIdentityId" text, "currentWorkspaceId" text, "currentRepositoryConnectionId" text, "provider" text, "normalizedSourceBaseUrl" text, "externalRepositoryId" text, "boundAt" timestamp, "unboundAt" timestamp);
      CREATE TABLE "GitLabProjectProvisioning" ("id" uuid, "projectId" text, "workspaceId" text, "authorizationId" text, "userId" text, "phase" text, "accountId" text, "tokenId" text, "managedBranchName" varchar(64), "managedBranchCommitSha" char(40), "managedBranchState" varchar(24), "sourceBaseUrl" text DEFAULT 'https://gitlab.com');
      CREATE TABLE "GitLabUserAuthorization" ("id" text, "userId" text, "status" text, "scope" text, "sourceBaseUrl" text, "accessTokenExpiresAt" timestamptz);
      CREATE TABLE "WorkspaceMember" ("workspaceId" text, "userId" text, "role" text);
      CREATE TABLE "GitLabProjectPublisherCredential" ("provisioningId" uuid, "accountId" text, "tokenId" text, "ciphertext" text, "expiresAt" timestamptz);
      CREATE TABLE "ReviewMutationAuthority" ("scmRepositoryIdentityId" text, "laneKind" text, "epoch" bigint, "mode" text);
      CREATE TABLE "ReviewSchedulingPause" ("workspaceId" text, "scopeKey" text, "repositoryConnectionId" text, "paused" boolean);
    `);
      // Apply the original routine and every later replacement in order.
      for (const migration of [
        "000189_gitlab_publication_custody",
        "000194_gitlab_publication_managed_branch",
      ])
        await db.query(
          readFileSync(
            `packages/platform/db/prisma/migrations/${migration}/migration.sql`,
            "utf8",
          ),
        );
      const latest = readFileSync(
        "packages/platform/db/prisma/migrations/000195_gitlab_namespace_workspaces/migration.sql",
        "utf8",
      ).match(
        /CREATE OR REPLACE FUNCTION public\.rr_gitlab_publication_credential\([\s\S]*?\$gitlab_publication_credential\$;/u,
      )?.[0];
      if (!latest) throw new Error("gitlab_publication_migration_invalid");
      await db.query(latest);
      await db.query(
        readFileSync(
          "packages/platform/db/prisma/migrations/000198_gitlab_revoked_publication_reconcile/migration.sql",
          "utf8",
        ),
      );
      const scoped = readFileSync(
        "packages/platform/db/prisma/migrations/000199_gitlab_instance_scope/migration.sql",
        "utf8",
      ).match(
        // The instance routine, its owner handoff and the GitLab.com wrapper.
        /CREATE FUNCTION public\.rr_gitlab_publication_credential\([\s\S]*?CREATE OR REPLACE FUNCTION public\.rr_gitlab_publication_credential\([\s\S]*?AS \$function\$[\s\S]*?\$function\$;/u,
      )?.[0];
      if (!scoped) throw new Error("gitlab_publication_migration_invalid");
      await db.query(scoped);
      // Production's function owner is not the migration/table owner. Exercise
      // the actual release grants rather than allowing a superuser-owned test
      // function to mask missing privileges on its dependencies.
      await db.query(`
        GRANT USAGE ON SCHEMA public TO gitlab_publication_test_owner;
        GRANT SELECT ON "ReviewPublicationAttemptV2", "ReviewPublicationClaimTermV2",
          "ReviewPublicationOperationV2", "ReviewPublicationOperationAttemptV2",
          "ReviewRequestedIntent", "ReviewRunAuthorization", "RepositoryConnection",
          "GitLabInstallation", "ScmRepositoryIdentity", "GitLabProjectProvisioning",
          "GitLabUserAuthorization", "WorkspaceMember", "GitLabProjectPublisherCredential",
          "ReviewMutationAuthority" TO gitlab_publication_test_owner;
      `);
      const custodyGrant = readFileSync(
        "deploy/hetzner/db-grants/worker-gitlab-automation-custody.sql",
        "utf8",
      );
      for (const table of [
        "GitLabProtectedReviewConfig",
        "ReviewSchedulingPause",
      ]) {
        const statement = custodyGrant.match(
          new RegExp(
            `GRANT SELECT \\([^;]+\\)\\s+ON public\\."${table}" TO reviewrouter;`,
            "u",
          ),
        )?.[0];
        if (!statement)
          throw new Error(`missing_publication_owner_grant:${table}`);
        await db.query(
          statement.replace(
            "TO reviewrouter;",
            "TO gitlab_publication_test_owner;",
          ),
        );
      }
      await db.query(
        `ALTER FUNCTION public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text) OWNER TO gitlab_publication_test_owner`,
      );
      await db.query(
        `ALTER FUNCTION public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text,text) OWNER TO gitlab_publication_test_owner`,
      );
      await db.query(`GRANT USAGE ON SCHEMA public TO gitlab_publication_test_worker;
      GRANT EXECUTE ON FUNCTION public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text) TO gitlab_publication_test_worker;
      GRANT EXECUTE ON FUNCTION public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text,text) TO gitlab_publication_test_worker`);
      // Exercise replacement under a non-superuser owner after worker grants.
      await db.query(
        "GRANT CREATE ON SCHEMA public TO gitlab_publication_test_owner; SET ROLE gitlab_publication_test_owner",
      );
      await db.query(
        readFileSync(
          "packages/platform/db/prisma/migrations/000206_gitlab_admitted_publication_pause/migration.sql",
          "utf8",
        ),
      );
      await db.query(
        "RESET ROLE; REVOKE CREATE ON SCHEMA public FROM gitlab_publication_test_owner",
      );
    });
    beforeEach(async () => {
      await db.query(
        `TRUNCATE "ReviewPublicationAttemptV2", "ReviewPublicationClaimTermV2", "ReviewPublicationOperationV2", "ReviewPublicationOperationAttemptV2", "ReviewRequestedIntent", "ReviewRunAuthorization", "GitLabProtectedReviewConfig", "RepositoryConnection", "GitLabInstallation", "ScmRepositoryIdentity", "GitLabProjectProvisioning", "GitLabUserAuthorization", "WorkspaceMember", "GitLabProjectPublisherCredential", "ReviewMutationAuthority", "ReviewSchedulingPause"`,
      );
      await db.query(`
      INSERT INTO "ReviewPublicationAttemptV2" VALUES ('attempt','claim','execution','auth','workspace','repo','identity',5,'head','revision','release',7,'publishing',clock_timestamp()+interval '1 hour');
      INSERT INTO "ReviewPublicationClaimTermV2" VALUES ('claim','attempt',9,'active',clock_timestamp()+interval '1 hour');
      INSERT INTO "ReviewPublicationOperationV2" VALUES ('operation','attempt','head','revision','submitted_review','in_flight');
      INSERT INTO "ReviewPublicationOperationAttemptV2" VALUES ('op-attempt','attempt','operation','capability',clock_timestamp()+interval '1 hour','active','claim',9);
      INSERT INTO "ReviewRequestedIntent" VALUES ('request','execution','auth','workspace','repo','identity',5,'head','revision','1234','1','dispatched',NULL,'base','merge','admitted');
      INSERT INTO "ReviewRunAuthorization" VALUES ('auth','workspace','repo','identity',5,'1234','1','head','revision','release',7,'active',clock_timestamp()+interval '1 hour',clock_timestamp()+interval '2 hours','base','merge');
      INSERT INTO "GitLabProtectedReviewConfig" VALUES ('request','main','ghcr.io/777genius/review-router-gitlab-runtime@sha256:'||repeat('a',64),'gitlab.com/group/project//.gitlab-ci.yml@refs/heads/main',repeat('c',40));
      INSERT INTO "RepositoryConnection" VALUES ('repo','workspace','identity','installation','123','gitlab','https://gitlab.com',true,false,'main','group/project');
      INSERT INTO "GitLabInstallation" VALUES ('installation','workspace','active');
      INSERT INTO "ScmRepositoryIdentity" VALUES ('identity','workspace','repo','gitlab','https://gitlab.com','123',clock_timestamp(),NULL);
      INSERT INTO "GitLabProjectProvisioning" VALUES ('147f7ae7-4166-4244-9dcc-3306d1e77f76','123','workspace','grant','user','completed','57','88');
      INSERT INTO "GitLabUserAuthorization" VALUES ('grant','user','active','api','https://gitlab.com',clock_timestamp()+interval '1 hour');
      INSERT INTO "WorkspaceMember" VALUES ('workspace','user','admin');
      INSERT INTO "GitLabProjectPublisherCredential" VALUES ('147f7ae7-4166-4244-9dcc-3306d1e77f76','57','88','encrypted-fixture',clock_timestamp()+interval '1 hour');
      INSERT INTO "ReviewMutationAuthority" VALUES ('identity','hosted_reviewrouter_app',7,'v2_active');
      INSERT INTO "ReviewSchedulingPause" VALUES ('workspace','workspace',NULL,false);
    `);
    });
    afterAll(async () => {
      await db?.end();
    });
    const query = (purpose = "mutate", claim = "claim", fence = 9) =>
      db.query(
        `SELECT * FROM public.rr_gitlab_publication_credential($1,$2,$3,$4,$5,$6,$7)`,
        [
          "attempt",
          "operation",
          "op-attempt",
          "capability",
          claim,
          fence,
          purpose,
        ],
      );
    it("releases only the bot credential for an active exact operation and denies direct access", async () => {
      await db.query("SET ROLE gitlab_publication_test_worker");
      try {
        await expect(
          db.query(`SELECT * FROM "GitLabProjectPublisherCredential"`),
        ).rejects.toMatchObject({ code: "42501" });
        const result = await query();
        expect(result.rows).toMatchObject([
          {
            projectId: "123",
            accountId: "57",
            tokenId: "88",
            ciphertext: "encrypted-fixture",
          },
        ]);
        expect((await query("mutate", "wrong")).rowCount).toBe(0);
        expect((await query("mutate", "claim", 10)).rowCount).toBe(0);
      } finally {
        await db.query("RESET ROLE");
      }
    });
    it("never releases the bot of another instance with the same project id", async () => {
      await db.query(`
        INSERT INTO "GitLabProjectProvisioning" ("id","projectId","workspaceId","authorizationId","userId","phase","accountId","tokenId","sourceBaseUrl")
          VALUES ('247f7ae7-4166-4244-9dcc-3306d1e77f76','123','workspace','other-grant','user','completed','57','88','https://gitlab.acme.example');
        INSERT INTO "GitLabUserAuthorization" VALUES ('other-grant','user','active','api','https://gitlab.acme.example',clock_timestamp()+interval '1 hour');
        INSERT INTO "GitLabProjectPublisherCredential" VALUES ('247f7ae7-4166-4244-9dcc-3306d1e77f76','57','88','other-instance',clock_timestamp()+interval '1 hour');
      `);
      expect((await query()).rows).toMatchObject([
        { ciphertext: "encrypted-fixture" },
      ]);
    });
    it("releases a foreign instance's bot only to a caller that names that instance", async () => {
      const other = "https://gitlab.acme.example";
      await db.query(`
        UPDATE "RepositoryConnection" SET "sourceBaseUrl"='${other}';
        UPDATE "ScmRepositoryIdentity" SET "normalizedSourceBaseUrl"='${other}';
        UPDATE "GitLabInstallation" SET "sourceBaseUrl"='${other}';
        UPDATE "GitLabProjectProvisioning" SET "sourceBaseUrl"='${other}';
        UPDATE "GitLabUserAuthorization" SET "sourceBaseUrl"='${other}';
        UPDATE "GitLabProtectedReviewConfig" SET "configRefUri"='gitlab.acme.example/group/project//.gitlab-ci.yml@refs/heads/main';
      `);
      expect((await query()).rowCount).toBe(0);
      const named = (url: string) =>
        db.query(
          `SELECT * FROM public.rr_gitlab_publication_credential('attempt','operation','op-attempt','capability','claim',9,'mutate',$1)`,
          [url],
        );
      expect((await named(other)).rowCount).toBe(1);
      expect((await named("https://gitlab.com")).rowCount).toBe(0);
    });
    it.each(["workspace", "repository"])(
      "keeps only admitted publication available during a %s scheduling pause",
      async (scope) => {
        await db.query(
          scope === "workspace"
            ? `UPDATE "ReviewSchedulingPause" SET "paused"=true`
            : `INSERT INTO "ReviewSchedulingPause" VALUES ('workspace','repo:repo','repo',true)`,
        );
        await db.query("SET ROLE gitlab_publication_test_worker");
        try {
          expect((await query()).rowCount).toBe(1);
          expect((await query("mutate", "claim", 8)).rowCount).toBe(0);
          expect(
            (
              await db.query(
                `SELECT * FROM public.rr_gitlab_publication_credential('attempt','operation','op-attempt','capability','claim',9,'mutate','https://gitlab.com')`,
              )
            ).rowCount,
          ).toBe(1);
        } finally {
          await db.query("RESET ROLE");
        }
        await db.query(
          `UPDATE "ReviewRequestedIntent" SET "admissionState"='not_evaluated'`,
        );
        expect((await query()).rowCount).toBe(0);
        await db.query(
          `UPDATE "ReviewRequestedIntent" SET "admissionState"='admitted'; UPDATE "ReviewRunAuthorization" SET "state"='revoked'`,
        );
        expect((await query()).rowCount).toBe(0);
      },
    );
    it.each([
      `UPDATE "ReviewPublicationClaimTermV2" SET "expiresAt"=clock_timestamp()-interval '1 second'`,
      `UPDATE "ReviewRequestedIntent" SET "supersededByRequestId"='new'`,
      `UPDATE "RepositoryConnection" SET "selected"=false`,
      `UPDATE "GitLabProjectPublisherCredential" SET "tokenId"='99'`,
      `UPDATE "ReviewRunAuthorization" SET "state"='revoked'`,
      `UPDATE "ReviewMutationAuthority" SET "epoch"=8`,
      `UPDATE "ReviewMutationAuthority" SET "mode"='paused'`,
      `UPDATE "ReviewPublicationOperationV2" SET "targetCommitId"='other'`,
      `DELETE FROM "ReviewSchedulingPause"`,
    ])("denies custody after authority changes: %s", async (mutation) => {
      await db.query(mutation);
      expect((await query()).rowCount).toBe(0);
    });
    it("releases the credential of a connecting Maintainer without a workspace role", async () => {
      await db.query(`DELETE FROM "WorkspaceMember"`);
      expect((await query()).rowCount).toBe(1);
    });
    // Production regression: the protected configuration lives on the ready
    // managed review branch, not on the repository default branch.
    const managedBranch = `reviewrouter/managed-${"b".repeat(32)}`;
    const useManagedBranch = async (
      state = "ready",
      name = managedBranch,
      sha = "c",
    ) => {
      await db.query(
        `UPDATE "GitLabProtectedReviewConfig" SET "protectedBranch"=$1, "configRefUri"='gitlab.com/group/project//.gitlab-ci.yml@refs/heads/'||$1`,
        [managedBranch],
      );
      await db.query(
        `UPDATE "GitLabProjectProvisioning" SET "managedBranchState"=$1, "managedBranchName"=$2, "managedBranchCommitSha"=repeat($3,40)`,
        [state, name, sha],
      );
    };
    it("releases the credential for a ready managed branch at the dispatched commit in both modes", async () => {
      await useManagedBranch();
      expect((await query()).rowCount).toBe(1);
      await db.query(
        `UPDATE "ReviewPublicationOperationV2" SET "state"='reconciling'; UPDATE "ReviewPublicationOperationAttemptV2" SET "state"='stale'`,
      );
      expect((await query("reconcile_only")).rowCount).toBe(1);
    });
    it.each([
      [
        "another managed branch",
        "ready",
        `reviewrouter/managed-${"d".repeat(32)}`,
        "c",
      ],
      ["another managed commit", "ready", undefined, "e"],
      ["a managed branch awaiting repair", "repair_required", undefined, "c"],
      [
        "a managed branch awaiting protection",
        "protect_pending",
        undefined,
        "c",
      ],
    ])("denies custody for %s", async (_case, state, name, sha) => {
      await useManagedBranch(state, name ?? managedBranch, sha);
      expect((await query()).rowCount).toBe(0);
      expect((await query("reconcile_only")).rowCount).toBe(0);
    });
    it("denies a ready managed branch when the run was dispatched on the default branch", async () => {
      await db.query(
        `UPDATE "GitLabProjectProvisioning" SET "managedBranchState"='ready', "managedBranchName"='${managedBranch}', "managedBranchCommitSha"=repeat('c',40)`,
      );
      expect((await query()).rowCount).toBe(0);
    });
    it.each(["create_pending", "protect_pending", "repair_required"])(
      "denies a default-branch run once the project has a %s managed branch",
      async (state) => {
        await db.query(
          `UPDATE "GitLabProjectProvisioning" SET "managedBranchState"=$1`,
          [state],
        );
        expect((await query()).rowCount).toBe(0);
        expect((await query("reconcile_only")).rowCount).toBe(0);
      },
    );
    it.each([
      `UPDATE "GitLabProjectProvisioning" SET "managedBranchName"=NULL`,
      `UPDATE "GitLabProjectProvisioning" SET "managedBranchCommitSha"=NULL`,
      `UPDATE "GitLabProtectedReviewConfig" SET "configSha"=NULL`,
    ])(
      "denies a ready managed branch with a missing value: %s",
      async (mutation) => {
        await useManagedBranch();
        await db.query(mutation);
        expect((await query()).rowCount).toBe(0);
        expect((await query("reconcile_only")).rowCount).toBe(0);
      },
    );
    it("denies a default-branch run when the repository default branch is unknown", async () => {
      await db.query(`UPDATE "RepositoryConnection" SET "defaultBranch"=NULL`);
      expect((await query()).rowCount).toBe(0);
      expect((await query("reconcile_only")).rowCount).toBe(0);
    });
    it("denies a managed branch whose authorization is no longer active", async () => {
      await useManagedBranch();
      await db.query(
        `UPDATE "ReviewRunAuthorization" SET "expiresAt"=clock_timestamp()-interval '1 second'`,
      );
      expect((await query()).rowCount).toBe(0);
      await db.query(
        `UPDATE "ReviewRunAuthorization" SET "expiresAt"=clock_timestamp()+interval '1 hour', "authorizationId"='other'`,
      );
      expect((await query()).rowCount).toBe(0);
    });
    describe("after the review run authorization was revoked", () => {
      const asWorker = async (purpose: string) => {
        await db.query("SET ROLE gitlab_publication_test_worker");
        try {
          return (await query(purpose)).rowCount;
        } finally {
          await db.query("RESET ROLE");
        }
      };
      // The run token is no longer renewed, so both of its deadlines pass too.
      beforeEach(async () => {
        await db.query(
          `UPDATE "ReviewRunAuthorization" SET "state"='revoked', "expiresAt"=clock_timestamp()-interval '1 hour', "maxExpiresAt"=clock_timestamp()-interval '1 second'`,
        );
      });
      it.each([
        ["in_flight", "active"],
        ["effect_observed", "effect_observed"],
        ["reconciling", "stale"],
      ])(
        "opens a %s operation for reading and never for writing",
        async (operation, attempt) => {
          await db.query(
            `UPDATE "ReviewPublicationOperationV2" SET "state"='${operation}'; UPDATE "ReviewPublicationOperationAttemptV2" SET "state"='${attempt}'`,
          );
          expect(await asWorker("reconcile_only")).toBe(1);
          expect(await asWorker("mutate")).toBe(0);
          expect(await asWorker("other")).toBe(0);
        },
      );
      it.each([
        // The reconciliation window and the fenced operation.
        `UPDATE "ReviewPublicationOperationAttemptV2" SET "effectReportUntil"=clock_timestamp()-interval '1 second'`,
        `UPDATE "ReviewPublicationOperationV2" SET "state"='planned'`,
        `UPDATE "ReviewPublicationOperationAttemptV2" SET "state"='no_effect_proven'`,
        `UPDATE "ReviewPublicationAttemptV2" SET "state"='terminal'`,
        `UPDATE "ReviewPublicationClaimTermV2" SET "expiresAt"=clock_timestamp()-interval '1 second'`,
        `UPDATE "ReviewPublicationClaimTermV2" SET "fencingToken"=10`,
        `UPDATE "ReviewRequestedIntent" SET "supersededByRequestId"='new'`,
        // Another run, or one that expired instead of being revoked.
        `UPDATE "ReviewRunAuthorization" SET "state"='expired'`,
        `UPDATE "ReviewRunAuthorization" SET "state"='active'`,
        `UPDATE "ReviewRunAuthorization" SET "authorizationId"='other'`,
        `UPDATE "ReviewRunAuthorization" SET "headSha"='other'`,
        `UPDATE "ReviewMutationAuthority" SET "epoch"=8`,
        // A disabled, disconnected or removed project.
        `UPDATE "RepositoryConnection" SET "selected"=false`,
        `UPDATE "RepositoryConnection" SET "archived"=true`,
        `DELETE FROM "RepositoryConnection"`,
        `UPDATE "GitLabInstallation" SET "status"='suspended'`,
        `UPDATE "ScmRepositoryIdentity" SET "unboundAt"=clock_timestamp()`,
        `UPDATE "ScmRepositoryIdentity" SET "currentWorkspaceId"='other'`,
        `UPDATE "GitLabProjectProvisioning" SET "phase"='suspended'`,
        `UPDATE "GitLabUserAuthorization" SET "status"='reconnect-required'`,
        `UPDATE "GitLabUserAuthorization" SET "accessTokenExpiresAt"=clock_timestamp()-interval '1 second'`,
        `UPDATE "GitLabProjectPublisherCredential" SET "tokenId"='99'`,
        `UPDATE "GitLabProjectPublisherCredential" SET "expiresAt"=clock_timestamp()-interval '1 second'`,
      ])("still denies reading: %s", async (mutation) => {
        expect(await asWorker("reconcile_only")).toBe(1);
        await db.query(mutation);
        expect(await asWorker("reconcile_only")).toBe(0);
        expect(await asWorker("mutate")).toBe(0);
      });
    });
    it("allows only reconciliation of a stale operation during a scheduling pause", async () => {
      await db.query(
        `UPDATE "ReviewSchedulingPause" SET "paused"=true; UPDATE "ReviewPublicationOperationV2" SET "state"='reconciling'; UPDATE "ReviewPublicationOperationAttemptV2" SET "state"='stale'`,
      );
      expect((await query()).rowCount).toBe(0);
      expect((await query("reconcile_only")).rowCount).toBe(1);
    });
  },
);
