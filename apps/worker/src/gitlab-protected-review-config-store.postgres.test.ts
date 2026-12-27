import { gitLabDotCom } from "@reviewrouter/shared/scm";
import { dotComInstances } from "./test-support/gitlab-instances";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import Fastify from "fastify";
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
import { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import { GitLabReviewIngressScopes } from "./gitlab-review-ingress-scope";
import { GitLabPublicationLifecycleAuthority } from "./gitlab-publication-lifecycle-authority";
import { GitLabReviewIngressAuthorityAdapter } from "./gitlab-review-ingress-authority";
import { GitLabRepositoryMetadataSynchronizer } from "./gitlab-repository-metadata-synchronization";
import { PrismaGitLabWebhookInbox } from "../../api/src/gitlab/prisma-gitlab-webhook-inbox";
import { registerGitLabWebhookRoute } from "../../api/src/gitlab/gitlab-webhook-route";
import type { GitLabProjectReviewWebhook } from "@reviewrouter/features-gitlab-integration";
import { PrismaGitLabProjectWebhookProvisioner } from "../../web/src/features/source-connections/adapters/server/gitlab-project-webhook-provisioner";
import { PrismaGitLabAutomationStore } from "@reviewrouter/features-auth/gitlab-connection";
import { encryptServerToken } from "@reviewrouter/features-auth";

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
    const baseSha = "c".repeat(40);
    const mergeBaseSha = "d".repeat(40);
    const configSha = "b".repeat(40);
    const runtimeImage = `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"e".repeat(64)}`;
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
      runtimeImage,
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
      const imageMigration = readFileSync(
        "packages/platform/db/prisma/migrations/000188_gitlab_runtime_image_receipt/migration.sql",
        "utf8",
      );
      for (const statement of imageMigration
        .split(";")
        .map((value) => value.trim())
        .filter(Boolean))
        await prisma.$executeRawUnsafe(statement);
      const webhookMigration = readFileSync(
        "packages/platform/db/prisma/migrations/000183_gitlab_webhook_create_fence/migration.sql",
        "utf8",
      );
      for (const statement of webhookMigration
        .split(";")
        .map((value) => value.trim())
        .filter(Boolean))
        await prisma.$executeRawUnsafe(statement);
      const webhookReadiness = readFileSync(
        "packages/platform/db/prisma/migrations/000192_gitlab_webhook_readiness/migration.sql",
        "utf8",
      ).match(/ALTER TABLE public\."GitLabProjectProvisioning"[^;]*;/u)?.[0];
      if (!webhookReadiness)
        throw new Error("gitlab_webhook_readiness_migration_invalid");
      await prisma.$executeRawUnsafe(webhookReadiness);
      const scopeMigration = readFileSync(
        "packages/platform/db/prisma/migrations/000184_gitlab_webhook_scope/migration.sql",
        "utf8",
      );
      const scopeFunction = scopeMigration.match(
        /CREATE FUNCTION[\s\S]*?\$gitlab_webhook_scope\$;/u,
      )?.[0];
      if (!scopeFunction)
        throw new Error("gitlab_webhook_scope_migration_invalid");
      await prisma.$executeRawUnsafe(scopeFunction);
      await prisma.$executeRawUnsafe(
        `REVOKE ALL ON FUNCTION public.rr_gitlab_webhook_scope(text) FROM PUBLIC`,
      );
      const custodyMigration = readFileSync(
        "packages/platform/db/prisma/migrations/000185_gitlab_automation_custody/migration.sql",
        "utf8",
      );
      for (const name of ["lock", "transition", "fail"]) {
        const pattern = new RegExp(
          `CREATE FUNCTION public\\.rr_gitlab_automation_${name}\\([\\s\\S]*?\\$gitlab_automation_${name}\\$;`,
          "u",
        );
        const definition = custodyMigration.match(pattern)?.[0];
        if (!definition)
          throw new Error("gitlab_automation_custody_migration_invalid");
        await prisma.$executeRawUnsafe(definition);
      }
      await prisma.$executeRawUnsafe(
        `REVOKE ALL ON FUNCTION public.rr_gitlab_automation_lock(jsonb), public.rr_gitlab_automation_transition(jsonb,text,jsonb), public.rr_gitlab_automation_fail(text,integer,text,uuid) FROM PUBLIC`,
      );
      const renameMigration = readFileSync(
        "packages/platform/db/prisma/migrations/000186_gitlab_inventory_rename/migration.sql",
        "utf8",
      );
      const renameFunction = renameMigration.match(
        /CREATE FUNCTION[\s\S]*?\$gitlab_inventory_rename\$;/u,
      )?.[0];
      if (!renameFunction)
        throw new Error("gitlab_inventory_rename_migration_invalid");
      await prisma.$executeRawUnsafe(renameFunction);
      await prisma.$executeRawUnsafe(
        `REVOKE ALL ON FUNCTION public.rr_gitlab_inventory_rename(jsonb,timestamp without time zone,text,text,text,text) FROM PUBLIC`,
      );
      const suspendMigration = readFileSync(
        "packages/platform/db/prisma/migrations/000187_gitlab_permission_suspension/migration.sql",
        "utf8",
      );
      const suspendFunction = suspendMigration.match(
        /CREATE FUNCTION[\s\S]*?\$gitlab_project_suspend\$;/u,
      )?.[0];
      if (!suspendFunction)
        throw new Error("gitlab_project_suspend_migration_invalid");
      await prisma.$executeRawUnsafe(suspendFunction);
      await prisma.$executeRawUnsafe(
        `REVOKE ALL ON FUNCTION public.rr_gitlab_project_suspend(jsonb,timestamp without time zone) FROM PUBLIC`,
      );
      // Later replacements of the routines above, as production has them.
      const namespaceMigration = readFileSync(
        "packages/platform/db/prisma/migrations/000195_gitlab_namespace_workspaces/migration.sql",
        "utf8",
      );
      for (const name of ["webhook_scope", "automation_lock"]) {
        const definition = namespaceMigration.match(
          new RegExp(
            `CREATE OR REPLACE FUNCTION public\\.rr_gitlab_${name}\\([\\s\\S]*?\\$gitlab_${name}\\$;`,
            "u",
          ),
        )?.[0];
        if (!definition)
          throw new Error("gitlab_namespace_workspaces_migration_invalid");
        await prisma.$executeRawUnsafe(definition);
      }
      store = new GitLabProtectedReviewConfigStore(prisma);
      reader = new PrismaGitLabProtectedReviewDispatch(prisma);
    });
    beforeEach(async () => {
      await prisma.$executeRawUnsafe(
        'TRUNCATE "ReviewRequestedIntent", "RepositoryConnection", "GitLabInstallation", "GitLabProjectProvisioning", "GitLabUserAuthorization", "ReviewRunAuthorization", "WorkspaceMember", "User", "UserExternalIdentity", "ScmRepositoryIdentity", "ReviewSchedulingPause", "ReviewMutationAuthority", "OutboxEvent" CASCADE',
      );
      for (const sql of [
        `INSERT INTO "GitLabInstallation" ("id","workspaceId","status") VALUES ('installation','workspace','active')`,
        `INSERT INTO "User" VALUES ('user')`,
        `INSERT INTO "GitLabUserAuthorization" ("id","userId","status","scope","sourceBaseUrl","clientId","externalUserId","revision","login","accessTokenExpiresAt","createdAt","updatedAt") VALUES ('authorization','user','active','api','https://gitlab.com','client','12',4,'tester',clock_timestamp()+interval '1 hour',clock_timestamp(),clock_timestamp())`,
        `INSERT INTO "WorkspaceMember" VALUES ('workspace','user','admin')`,
        `INSERT INTO "GitLabProjectProvisioning" ("projectId","workspaceId","authorizationId","userId","phase","accountId","updatedAt") VALUES ('123','workspace','authorization','user','completed','57',clock_timestamp())`,
        `INSERT INTO "RepositoryConnection" ("id","workspaceId","scmRepositoryIdentityId","gitlabInstallationId","externalRepositoryId","fullName","defaultBranch","provider","sourceBaseUrl","selected","archived") VALUES ('repository','workspace','identity','installation','123','group/project','main','gitlab','https://gitlab.com',true,false)`,
        `INSERT INTO "ScmRepositoryIdentity" VALUES ('identity','workspace','repository','gitlab','https://gitlab.com','123',2,clock_timestamp(),NULL)`,
        `INSERT INTO "ReviewSchedulingPause" VALUES ('workspace','workspace',NULL,false)`,
        `INSERT INTO "ReviewMutationAuthority" VALUES ('identity','hosted_reviewrouter_app','v2_active')`,
        `INSERT INTO "ReviewRequestedIntent" VALUES ('${requestId}',3,'workspace','repository','identity',5,'${headSha}','dispatching','claim','owner',7,clock_timestamp()+interval '1 hour',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)`,
      ])
        await prisma.$executeRawUnsafe(sql);
      await prisma.$executeRawUnsafe(
        `UPDATE "ReviewRequestedIntent" SET "baseSha" = '${"c".repeat(40)}', "mergeBaseSha" = '${"d".repeat(40)}'`,
      );
      const env = {
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
      };
      const access = encryptServerToken("synthetic-access", env);
      const refresh = encryptServerToken("synthetic-refresh", env);
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "encryptedAccessToken" = ${access}, "encryptedRefreshToken" = ${refresh}`;
    });
    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it("captures once under the dispatch claim and reads only the matching active run", async () => {
      await store.capture(capture);
      await store.capture(capture);
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toBeNull();
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'awaiting_authorization', "sourceRunId" = '100', "sourceRunAttempt" = '200', "resolutionDeadlineAt" = clock_timestamp()+interval '1 hour' WHERE "requestId" = ${requestId}`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toMatchObject({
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
        runtimeImage,
        targetBranch: "release",
        targetSha: "c".repeat(40),
        mergeBaseSha: "d".repeat(40),
      });
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "status" = 'revoked'`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toBeNull();
    });
    it("captures and admits only the ready managed branch at its recorded commit", async () => {
      const branch = `reviewrouter/managed-${"f".repeat(32)}`;
      const managed = {
        ...capture,
        protectedBranch: branch,
        configRefUri: `gitlab.com/group/project//.gitlab-ci.yml@refs/heads/${branch}`,
      };
      await prisma.$executeRaw`UPDATE "GitLabProjectProvisioning" SET "managedBranchName" = ${branch}, "managedBranchCommitSha" = ${configSha}, "managedBranchState" = 'protect_pending'`;
      await expect(store.capture(managed)).rejects.toThrow(
        "gitlab_protected_config_claim_stale",
      );
      await prisma.$executeRaw`UPDATE "GitLabProjectProvisioning" SET "managedBranchState" = 'ready'`;
      await expect(
        store.capture({ ...managed, configSha: "f".repeat(40) }),
      ).rejects.toThrow("gitlab_protected_config_claim_stale");
      await expect(store.capture(capture)).rejects.toThrow(
        "gitlab_protected_config_claim_stale",
      );
      await store.capture(managed);
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'awaiting_authorization', "sourceRunId" = '100', "sourceRunAttempt" = '200', "resolutionDeadlineAt" = clock_timestamp()+interval '1 hour' WHERE "requestId" = ${requestId}`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toMatchObject({
        protectedBranch: branch,
        configSha,
      });
      await prisma.$executeRaw`UPDATE "GitLabProjectProvisioning" SET "managedBranchCommitSha" = ${"f".repeat(40)}`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toBeNull();
    });
    it("refuses a stale claim and never overwrites a captured configuration", async () => {
      await expect(
        store.capture({ ...capture, fencingToken: 8n }),
      ).rejects.toThrow("gitlab_protected_config_claim_stale");
      await store.capture(capture);
      await expect(
        store.capture({ ...capture, configSha: "c".repeat(40) }),
      ).rejects.toThrow("gitlab_protected_config_conflict");
      await expect(
        store.capture({
          ...capture,
          runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"f".repeat(64)}`,
        }),
      ).rejects.toThrow("gitlab_protected_config_conflict");
      await expect(
        store.capture({
          ...capture,
          runtimeImage: "ghcr.io/777genius/review-router-gitlab-runtime:v1",
        }),
      ).rejects.toThrow("gitlab_protected_config_invalid");
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "submissionStartedAt" = clock_timestamp() WHERE "requestId" = ${requestId}`;
      await expect(store.capture(capture)).rejects.toThrow(
        "gitlab_protected_config_claim_stale",
      );
    });
    it("does not admit a legacy receipt with no attested runtime image", async () => {
      await store.capture(capture);
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'awaiting_authorization', "sourceRunId" = '100', "sourceRunAttempt" = '200', "resolutionDeadlineAt" = clock_timestamp()+interval '1 hour' WHERE "requestId" = ${requestId}`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.not.toBeNull();
      await prisma.$executeRaw`UPDATE "GitLabProtectedReviewConfig" SET "runtimeImage" = NULL WHERE "requestId" = ${requestId}`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toBeNull();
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
      const scope = new GitLabReviewDispatchScope(prisma, "client");
      const intent = {
        requestId,
        version: 3n,
        state: ReviewRequestedIntentState.Dispatching,
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
        pullRequestNumber: 5,
      } as ReviewRequestedIntent;
      const read = () => scope.read({ intent });
      await expect(read()).resolves.toEqual({
        projectId: "123",
        sourceBaseUrl: "https://gitlab.com",
        fullName: "group/project",
        userId: "user",
        authorizationId: "authorization",
        authorizationRevision: 4,
        externalUserId: "12",
        targetBranch: null,
        managedBranchName: null,
        managedBranchCommitSha: null,
        managedBranchState: null,
        managedBranchRuntimeImage: null,
      });
      await store.capture(capture);
      await expect(read()).resolves.toMatchObject({ targetBranch: "release" });
      // The connecting Maintainer needs no workspace role.
      await prisma.$executeRaw`DELETE FROM "WorkspaceMember"`;
      await expect(read()).resolves.toMatchObject({ targetBranch: "release" });
      await prisma.$executeRaw`UPDATE "RepositoryConnection" SET "selected" = false`;
      await expect(read()).rejects.toThrow("gitlab_review_scope_unavailable");
      await prisma.$executeRaw`UPDATE "RepositoryConnection" SET "selected" = true`;
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "status" = 'revoked'`;
      await expect(read()).rejects.toThrow("gitlab_review_scope_unavailable");
    });

    it("rechecks ownership across the durable dispatch transition and fails on revocation", async () => {
      const scope = new GitLabReviewDispatchScope(prisma, "client");
      const intent = {
        requestId,
        version: 3n,
        state: ReviewRequestedIntentState.Dispatching,
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
        pullRequestNumber: 5,
      } as ReviewRequestedIntent;
      const expected = await scope.read({ intent });
      await store.capture(capture);
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'reconciling_dispatch', "version" = 4 WHERE "requestId" = ${requestId}`;
      await expect(scope.read({ intent })).rejects.toThrow(
        "gitlab_review_scope_unavailable",
      );
      await expect(
        scope.assertCurrent({ intent, expected }),
      ).resolves.toBeUndefined();
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "revision" = 5`;
      await expect(scope.assertCurrent({ intent, expected })).rejects.toThrow(
        "gitlab_review_scope_changed",
      );
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "revision" = 4`;
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "supersededByRequestId" = 'new' WHERE "requestId" = ${requestId}`;
      await expect(scope.assertCurrent({ intent, expected })).rejects.toThrow(
        "gitlab_review_scope_unavailable",
      );
    });

    it("leases and refreshes a workspace-owned OAuth grant without a browser session", async () => {
      const env = {
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
      };
      const configuration = {
        sourceBaseUrl: "https://gitlab.com" as const,
        clientId: "client",
        callbackUrl:
          "https://reviewrouter.example/api/connections/gitlab/callback",
      };
      const intent = {
        requestId,
        version: 3n,
        state: ReviewRequestedIntentState.Dispatching,
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
        pullRequestNumber: 5,
      } as ReviewRequestedIntent;
      const scopeReader = new GitLabReviewDispatchScope(prisma, "client");
      const store = new PrismaGitLabAutomationStore(prisma, env);
      const refresh = vi.fn().mockResolvedValue({
        sourceBaseUrl: "https://gitlab.com",
        externalUserId: "12",
        login: "tester",
        scope: "api",
        accessToken: "synthetic-new-access",
        refreshToken: "synthetic-new-refresh",
        accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
      });
      const leases = new GitLabAutomationCredentialLeases(
        store,
        dotComInstances({ configuration: configuration, oauth: { refresh } }),
      );
      const initialScope = await scopeReader.read({ intent });
      const current = await leases.acquire({ intent, scope: initialScope });
      expect(current.accessToken).toBe("synthetic-access");
      await expect(current.assertCurrent()).resolves.toBeUndefined();
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "accessTokenExpiresAt" = clock_timestamp() WHERE "id" = 'authorization'`;
      await expect(current.assertCurrent()).rejects.toThrow(
        "gitlab_connection_changed",
      );
      const renewed = await leases.acquire({ intent, scope: initialScope });
      expect(renewed.accessToken).toBe("synthetic-new-access");
      expect(renewed.revision).toBe(5);
      expect(refresh).toHaveBeenCalledOnce();
      await expect(renewed.assertCurrent()).resolves.toBeUndefined();
      await prisma.$executeRaw`UPDATE "GitLabProjectProvisioning" SET "phase" = 'suspended'`;
      await expect(renewed.assertCurrent()).rejects.toThrow(
        "gitlab_automation_scope_unavailable",
      );
    });

    it("leases and rotates a scoped grant under a worker without direct OAuth table access", async () => {
      await prisma.$executeRawUnsafe(
        `DO $$ BEGIN CREATE ROLE gitlab_custody_worker NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
      );
      await prisma.$executeRawUnsafe(
        `GRANT USAGE ON SCHEMA public TO gitlab_custody_worker`,
      );
      await prisma.$executeRawUnsafe(
        `GRANT SELECT, UPDATE ON "User" TO gitlab_custody_worker`,
      );
      await prisma.$executeRawUnsafe(
        `GRANT SELECT ON "UserExternalIdentity" TO gitlab_custody_worker`,
      );
      await prisma.$executeRawUnsafe(
        `GRANT EXECUTE ON FUNCTION public.rr_gitlab_automation_lock(jsonb), public.rr_gitlab_automation_transition(jsonb,text,jsonb), public.rr_gitlab_automation_fail(text,integer,text,uuid) TO gitlab_custody_worker`,
      );
      const url = new URL(databaseUrl!);
      url.searchParams.set("options", "-c role=gitlab_custody_worker");
      const worker = createPrismaClient({
        databaseUrl: url.toString(),
        poolMax: 2,
      });
      const configuration = {
        sourceBaseUrl: "https://gitlab.com" as const,
        clientId: "client",
        callbackUrl:
          "https://reviewrouter.example/api/connections/gitlab/callback",
      };
      const identity = {
        requestId,
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
        projectId: "123",
        userId: "user",
        authorizationId: "authorization",
        sourceBaseUrl: "https://gitlab.com",
        externalUserId: "12",
        purpose: "active" as const,
        intentState: "dispatching",
        intentVersion: 3n,
      };
      try {
        const store = new PrismaGitLabAutomationStore(worker, {
          REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
        });
        const rights = await worker.$queryRaw<
          Array<{ credential: boolean }>
        >`SELECT has_any_column_privilege(current_user, 'public."GitLabUserAuthorization"', 'SELECT') AS credential`;
        expect(rights[0]?.credential).toBe(false);
        const ready = await store.lease(identity, configuration);
        expect(ready.kind).toBe("ready");
        await expect(
          store.lease({ ...identity, workspaceId: "other" }, configuration),
        ).rejects.toThrow("gitlab_automation_scope_unavailable");
        await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "accessTokenExpiresAt" = clock_timestamp()`;
        const claim = await store.lease(identity, configuration);
        if (claim.kind !== "refresh") throw new Error("refresh_claim_expected");
        await store.commitRefresh(identity, configuration, claim, {
          sourceBaseUrl: "https://gitlab.com",
          externalUserId: "12",
          login: "tester",
          scope: "api",
          accessToken: "synthetic-rotated-access",
          refreshToken: "synthetic-rotated-refresh",
          accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
        });
        const refreshed = await store.lease(identity, configuration);
        expect(refreshed).toMatchObject({
          kind: "ready",
          revision: 5,
          accessToken: "synthetic-rotated-access",
        });
      } finally {
        await worker.$disconnect();
      }
    });

    it("serializes concurrent webhook provisioning per project", async () => {
      let release!: () => void;
      let started!: () => void;
      const entered = new Promise<void>((resolve) => {
        started = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const ensure = vi.fn(async () => {
        started();
        await gate;
      });
      const env = {
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
      };
      const provisioner = new PrismaGitLabProjectWebhookProvisioner(
        prisma,
        { ensure },
        env,
      );
      const identity = {
        projectId: "123",
        sourceBaseUrl: "https://gitlab.com",
        apiBaseUrl: "https://reviewrouter.example",
        workspaceId: "workspace",
        userId: "user",
        authorizationId: "authorization",
      };
      const first = provisioner.ensure(identity);
      await entered;
      try {
        await expect(provisioner.ensure(identity)).rejects.toThrow(
          "gitlab_webhook_setup_busy",
        );
        expect(ensure).toHaveBeenCalledOnce();
      } finally {
        release();
      }
      await first;
      await provisioner.ensure(identity);
      expect(ensure).toHaveBeenCalledTimes(2);
    });

    it("fences an uncertain webhook creation until an existing hook is reconciled", async () => {
      const env = {
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
      };
      const identity = {
        projectId: "123",
        sourceBaseUrl: "https://gitlab.com",
        apiBaseUrl: "https://reviewrouter.example",
        workspaceId: "workspace",
        userId: "user",
        authorizationId: "authorization",
      };
      const ensure = vi.fn(
        async (
          input: Parameters<GitLabProjectReviewWebhook["ensure"]>[0],
        ): Promise<void> => {
          await input.beforeCreate();
          throw new Error("provider outcome unknown");
        },
      );
      const provisioner = new PrismaGitLabProjectWebhookProvisioner(
        prisma,
        { ensure },
        env,
      );
      await expect(provisioner.ensure(identity)).rejects.toThrow(
        "provider outcome unknown",
      );
      await expect(provisioner.ensure(identity)).rejects.toThrow(
        "gitlab_webhook_setup_repair_required",
      );
      ensure.mockImplementationOnce(async (input) => {
        await input.afterEnsure();
      });
      await provisioner.ensure(identity);
      const rows = await prisma.$queryRaw<
        Array<{ pending: boolean }>
      >`SELECT "webhookCreatePending" AS pending FROM "GitLabProjectProvisioning" WHERE "projectId" = '123'`;
      expect(rows).toEqual([{ pending: false }]);
    });

    it("deduplicates webhooks, acknowledges deselection and retries missing bindings", async () => {
      const inbox = new PrismaGitLabWebhookInbox(prisma);
      const input = {
        projectId: "123",
        sourceBaseUrl: "https://gitlab.com",
        occurredAt: new Date(),
        payload: {
          protocolVersion: 1 as const,
          deliveryIdentityHash: "e".repeat(64),
          hint: {
            command: "request" as const,
            projectId: "123",
            mergeRequestIid: 5,
            trigger: "opened" as const,
            expectedHeadSha: "a".repeat(40),
            draftAtIngress: false,
          },
        },
      };
      await inbox.enqueue(input);
      await inbox.enqueue(input);
      const events = await prisma.outboxEvent.findMany({
        select: { workspaceId: true, repositoryId: true, payload: true },
      });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        workspaceId: "workspace",
        repositoryId: "repository",
        payload: { scmRepositoryIdentityId: "identity" },
      });
      await expect(
        inbox.enqueue({
          ...input,
          payload: {
            ...input.payload,
            hint: { ...input.payload.hint, expectedHeadSha: "b".repeat(40) },
          },
        }),
      ).rejects.toThrow("outbox_idempotency_conflict");
      await prisma.$executeRaw`UPDATE "RepositoryConnection" SET "selected" = false`;
      await expect(inbox.enqueue(input)).resolves.toBeUndefined();
      expect(await prisma.outboxEvent.count()).toBe(1);
      await prisma.$executeRaw`UPDATE "RepositoryConnection" SET "selected" = true`;
      await prisma.$executeRaw`UPDATE "ScmRepositoryIdentity" SET "boundAt" = NULL`;
      await expect(inbox.enqueue(input)).rejects.toThrow(
        "gitlab_webhook_scope_unavailable",
      );
    });

    it.skipIf(process.env.GITLAB_WEBHOOK_POSTGRES_LIVE !== "1")(
      "persists real GitLab webhook deliveries using a restricted API role",
      async () => {
        const projectId = process.env.GITLAB_WEBHOOK_NETWORK_PROJECT_ID;
        const binary = process.env.GITLAB_WEBHOOK_TUNNEL_BINARY;
        if (
          process.env.CI_PROJECT_ID !== "90292267" ||
          !process.env.CI_COMMIT_REF_NAME?.startsWith("gitlab-live-hook-db-") ||
          !projectId ||
          !/^[1-9][0-9]*$/.test(projectId) ||
          !binary
        )
          throw new Error("disposable_gitlab_webhook_database_required");
        await prisma.$executeRaw`UPDATE "GitLabProjectProvisioning" SET "projectId" = ${projectId}`;
        await prisma.$executeRaw`UPDATE "RepositoryConnection" SET "externalRepositoryId" = ${projectId}`;
        await prisma.$executeRaw`UPDATE "ScmRepositoryIdentity" SET "externalRepositoryId" = ${projectId}`;
        await prisma.$executeRawUnsafe(
          `CREATE ROLE gitlab_live_webhook_api LOGIN`,
        );
        await prisma.$executeRawUnsafe(
          `GRANT USAGE ON SCHEMA public TO gitlab_live_webhook_api`,
        );
        await prisma.$executeRawUnsafe(
          `GRANT SELECT, INSERT ON public."OutboxEvent" TO gitlab_live_webhook_api`,
        );
        await prisma.$executeRawUnsafe(
          `GRANT EXECUTE ON FUNCTION public.rr_gitlab_webhook_scope(text) TO gitlab_live_webhook_api`,
        );
        const apiUrl = new URL(databaseUrl!);
        apiUrl.username = "gitlab_live_webhook_api";
        apiUrl.password = "";
        const apiPrisma = createPrismaClient({
          databaseUrl: apiUrl.toString(),
          poolMax: 2,
        });
        const app = Fastify();
        const secretEnv = {
          REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "synthetic-webhook-key-".repeat(
            3,
          ),
        };
        await registerGitLabWebhookRoute(app, {
          instanceBaseUrls: async () => [],
          inbox: new PrismaGitLabWebhookInbox(apiPrisma),
          env: secretEnv,
          now: () => new Date(),
        });
        await app.listen({ host: "127.0.0.1", port: 0 });
        const address = app.server.address();
        if (!address || typeof address === "string")
          throw new Error("webhook_listener_unavailable");
        const tunnel = spawn(
          binary,
          ["tunnel", "--url", `http://127.0.0.1:${address.port}`],
          { stdio: ["ignore", "ignore", "pipe"] },
        );
        let logs = "";
        tunnel.stderr.on("data", (chunk: Buffer) => {
          logs = (logs + chunk.toString("utf8")).slice(-20_000);
        });
        try {
          const rights = await apiPrisma.$queryRaw<
            Array<{ role: string; oauth: boolean; write: boolean }>
          >`SELECT session_user AS role, has_any_column_privilege(current_user, 'public."GitLabUserAuthorization"', 'SELECT') AS oauth, has_any_column_privilege(current_user, 'public."RepositoryConnection"', 'UPDATE') AS write`;
          expect(rights).toEqual([
            { role: "gitlab_live_webhook_api", oauth: false, write: false },
          ]);
          const startup = Date.now() + 90_000;
          let origin: string | undefined;
          while (Date.now() < startup && !origin) {
            if (tunnel.exitCode !== null)
              throw new Error("webhook_tunnel_failed");
            origin = logs.match(
              /https:\/\/[a-z0-9-]+\.trycloudflare\.com/,
            )?.[0];
            if (!origin) await delay(500);
          }
          if (!origin) throw new Error("webhook_tunnel_timeout");
          process.stdout.write(
            `GITLAB_WEBHOOK_DATABASE_READY ${JSON.stringify({ origin, projectId })}\n`,
          );
          const deadline = Date.now() + 300_000;
          let events = await prisma.outboxEvent.findMany();
          while (Date.now() < deadline && events.length < 4) {
            await delay(500);
            events = await prisma.outboxEvent.findMany();
          }
          expect(events).toHaveLength(4);
          expect(
            events.map(
              (event) =>
                (
                  event.payload as {
                    hint: { command: string; trigger: string };
                  }
                ).hint,
            ),
          ).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                command: "request",
                trigger: "opened",
              }),
              expect.objectContaining({ command: "cancel", trigger: "draft" }),
              expect.objectContaining({ command: "request", trigger: "ready" }),
              expect.objectContaining({
                command: "request",
                trigger: "synchronize",
              }),
            ]),
          );
          expect(
            events.every(
              (event) =>
                event.workspaceId === "workspace" &&
                event.repositoryId === "repository",
            ),
          ).toBe(true);
          expect(
            new Set(events.map((event) => event.idempotencyKey)).size,
          ).toBe(4);
        } finally {
          tunnel.kill("SIGTERM");
          await app.close();
          await apiPrisma.$disconnect();
        }
      },
      420_000,
    );

    it("locks the webhook scope as API without direct OAuth or repository write access", async () => {
      await prisma.$executeRawUnsafe(
        `DO $$ BEGIN CREATE ROLE gitlab_scope_api NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
      );
      await prisma.$executeRawUnsafe(
        `GRANT USAGE ON SCHEMA public TO gitlab_scope_api`,
      );
      await prisma.$executeRawUnsafe(
        `GRANT EXECUTE ON FUNCTION public.rr_gitlab_webhook_scope(text) TO gitlab_scope_api`,
      );
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE gitlab_scope_api`);
        const rows = await tx.$queryRaw<
          Array<{ state: string; workspace_id: string }>
        >`SELECT * FROM public.rr_gitlab_webhook_scope('123')`;
        expect(rows).toMatchObject([
          { state: "active", workspace_id: "workspace" },
        ]);
        const rights = await tx.$queryRaw<
          Array<{ oauth: boolean; write: boolean }>
        >`
          SELECT has_any_column_privilege(current_user, 'public."GitLabUserAuthorization"', 'SELECT') AS oauth,
            has_any_column_privilege(current_user, 'public."RepositoryConnection"', 'UPDATE') AS write
        `;
        expect(rights[0]).toEqual({ oauth: false, write: false });
      });
      let release!: () => void;
      let entered!: () => void;
      const locked = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const held = prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE gitlab_scope_api`);
        await tx.$queryRaw`SELECT * FROM public.rr_gitlab_webhook_scope('123')`;
        entered();
        await gate;
      });
      try {
        await Promise.race([locked, held]);
        await expect(
          prisma.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '200ms'`);
            await tx.$executeRaw`UPDATE "GitLabProjectProvisioning" SET "phase" = 'suspended'`;
          }),
        ).rejects.toThrow();
      } finally {
        release();
        await held;
      }
    });

    it("resolves event authority from a selected project and its current identity", async () => {
      const env = {
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
      };
      const configuration = {
        sourceBaseUrl: "https://gitlab.com" as const,
        clientId: "client",
        callbackUrl:
          "https://reviewrouter.example/api/connections/gitlab/callback",
      };
      await prisma.$executeRaw`DELETE FROM "ReviewRequestedIntent"`;
      const scopes = new GitLabReviewIngressScopes(prisma, "client");
      const leases = new GitLabAutomationCredentialLeases(
        new PrismaGitLabAutomationStore(prisma, env),
        dotComInstances({
          configuration: configuration,
          oauth: { refresh: vi.fn() },
        }),
      );
      const authority = new GitLabReviewIngressAuthorityAdapter(scopes, leases);
      const context = await authority.open("123", "identity");
      expect(context).toMatchObject({
        projectId: "123",
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
      });
      await expect(context.canRequest()).resolves.toBe(true);
      await prisma.$executeRaw`UPDATE "ReviewSchedulingPause" SET "paused" = true`;
      await expect(context.canRequest()).resolves.toBe(false);
      await context.assertCurrent();
      await prisma.$executeRaw`UPDATE "ReviewSchedulingPause" SET "paused" = false`;
      await prisma.$executeRaw`DELETE FROM "ReviewMutationAuthority"`;
      await expect(context.canRequest()).rejects.toThrow(
        "review_request_authority_unavailable",
      );
      await prisma.$executeRaw`UPDATE "ScmRepositoryIdentity" SET "version" = 3`;
      await expect(context.assertCurrent()).rejects.toThrow(
        "gitlab_review_ingress_scope_changed",
      );
      await prisma.$executeRaw`UPDATE "RepositoryConnection" SET "selected" = false`;
      await expect(authority.open("123", "identity")).rejects.toThrow(
        "gitlab_review_ingress_scope_unavailable",
      );
    });

    it("resolves GitLab inventory scope with worker metadata grants and no OAuth ciphertext", async () => {
      await prisma.$executeRawUnsafe(
        `DO $$ BEGIN CREATE ROLE gitlab_scope_worker NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
      );
      await prisma.$executeRawUnsafe(
        `GRANT USAGE ON SCHEMA public TO gitlab_scope_worker`,
      );
      await prisma.$executeRawUnsafe(
        `GRANT SELECT ON "RepositoryConnection", "GitLabInstallation", "WorkspaceMember", "ScmRepositoryIdentity" TO gitlab_scope_worker`,
      );
      await prisma.$executeRawUnsafe(
        `GRANT SELECT ("projectId", "workspaceId", "authorizationId", "userId", "phase", "accountId", "managedBranchName", "managedBranchCommitSha", "managedBranchState", "managedBranchRuntimeImage", "managedBranchTargetImage", "managedBranchRunnerTag", "sourceBaseUrl") ON "GitLabProjectProvisioning" TO gitlab_scope_worker`,
      );
      await prisma.$executeRawUnsafe(
        `GRANT SELECT ("id", "userId", "status", "scope", "sourceBaseUrl", "accessTokenExpiresAt", "clientId", "externalUserId", "revision") ON "GitLabUserAuthorization" TO gitlab_scope_worker`,
      );
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE gitlab_scope_worker`);
        await expect(
          new GitLabReviewIngressScopes(tx, "client").read(
            "123",
            "https://gitlab.com",
          ),
        ).resolves.toMatchObject({
          projectId: "123",
          workspaceId: "workspace",
          authorizationRevision: 4,
        });
        const scope = await new GitLabReviewIngressScopes(tx, "client").read(
          "123",
          "https://gitlab.com",
        );
        const lifecycle = new GitLabPublicationLifecycleAuthority(
          tx,
          new GitLabReviewIngressScopes(tx, "client"),
          {
            acquireProject: async () => ({
              instance: gitLabDotCom(),
              userId: scope.userId,
              authorizationId: scope.authorizationId,
              revision: scope.authorizationRevision,
              externalUserId: scope.externalUserId,
              accessToken: "synthetic-server-oauth",
              accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
              assertCurrent: async () => {},
            }),
          },
        );
        await expect(
          lifecycle.open({
            workspaceId: scope.workspaceId,
            repositoryConnectionId: scope.repositoryConnectionId,
            scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
            pullRequestNumber: 5,
          }),
        ).resolves.toMatchObject({
          projectId: "123",
          credentialMode: "bearer",
        });
        const rights = await tx.$queryRaw<
          Array<{ access: boolean; refresh: boolean; canUpdate: boolean }>
        >`
          SELECT has_column_privilege(current_user, 'public."GitLabUserAuthorization"', 'encryptedAccessToken', 'SELECT') AS access,
            has_column_privilege(current_user, 'public."GitLabUserAuthorization"', 'encryptedRefreshToken', 'SELECT') AS refresh,
            has_any_column_privilege(current_user, 'public."GitLabProjectProvisioning"', 'UPDATE') AS "canUpdate"
        `;
        expect(rights[0]).toEqual({
          access: false,
          refresh: false,
          canUpdate: false,
        });
      });
    });

    it("leases the selected project before its first intent and fences revocation", async () => {
      const env = {
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
      };
      const configuration = {
        sourceBaseUrl: "https://gitlab.com" as const,
        clientId: "client",
        callbackUrl:
          "https://reviewrouter.example/api/connections/gitlab/callback",
      };
      const identity = {
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
        projectId: "123",
        userId: "user",
        authorizationId: "authorization",
        sourceBaseUrl: "https://gitlab.com",
        externalUserId: "12",
        purpose: "ingress" as const,
      };
      await prisma.$executeRaw`DELETE FROM "ReviewRequestedIntent"`;
      const refresh = vi.fn().mockResolvedValue({
        sourceBaseUrl: "https://gitlab.com",
        externalUserId: "12",
        login: "tester",
        scope: "api",
        accessToken: "synthetic-new-access",
        refreshToken: "synthetic-new-refresh",
        accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
      });
      const leases = new GitLabAutomationCredentialLeases(
        new PrismaGitLabAutomationStore(prisma, env),
        dotComInstances({ configuration: configuration, oauth: { refresh } }),
      );
      const current = await leases.acquireProject(identity);
      expect(current.accessToken).toBe("synthetic-access");
      await expect(current.assertCurrent()).resolves.toBeUndefined();
      await expect(
        leases.acquireProject({ ...identity, workspaceId: "other" }),
      ).rejects.toThrow("gitlab_automation_scope_unavailable");
      await expect(
        leases.acquireProject({ ...identity, projectId: "999" }),
      ).rejects.toThrow("gitlab_automation_scope_unavailable");
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "accessTokenExpiresAt" = clock_timestamp()`;
      const renewed = await leases.acquireProject(identity);
      expect(renewed.accessToken).toBe("synthetic-new-access");
      expect(refresh).toHaveBeenCalledOnce();
      await prisma.$executeRaw`UPDATE "GitLabProjectProvisioning" SET "phase" = 'suspended'`;
      await expect(renewed.assertCurrent()).rejects.toThrow(
        "gitlab_automation_scope_unavailable",
      );
    });

    it("refreshes selected project metadata and refuses a stale owner", async () => {
      const scopes = new GitLabReviewIngressScopes(prisma, "client");
      const leases = new GitLabAutomationCredentialLeases(
        new PrismaGitLabAutomationStore(prisma, {
          REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
        }),
        dotComInstances({
          configuration: {
            sourceBaseUrl: "https://gitlab.com",
            clientId: "client",
            callbackUrl:
              "https://reviewrouter.example/api/connections/gitlab/callback",
          },
          oauth: { refresh: vi.fn() },
          fetch: (url, init) => fetchImpl(url, init),
        }),
      );
      let revoke = false;
      const fetchImpl: typeof fetch = async (url) => {
        if (String(url).includes("/members/all/")) {
          if (revoke)
            await prisma.$executeRaw`UPDATE "GitLabProjectProvisioning" SET "phase" = 'suspended'`;
          return Response.json({ id: 12, access_level: 40 });
        }
        return Response.json({
          id: 123,
          path_with_namespace: "group/project",
          name: "New name",
          default_branch: "release",
          visibility: "internal",
          archived: false,
          web_url: "https://gitlab.com/group/project",
        });
      };
      const sync = new GitLabRepositoryMetadataSynchronizer(
        prisma,
        scopes,
        leases,
        dotComInstances(),
        () => new Date(),
      );
      await expect(sync.synchronize(10)).resolves.toEqual({
        scanned: 1,
        updated: 1,
        failed: 0,
      });
      const rows = await prisma.$queryRaw<
        Array<{ name: string; defaultBranch: string; visibility: string }>
      >`SELECT "name", "defaultBranch", "visibility"::text FROM "RepositoryConnection"`;
      expect(rows[0]).toEqual({
        name: "New name",
        defaultBranch: "release",
        visibility: "internal",
      });
      await prisma.$executeRaw`UPDATE "RepositoryConnection" SET "lastSyncedAt" = NULL`;
      await sync.synchronize(10); // reset the cursor
      revoke = true;
      await expect(sync.synchronize(10)).resolves.toEqual({
        scanned: 1,
        updated: 0,
        failed: 1,
      });
      const after = await prisma.$queryRaw<
        Array<{ lastSyncedAt: Date | null }>
      >`SELECT "lastSyncedAt" FROM "RepositoryConnection"`;
      expect(after[0]?.lastSyncedAt).toBeNull();
    });

    it("pauses archived projects and resumes only after GitLab confirms access to an unarchived project", async () => {
      const scopes = new GitLabReviewIngressScopes(prisma, "client");
      const leases = new GitLabAutomationCredentialLeases(
        new PrismaGitLabAutomationStore(prisma, {
          REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
        }),
        dotComInstances({
          configuration: {
            sourceBaseUrl: "https://gitlab.com",
            clientId: "client",
            callbackUrl:
              "https://reviewrouter.example/api/connections/gitlab/callback",
          },
          oauth: { refresh: vi.fn() },
          fetch: (url, init) => fetchImpl(url, init),
        }),
      );
      let archived = true;
      let permission = true;
      const fetchImpl: typeof fetch = async (url) => {
        if (String(url).includes("/members/all/"))
          return permission
            ? Response.json({ id: 12, access_level: 40 })
            : new Response(null, { status: 500 });
        return Response.json({
          id: 123,
          path_with_namespace: "group/project",
          name: "Project",
          default_branch: "main",
          visibility: "private",
          archived,
          web_url: "https://gitlab.com/group/project",
        });
      };
      let time = Date.now();
      const sync = new GitLabRepositoryMetadataSynchronizer(
        prisma,
        scopes,
        leases,
        dotComInstances(),
        () => new Date(time),
      );
      await expect(sync.synchronize(10)).resolves.toMatchObject({ updated: 1 });
      await expect(scopes.read("123", "https://gitlab.com")).rejects.toThrow(
        "gitlab_review_ingress_scope_unavailable",
      );
      await expect(
        scopes.read("123", "https://gitlab.com", true),
      ).resolves.toMatchObject({
        archived: true,
      });
      await prisma.$executeRaw`UPDATE "RepositoryConnection" SET "lastSyncedAt" = NULL`;
      await sync.synchronize(10); // reset cursor
      archived = false;
      permission = false;
      await expect(sync.synchronize(10)).resolves.toMatchObject({ failed: 1 });
      await expect(
        scopes.read("123", "https://gitlab.com", true),
      ).resolves.toMatchObject({
        archived: true,
      });
      await sync.synchronize(10); // reset cursor
      time += 300_001;
      permission = true;
      await expect(sync.synchronize(10)).resolves.toMatchObject({ updated: 1 });
      await expect(
        scopes.read("123", "https://gitlab.com"),
      ).resolves.toMatchObject({
        archived: false,
      });
    });

    it("pauses only the selected project when the grant owner loses GitLab permission", async () => {
      const scopes = new GitLabReviewIngressScopes(prisma, "client");
      const leases = new GitLabAutomationCredentialLeases(
        new PrismaGitLabAutomationStore(prisma, {
          REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
        }),
        dotComInstances({
          configuration: {
            sourceBaseUrl: "https://gitlab.com",
            clientId: "client",
            callbackUrl:
              "https://reviewrouter.example/api/connections/gitlab/callback",
          },
          oauth: { refresh: vi.fn() },
          fetch: (url, init) => fetchImpl(url, init),
        }),
      );
      const fetchImpl: typeof fetch = async (url) =>
        String(url).includes("/members/all/")
          ? new Response(null, { status: 403 })
          : Response.json({
              id: 123,
              path_with_namespace: "group/project",
              name: "Project",
              default_branch: "main",
              visibility: "private",
              archived: false,
              web_url: "https://gitlab.com/group/project",
            });
      const sync = new GitLabRepositoryMetadataSynchronizer(
        prisma,
        scopes,
        leases,
        dotComInstances(),
        () => new Date(),
      );
      await expect(sync.synchronize(10)).resolves.toEqual({
        scanned: 1,
        updated: 1,
        failed: 0,
      });
      const rows = await prisma.$queryRaw<
        Array<{ phase: string; setup: string }>
      >`
        SELECT p.phase, r."setupStatus"::text AS setup FROM "GitLabProjectProvisioning" p
          JOIN "RepositoryConnection" r ON r."externalRepositoryId" = p."projectId"
      `;
      expect(rows[0]).toEqual({ phase: "suspended", setup: "needs_attention" });
      await expect(scopes.read("123", "https://gitlab.com")).rejects.toThrow(
        "gitlab_review_ingress_scope_unavailable",
      );
    });

    it("synchronizes a project rename and its installation anchor atomically", async () => {
      const scopes = new GitLabReviewIngressScopes(prisma, "client");
      const leases = new GitLabAutomationCredentialLeases(
        new PrismaGitLabAutomationStore(prisma, {
          REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
        }),
        dotComInstances({
          configuration: {
            sourceBaseUrl: "https://gitlab.com",
            clientId: "client",
            callbackUrl:
              "https://reviewrouter.example/api/connections/gitlab/callback",
          },
          oauth: { refresh: vi.fn() },
          fetch: (url, init) => fetchImpl(url, init),
        }),
      );
      const fetchImpl: typeof fetch = async (url) =>
        String(url).includes("/members/all/")
          ? Response.json({ id: 12, access_level: 40 })
          : Response.json({
              id: 123,
              path_with_namespace: "new-group/sub/project-renamed",
              name: "New Project",
              default_branch: "release",
              visibility: "internal",
              archived: false,
              web_url: "https://gitlab.com/new-group/sub/project-renamed",
            });
      const sync = new GitLabRepositoryMetadataSynchronizer(
        prisma,
        scopes,
        leases,
        dotComInstances(),
        () => new Date(),
      );
      await expect(sync.synchronize(10)).resolves.toEqual({
        scanned: 1,
        updated: 1,
        failed: 0,
      });
      const rows = await prisma.$queryRaw<
        Array<{
          fullName: string;
          owner: string;
          name: string;
          namespacePath: string;
          scm: string;
        }>
      >`
        SELECT r."fullName", r."owner", r."name", g."namespacePath", r."scmRepositoryIdentityId" AS scm
        FROM "RepositoryConnection" r JOIN "GitLabInstallation" g ON g.id=r."gitlabInstallationId"
      `;
      expect(rows[0]).toEqual({
        fullName: "new-group/sub/project-renamed",
        owner: "new-group/sub",
        name: "New Project",
        namespacePath: "new-group/sub/project-renamed",
        scm: "identity",
      });
      await expect(
        scopes.read("123", "https://gitlab.com"),
      ).resolves.toMatchObject({
        fullName: "new-group/sub/project-renamed",
      });
    });

    it("does not partially rename when the destination installation is already owned", async () => {
      await prisma.$executeRaw`INSERT INTO "GitLabInstallation" ("id","workspaceId","status","namespacePath") VALUES ('other','workspace','active','new-group/project')`;
      const scopes = new GitLabReviewIngressScopes(prisma, "client");
      const leases = new GitLabAutomationCredentialLeases(
        new PrismaGitLabAutomationStore(prisma, {
          REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
        }),
        dotComInstances({
          configuration: {
            sourceBaseUrl: "https://gitlab.com",
            clientId: "client",
            callbackUrl:
              "https://reviewrouter.example/api/connections/gitlab/callback",
          },
          oauth: { refresh: vi.fn() },
          fetch: (url, init) => fetchImpl(url, init),
        }),
      );
      const fetchImpl: typeof fetch = async (url) =>
        String(url).includes("/members/all/")
          ? Response.json({ id: 12, access_level: 40 })
          : Response.json({
              id: 123,
              path_with_namespace: "new-group/project",
              name: "Project",
              default_branch: "main",
              visibility: "private",
              archived: false,
              web_url: "https://gitlab.com/new-group/project",
            });
      const sync = new GitLabRepositoryMetadataSynchronizer(
        prisma,
        scopes,
        leases,
        dotComInstances(),
        () => new Date(),
      );
      await expect(sync.synchronize(10)).resolves.toEqual({
        scanned: 1,
        updated: 0,
        failed: 1,
      });
      const rows = await prisma.$queryRaw<
        Array<{ fullName: string; namespacePath: string }>
      >`
        SELECT r."fullName", g."namespacePath" FROM "RepositoryConnection" r JOIN "GitLabInstallation" g ON g.id=r."gitlabInstallationId"
      `;
      expect(rows[0]).toEqual({
        fullName: "group/project",
        namespacePath: "group/project",
      });
    });

    it("never retries an uncertain rotating refresh and suspends its managed project", async () => {
      const env = {
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
      };
      const configuration = {
        sourceBaseUrl: "https://gitlab.com" as const,
        clientId: "client",
        callbackUrl:
          "https://reviewrouter.example/api/connections/gitlab/callback",
      };
      const intent = {
        requestId,
        version: 3n,
        state: ReviewRequestedIntentState.Dispatching,
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
        pullRequestNumber: 5,
      } as ReviewRequestedIntent;
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "accessTokenExpiresAt" = clock_timestamp() WHERE "id" = 'authorization'`;
      const scope = await new GitLabReviewDispatchScope(prisma, "client").read({
        intent,
      });
      const refresh = vi
        .fn()
        .mockRejectedValue(new Error("provider_unavailable"));
      const leases = new GitLabAutomationCredentialLeases(
        new PrismaGitLabAutomationStore(prisma, env),
        dotComInstances({ configuration: configuration, oauth: { refresh } }),
      );
      await expect(leases.acquire({ intent, scope })).rejects.toThrow(
        "provider_unavailable",
      );
      expect(refresh).toHaveBeenCalledOnce();
      const rows = await prisma.$queryRaw<
        Array<{ status: string; phase: string; token: string | null }>
      >`SELECT u."status", p."phase", u."encryptedRefreshToken" AS "token" FROM "GitLabUserAuthorization" u JOIN "GitLabProjectProvisioning" p ON p."authorizationId" = u."id"`;
      expect(rows).toEqual([
        { status: "reconnect-required", phase: "suspended", token: null },
      ]);
      await expect(leases.acquire({ intent, scope })).rejects.toThrow();
      expect(refresh).toHaveBeenCalledOnce();
    });

    it("allows only one worker to claim a rotating GitLab refresh", async () => {
      const env = {
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
      };
      const configuration = {
        sourceBaseUrl: "https://gitlab.com" as const,
        clientId: "client",
        callbackUrl:
          "https://reviewrouter.example/api/connections/gitlab/callback",
      };
      const identity = {
        requestId,
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
        projectId: "123",
        userId: "user",
        authorizationId: "authorization",
        sourceBaseUrl: "https://gitlab.com",
        externalUserId: "12",
        purpose: "active" as const,
        intentState: "dispatching",
        intentVersion: 3n,
      };
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "accessTokenExpiresAt" = clock_timestamp() WHERE "id" = 'authorization'`;
      const store = new PrismaGitLabAutomationStore(prisma, env);
      const results = await Promise.allSettled([
        store.lease(identity, configuration),
        store.lease(identity, configuration),
      ]);
      const fulfilled = results.filter(
        (result) => result.status === "fulfilled",
      );
      const rejected = results.filter((result) => result.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      const claim = fulfilled[0]!.value;
      if (claim.kind !== "refresh") throw new Error("refresh_claim_expected");
      await store.failRefresh(claim);
    });

    it("does not commit a refreshed token after the project is deselected", async () => {
      const env = {
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "fixture-key-".repeat(4),
      };
      const configuration = {
        sourceBaseUrl: "https://gitlab.com" as const,
        clientId: "client",
        callbackUrl:
          "https://reviewrouter.example/api/connections/gitlab/callback",
      };
      const identity = {
        requestId,
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
        projectId: "123",
        userId: "user",
        authorizationId: "authorization",
        sourceBaseUrl: "https://gitlab.com",
        externalUserId: "12",
        purpose: "active" as const,
        intentState: "dispatching",
        intentVersion: 3n,
      };
      await prisma.$executeRaw`UPDATE "GitLabUserAuthorization" SET "accessTokenExpiresAt" = clock_timestamp() WHERE "id" = 'authorization'`;
      const store = new PrismaGitLabAutomationStore(prisma, env);
      const claim = await store.lease(identity, configuration);
      if (claim.kind !== "refresh") throw new Error("refresh_claim_expected");
      await prisma.$executeRaw`UPDATE "RepositoryConnection" SET "selected" = false`;
      const grant = {
        sourceBaseUrl: "https://gitlab.com" as const,
        externalUserId: "12",
        login: "tester",
        scope: "api" as const,
        accessToken: "synthetic-new-access",
        refreshToken: "synthetic-new-refresh",
        accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
      };
      await expect(
        store.commitRefresh(identity, configuration, claim, grant),
      ).rejects.toThrow("gitlab_automation_scope_unavailable");
      await store.failRefresh(claim);
      const rows = await prisma.$queryRaw<
        Array<{ status: string; phase: string }>
      >`SELECT u."status", p."phase" FROM "GitLabUserAuthorization" u JOIN "GitLabProjectProvisioning" p ON p."authorizationId" = u."id"`;
      expect(rows).toEqual([
        { status: "reconnect-required", phase: "suspended" },
      ]);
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
          runtimeImage,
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
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toMatchObject({
        pipelineId: "100",
        jobId: "200",
        targetBranch: "release",
      });
      await expect(store.readPipeline({ requestId })).resolves.toBeNull();
    });
    it("denies superseded, expired and unbound requests", async () => {
      await store.capture(capture);
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'awaiting_authorization', "sourceRunId" = '100', "sourceRunAttempt" = '200', "resolutionDeadlineAt" = clock_timestamp()-interval '1 second' WHERE "requestId" = ${requestId}`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toBeNull();
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "resolutionDeadlineAt" = clock_timestamp()+interval '1 hour', "supersededByRequestId" = 'new' WHERE "requestId" = ${requestId}`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toBeNull();
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "supersededByRequestId" = NULL, "sourceRunId" = NULL WHERE "requestId" = ${requestId}`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toBeNull();
    });

    it("keeps a live job without a workspace role but denies it without its SCM binding", async () => {
      await store.capture(capture);
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'awaiting_authorization', "sourceRunId" = '100', "sourceRunAttempt" = '200', "resolutionDeadlineAt" = clock_timestamp()+interval '1 hour' WHERE "requestId" = ${requestId}`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.not.toBeNull();
      await prisma.$executeRaw`DELETE FROM "WorkspaceMember"`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.not.toBeNull();
      await prisma.$executeRaw`UPDATE "ScmRepositoryIdentity" SET "unboundAt" = clock_timestamp()`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toBeNull();
      await prisma.$executeRaw`UPDATE "ScmRepositoryIdentity" SET "unboundAt" = NULL`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.not.toBeNull();
    });

    it("requires an active authorization for the exact dispatched attempt", async () => {
      await store.capture(capture);
      await prisma.$executeRaw`UPDATE "ReviewRequestedIntent" SET "state" = 'dispatched', "sourceRunId" = '100', "sourceRunAttempt" = '200', "authorizationId" = 'auth' WHERE "requestId" = ${requestId}`;
      await prisma.$executeRaw`INSERT INTO "ReviewRunAuthorization" VALUES ('auth','workspace','repository','identity',5,'100','wrong',${headSha},'active',clock_timestamp()+interval '1 hour',${baseSha},${mergeBaseSha})`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toBeNull();
      await prisma.$executeRaw`UPDATE "ReviewRunAuthorization" SET "sourceRunAttempt" = '200' WHERE "authorizationId" = 'auth'`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toMatchObject({
        pipelineId: "100",
      });
      await prisma.$executeRaw`UPDATE "ReviewRunAuthorization" SET "baseSha" = ${headSha} WHERE "authorizationId" = 'auth'`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toBeNull();
      await prisma.$executeRaw`UPDATE "ReviewRunAuthorization" SET "baseSha" = ${baseSha}, "mergeBaseSha" = ${headSha} WHERE "authorizationId" = 'auth'`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toBeNull();
      await prisma.$executeRaw`UPDATE "ReviewRunAuthorization" SET "mergeBaseSha" = ${mergeBaseSha} WHERE "authorizationId" = 'auth'`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.not.toBeNull();
      await prisma.$executeRaw`UPDATE "ReviewRunAuthorization" SET "state" = 'revoked' WHERE "authorizationId" = 'auth'`;
      await expect(
        reader.findActive({ requestId, sourceBaseUrl: "https://gitlab.com" }),
      ).resolves.toBeNull();
    });
  },
);

const schema = [
  `CREATE TYPE "ScmProvider" AS ENUM ('github', 'gitlab')`,
  `CREATE TYPE "GitLabInstallationStatus" AS ENUM ('active')`,
  `CREATE TYPE "RepositoryVisibility" AS ENUM ('public', 'private', 'internal')`,
  `CREATE TYPE "RepositorySetupStatus" AS ENUM ('configured', 'needs_attention')`,
  `CREATE TYPE "OutboxEventStatus" AS ENUM ('pending','processing','retry_wait','processed','dead_letter')`,
  `CREATE TABLE "ReviewRequestedIntent" ("requestId" text primary key, "version" bigint, "workspaceId" text, "repositoryConnectionId" text, "scmRepositoryIdentityId" text, "pullRequestNumber" integer, "headSha" text, "state" text, "claimId" text, "claimOwnerIdHash" text, "claimFencingToken" bigint, "claimUntil" timestamp, "submissionStartedAt" timestamp, "sourceRunId" text, "resolutionDeadlineAt" timestamp, "supersededByRequestId" text, "authorizationId" text, "sourceRunAttempt" text, "baseSha" text, "mergeBaseSha" text)`,
  `CREATE TABLE "RepositoryConnection" ("id" text primary key, "workspaceId" text, "scmRepositoryIdentityId" text, "gitlabInstallationId" text, "externalRepositoryId" text, "fullName" text, "defaultBranch" text, "provider" "ScmProvider", "sourceBaseUrl" text, "selected" boolean, "archived" boolean, "name" text, "visibility" "RepositoryVisibility", "lastSyncedAt" timestamp, "updatedAt" timestamp, "owner" text DEFAULT 'group', "setupStatus" "RepositorySetupStatus" DEFAULT 'configured', "retiredAt" timestamp)`,
  `CREATE TABLE "GitLabInstallation" ("id" text primary key, "workspaceId" text, "status" "GitLabInstallationStatus", "sourceKind" text DEFAULT 'project', "namespacePath" text DEFAULT 'group/project', "installedByUserId" text DEFAULT 'user', "sourceBaseUrl" text DEFAULT 'https://gitlab.com', "updatedAt" timestamp)`,
  `CREATE UNIQUE INDEX "GitLabInstallation_unique_path" ON "GitLabInstallation" ("workspaceId", "sourceBaseUrl", "namespacePath")`,
  `CREATE UNIQUE INDEX "RepositoryConnection_unique_path" ON "RepositoryConnection" ("workspaceId", "provider", "fullName", "sourceBaseUrl")`,
  `CREATE TABLE "GitLabProjectProvisioning" ("projectId" text primary key, "workspaceId" text, "authorizationId" text, "userId" text, "phase" text, "accountId" text, "updatedAt" timestamptz, "managedBranchName" text, "managedBranchCommitSha" text, "managedBranchState" text, "managedBranchRuntimeImage" text, "managedBranchTargetImage" text, "managedBranchRunnerTag" text, "sourceBaseUrl" text DEFAULT 'https://gitlab.com')`,
  `CREATE TABLE "GitLabUserAuthorization" ("id" text primary key, "userId" text, "status" text, "scope" text, "sourceBaseUrl" text, "instanceAppId" text, "clientId" text, "externalUserId" text, "revision" int, "login" text, "encryptedAccessToken" text, "encryptedRefreshToken" text, "accessTokenExpiresAt" timestamptz, "refreshAttemptId" uuid, "refreshDeadline" timestamptz, "createdAt" timestamptz, "updatedAt" timestamptz)`,
  `CREATE TABLE "User" ("id" text primary key)`,
  `CREATE TABLE "UserExternalIdentity" ("id" text primary key, "userId" text, "provider" "ScmProvider", "externalUserId" text, UNIQUE ("provider", "externalUserId"), UNIQUE ("userId", "provider"))`,
  `CREATE TABLE "WorkspaceMember" ("workspaceId" text, "userId" text, "role" text)`,
  `CREATE TABLE "ScmRepositoryIdentity" ("scmRepositoryIdentityId" text primary key, "currentWorkspaceId" text, "currentRepositoryConnectionId" text, "provider" text, "normalizedSourceBaseUrl" text, "externalRepositoryId" text, "version" integer, "boundAt" timestamptz, "unboundAt" timestamptz)`,
  `CREATE TABLE "ReviewSchedulingPause" ("workspaceId" text, "scopeKey" text, "repositoryConnectionId" text, "paused" boolean)`,
  `CREATE TABLE "ReviewMutationAuthority" ("scmRepositoryIdentityId" text, "laneKind" text, "mode" text)`,
  `CREATE TABLE "OutboxEvent" (id TEXT PRIMARY KEY, type TEXT NOT NULL, version INT NOT NULL, "idempotencyKey" TEXT UNIQUE NOT NULL, "workspaceId" TEXT, "repositoryId" TEXT, "aggregateId" TEXT, payload JSONB NOT NULL, status "OutboxEventStatus" DEFAULT 'pending', attempts INT DEFAULT 0, "maxAttempts" INT DEFAULT 5, "nextAttemptAt" TIMESTAMP(3), "claimId" TEXT, "claimVersion" BIGINT, "claimOwnerHash" TEXT, "claimUntil" TIMESTAMP(3), "processedAt" TIMESTAMP(3), "deadLetteredAt" TIMESTAMP(3), "lastErrorCode" TEXT, "safeLastErrorSummary" TEXT, "occurredAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE "ReviewRunAuthorization" ("authorizationId" text primary key, "workspaceId" text, "repositoryConnectionId" text, "scmRepositoryIdentityId" text, "pullRequestNumber" integer, "sourceRunId" text, "sourceRunAttempt" text, "headSha" text, "state" text, "expiresAt" timestamp, "baseSha" text, "mergeBaseSha" text)`,
];
