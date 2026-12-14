import { readFileSync } from "node:fs";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  ReviewRequestedDispatchLookupStatus,
  ReviewRequestedDispatchSubmissionStatus,
  ReviewRequestedIntentState,
  type ReviewRequestedIntent,
} from "@reviewrouter/features-review-executions";
import {
  createPrismaClient,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import { PrismaGitLabProtectedReviewDispatch } from "../../api/src/gitlab/prisma-gitlab-protected-review-dispatch";
import { GitLabProtectedReviewConfigStore } from "./gitlab-protected-review-config-store";
import { prepareGitLabProtectedReview } from "./gitlab-protected-review-preparation";
import { reconcileGitLabProtectedReview } from "./gitlab-protected-review-reconciliation";
import { GitLabReviewDispatchScope } from "./gitlab-review-dispatch-scope";

const databaseUrl = process.env.GITLAB_PROTECTED_REVIEW_TEST_DATABASE_URL;
if (
  process.env.GITLAB_PROTECTED_REVIEW_REQUIRE_POSTGRES === "1" &&
  !databaseUrl
)
  throw new Error("gitlab_protected_test_database_required");

describe.skipIf(!databaseUrl)(
  "protected GitLab review receipt on PostgreSQL",
  () => {
    let prisma: PrismaClient;
    let store: GitLabProtectedReviewConfigStore;
    let reader: PrismaGitLabProtectedReviewDispatch;
    const requestId = `review-request-${"d".repeat(64)}`;
    const headSha = "a".repeat(40);
    const configSha = "b".repeat(40);
    const configRefUri =
      "gitlab.com/group/project//.gitlab-ci.yml@refs/heads/main";
    const capture = {
      requestId,
      expectedVersion: 3n,
      claimId: "claim",
      ownerIdHash: "owner",
      fencingToken: 7n,
      projectId: "123",
      headSha,
      targetBranch: "release",
      targetSha: "c".repeat(40),
      mergeBaseSha: "d".repeat(40),
      protectedBranch: "main",
      configSha,
      configRefUri,
    };

    beforeAll(async () => {
      const url = new URL(databaseUrl!);
      if (
        process.env.CI !== "true" ||
        url.hostname !== "postgres" ||
        url.pathname !== "/TEST_gitlab_protected"
      )
        throw new Error("disposable_gitlab_postgres_required");
      prisma = createPrismaClient({ databaseUrl: databaseUrl!, poolMax: 4 });
      const existing = await prisma.$queryRaw<
        Array<{ value: string | null }>
      >`SELECT to_regclass('public."ReviewRequestedIntent"')::text AS value`;
      if (existing[0]?.value !== null)
        throw new Error("gitlab_protected_test_database_not_empty");
      for (const sql of schema) await prisma.$executeRawUnsafe(sql);
      const migration = readFileSync(
        "packages/platform/db/prisma/migrations/000179_gitlab_protected_review_config/migration.sql",
        "utf8",
      );
      for (const statement of migration
        .split(";")
        .map((value) => value.trim())
        .filter(Boolean))
        await prisma.$executeRawUnsafe(statement);
      const targetMigration = readFileSync(
        "packages/platform/db/prisma/migrations/000181_gitlab_review_target_branch/migration.sql",
        "utf8",
      );
      for (const statement of targetMigration
        .split(";")
        .map((value) => value.trim())
        .filter(Boolean))
        await prisma.$executeRawUnsafe(statement);
      const submissionMigration = readFileSync(
        "packages/platform/db/prisma/migrations/000182_gitlab_submission_receipt/migration.sql",
        "utf8",
      );
      for (const statement of submissionMigration
        .split(";")
        .map((value) => value.trim())
        .filter(Boolean))
        await prisma.$executeRawUnsafe(statement);
      store = new GitLabProtectedReviewConfigStore(prisma);
      reader = new PrismaGitLabProtectedReviewDispatch(prisma);
    });
    beforeEach(async () => {
      await prisma.$executeRawUnsafe(
        'TRUNCATE "ReviewRequestedIntent", "RepositoryConnection", "GitLabInstallation", "GitLabProjectProvisioning", "GitLabUserAuthorization", "ReviewRunAuthorization", "WorkspaceMember" CASCADE',
      );
      for (const sql of [
        `INSERT INTO "GitLabInstallation" VALUES ('installation','workspace','active')`,
        `INSERT INTO "GitLabUserAuthorization" VALUES ('authorization','user','active','api','https://gitlab.com','client','12',4)`,
        `INSERT INTO "WorkspaceMember" VALUES ('workspace','user','admin')`,
        `INSERT INTO "GitLabProjectProvisioning" VALUES ('123','workspace','authorization','user','completed','57')`,
        `INSERT INTO "RepositoryConnection" VALUES ('repository','workspace','identity','installation','123','group/project','main','gitlab','https://gitlab.com',true,false)`,
        `INSERT INTO "ReviewRequestedIntent" VALUES ('${requestId}',3,'workspace','repository','identity',5,'${headSha}','dispatching','claim','owner',7,clock_timestamp()+interval '1 hour',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)`,
      ])
        await prisma.$executeRawUnsafe(sql);
      await prisma.$executeRawUnsafe(
        `UPDATE "ReviewRequestedIntent" SET "baseSha" = '${"c".repeat(40)}', "mergeBaseSha" = '${"d".repeat(40)}'`,
      );
    });
    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it("captures once under the dispatch claim and reads only the matching active run", async () => {
      await store.capture(capture);
      await store.capture(capture);
      await expect(reader.findActive({ requestId })).resolves.toBeNull();
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'awaiting_authorization', "sourceRunId" = '100', "sourceRunAttempt" = '200', "resolutionDeadlineAt" = clock_timestamp()+interval '1 hour' WHERE "requestId" = ${requestId}`;
      await expect(reader.findActive({ requestId })).resolves.toMatchObject({
        requestId,
        workspaceId: "workspace",
        repositoryId: "repository",
        projectId: "123",
        pipelineId: "100",
        jobId: "200",
        mergeRequestIid: "5",
        headSha,
        configSha,
        configRefUri,
        targetBranch: "release",
        targetSha: "c".repeat(40),
        mergeBaseSha: "d".repeat(40),
      });
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "status" = 'revoked'`;
      await expect(reader.findActive({ requestId })).resolves.toBeNull();
    });
    it("refuses a stale claim and never overwrites a captured configuration", async () => {
      await expect(
        store.capture({ ...capture, fencingToken: 8n }),
      ).rejects.toThrow("gitlab_protected_config_claim_stale");
      await store.capture(capture);
      await expect(
        store.capture({ ...capture, configSha: "c".repeat(40) }),
      ).rejects.toThrow("gitlab_protected_config_conflict");
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "submissionStartedAt" = clock_timestamp() WHERE "requestId" = ${requestId}`;
      await expect(store.capture(capture)).rejects.toThrow(
        "gitlab_protected_config_claim_stale",
      );
    });
    it("records a returned pipeline exactly once under the original durable submission", async () => {
      await store.capture(capture);
      const receipt = {
        requestId,
        claimId: "claim",
        ownerIdHash: "owner",
        fencingToken: 7n,
        pipelineId: "100",
      };
      await expect(store.recordPipeline(receipt)).rejects.toThrow(
        "gitlab_protected_submission_claim_stale",
      );
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'reconciling_dispatch', "submissionStartedAt" = clock_timestamp() WHERE "requestId" = ${requestId}`;
      await expect(store.readPipeline({ requestId })).resolves.toBeNull();
      await expect(
        store.recordPipeline({ ...receipt, fencingToken: 8n }),
      ).rejects.toThrow("gitlab_protected_submission_claim_stale");
      await store.recordPipeline(receipt);
      await store.recordPipeline(receipt);
      await expect(store.readPipeline({ requestId })).resolves.toBe("100");
      await expect(
        store.recordPipeline({ ...receipt, pipelineId: "101" }),
      ).rejects.toThrow("gitlab_protected_submission_conflict");
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "supersededByRequestId" = 'new' WHERE "requestId" = ${requestId}`;
      await expect(store.readPipeline({ requestId })).resolves.toBeNull();
      await expect(store.recordPipeline(receipt)).rejects.toThrow(
        "gitlab_protected_submission_claim_stale",
      );
    });

    it("resolves the exact selected GitLab scope without returning a credential", async () => {
      const scope = new GitLabReviewDispatchScope(prisma);
      const intent = {
        requestId,
        version: 3n,
        state: ReviewRequestedIntentState.Dispatching,
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
        pullRequestNumber: 5,
      } as ReviewRequestedIntent;
      const read = () => scope.read({ intent, clientId: "client" });
      await expect(read()).resolves.toEqual({
        projectId: "123",
        fullName: "group/project",
        userId: "user",
        authorizationId: "authorization",
        authorizationRevision: 4,
        externalUserId: "12",
        targetBranch: null,
      });
      await store.capture(capture);
      await expect(read()).resolves.toMatchObject({ targetBranch: "release" });
      await prisma.$executeRaw`UPDATE "WorkspaceMember" SET "role" = 'member'`;
      await expect(read()).rejects.toThrow("gitlab_review_scope_unavailable");
      await prisma.$executeRaw`UPDATE "WorkspaceMember" SET "role" = 'admin'`;
      await prisma.$executeRaw`UPDATE "RepositoryConnection" SET "selected" = false`;
      await expect(read()).rejects.toThrow("gitlab_review_scope_unavailable");
      await prisma.$executeRaw`UPDATE "RepositoryConnection" SET "selected" = true`;
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "status" = 'revoked'`;
      await expect(read()).rejects.toThrow("gitlab_review_scope_unavailable");
    });

    it("rechecks ownership across the durable dispatch transition and fails on revocation", async () => {
      const scope = new GitLabReviewDispatchScope(prisma);
      const intent = {
        requestId,
        version: 3n,
        state: ReviewRequestedIntentState.Dispatching,
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
        pullRequestNumber: 5,
      } as ReviewRequestedIntent;
      const expected = await scope.read({ intent, clientId: "client" });
      await store.capture(capture);
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'reconciling_dispatch', "version" = 4 WHERE "requestId" = ${requestId}`;
      await expect(scope.read({ intent, clientId: "client" })).rejects.toThrow(
        "gitlab_review_scope_unavailable",
      );
      await expect(
        scope.assertCurrent({ intent, clientId: "client", expected }),
      ).resolves.toBeUndefined();
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "revision" = 5`;
      await expect(
        scope.assertCurrent({ intent, clientId: "client", expected }),
      ).rejects.toThrow("gitlab_review_scope_changed");
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "revision" = 4`;
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "supersededByRequestId" = 'new' WHERE "requestId" = ${requestId}`;
      await expect(
        scope.assertCurrent({ intent, clientId: "client", expected }),
      ).rejects.toThrow("gitlab_review_scope_unavailable");
    });

    it("carries the real receipt through submission, job lookup and admission", async () => {
      const revision = {
        headSha,
        targetSha: "c".repeat(40),
        mergeBaseSha: "d".repeat(40),
        targetBranch: "release",
      };
      const intent = {
        requestId,
        version: 3n,
        pullRequestNumber: 5,
        submissionStartedAt: null,
        claim: { claimId: "claim", ownerIdHash: "owner", fencingToken: 7n },
        revision: {
          headSha,
          baseSha: revision.targetSha,
          mergeBaseSha: revision.mergeBaseSha,
        },
      } as unknown as ReviewRequestedIntent;
      const pipelines = {
        start: vi.fn().mockResolvedValue({
          pipelineId: "100",
          projectId: "123",
          ref: "main",
          sha: configSha,
          status: "pending",
        }),
        findReviewJob: vi.fn().mockResolvedValue("200"),
      };
      const assertCurrent = vi.fn().mockResolvedValue(undefined);
      const prepared = await prepareGitLabProtectedReview(
        {
          intent,
          projectId: "123",
          fullName: "group/project",
          runtimeImage: "fixture",
        },
        {
          installation: {
            prepareProtectedReviewSetup: vi.fn().mockResolvedValue({
              changed: false,
              protectedBranch: "main",
              configSha,
              configRefUri,
              prepared: { baseSha: configSha, files: [] },
            }),
          },
          revisions: { read: vi.fn().mockResolvedValue(revision) },
          receipts: store,
          pipelines,
          assertCurrent,
        },
      );
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'reconciling_dispatch', "submissionStartedAt" = clock_timestamp() WHERE "requestId" = ${requestId}`;
      await expect(prepared.submit()).resolves.toEqual({
        status: ReviewRequestedDispatchSubmissionStatus.Accepted,
        sourceRunId: "100",
        sourceRunAttempt: "200",
      });
      await expect(
        reconcileGitLabProtectedReview(
          { requestId, projectId: "123" },
          { receipts: store, pipelines, assertCurrent },
        ),
      ).resolves.toEqual({
        status: ReviewRequestedDispatchLookupStatus.Found,
        sourceRunId: "100",
        sourceRunAttempt: "200",
      });
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'awaiting_authorization', "sourceRunId" = '100', "sourceRunAttempt" = '200', "resolutionDeadlineAt" = clock_timestamp()+interval '1 hour' WHERE "requestId" = ${requestId}`;
      await expect(reader.findActive({ requestId })).resolves.toMatchObject({
        pipelineId: "100",
        jobId: "200",
        targetBranch: "release",
      });
      await expect(store.readPipeline({ requestId })).resolves.toBeNull();
    });
    it("denies superseded, expired and unbound requests", async () => {
      await store.capture(capture);
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'awaiting_authorization', "sourceRunId" = '100', "sourceRunAttempt" = '200', "resolutionDeadlineAt" = clock_timestamp()-interval '1 second' WHERE "requestId" = ${requestId}`;
      await expect(reader.findActive({ requestId })).resolves.toBeNull();
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "resolutionDeadlineAt" = clock_timestamp()+interval '1 hour', "supersededByRequestId" = 'new' WHERE "requestId" = ${requestId}`;
      await expect(reader.findActive({ requestId })).resolves.toBeNull();
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "supersededByRequestId" = NULL, "sourceRunId" = NULL WHERE "requestId" = ${requestId}`;
      await expect(reader.findActive({ requestId })).resolves.toBeNull();
    });

    it("requires an active authorization for the exact dispatched attempt", async () => {
      await store.capture(capture);
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'dispatched', "sourceRunId" = '100', "sourceRunAttempt" = '200', "authorizationId" = 'auth' WHERE "requestId" = ${requestId}`;
      await prisma.$executeRaw`INSERT INTO "ReviewRunAuthorization" VALUES ('auth','workspace','repository','identity',5,'100','wrong',${headSha},'active',clock_timestamp()+interval '1 hour')`;
      await expect(reader.findActive({ requestId })).resolves.toBeNull();
      await prisma.$executeRaw`UPDATE "ReviewRunAuthorization" SET "sourceRunAttempt" = '200' WHERE "authorizationId" = 'auth'`;
      await expect(reader.findActive({ requestId })).resolves.toMatchObject({
        pipelineId: "100",
      });
      await prisma.$executeRaw`UPDATE "ReviewRunAuthorization" SET "state" = 'revoked' WHERE "authorizationId" = 'auth'`;
      await expect(reader.findActive({ requestId })).resolves.toBeNull();
    });
  },
);

const schema = [
  `CREATE TABLE "ReviewRequestedIntent" ("requestId" text primary key, "version" bigint, "workspaceId" text, "repositoryConnectionId" text, "scmRepositoryIdentityId" text, "pullRequestNumber" integer, "headSha" text, "state" text, "claimId" text, "claimOwnerIdHash" text, "claimFencingToken" bigint, "claimUntil" timestamp, "submissionStartedAt" timestamp, "sourceRunId" text, "resolutionDeadlineAt" timestamp, "supersededByRequestId" text, "authorizationId" text, "sourceRunAttempt" text, "baseSha" text, "mergeBaseSha" text)`,
  `CREATE TABLE "RepositoryConnection" ("id" text primary key, "workspaceId" text, "scmRepositoryIdentityId" text, "gitlabInstallationId" text, "externalRepositoryId" text, "fullName" text, "defaultBranch" text, "provider" text, "sourceBaseUrl" text, "selected" boolean, "archived" boolean)`,
  `CREATE TABLE "GitLabInstallation" ("id" text primary key, "workspaceId" text, "status" text)`,
  `CREATE TABLE "GitLabProjectProvisioning" ("projectId" text primary key, "workspaceId" text, "authorizationId" text, "userId" text, "phase" text, "accountId" text)`,
  `CREATE TABLE "GitLabUserAuthorization" ("id" text primary key, "userId" text, "status" text, "scope" text, "sourceBaseUrl" text, "clientId" text, "externalUserId" text, "revision" int)`,
  `CREATE TABLE "WorkspaceMember" ("workspaceId" text, "userId" text, "role" text)`,
  `CREATE TABLE "ReviewRunAuthorization" ("authorizationId" text primary key, "workspaceId" text, "repositoryConnectionId" text, "scmRepositoryIdentityId" text, "pullRequestNumber" integer, "sourceRunId" text, "sourceRunAttempt" text, "headSha" text, "state" text, "expiresAt" timestamp)`,
];
