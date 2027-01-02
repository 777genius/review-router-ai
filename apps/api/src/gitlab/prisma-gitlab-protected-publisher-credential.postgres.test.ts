import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Client } from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import { encryptGitLabPublisherCredential } from "@reviewrouter/features-auth";
import {
  createPrismaClient,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import { PrismaGitLabProtectedPublisherCredentialWriter } from "../../../web/src/features/source-connections/adapters/server/gitlab-protected-publisher-credential";
import { PrismaGitLabProtectedPublisherCredentialReader } from "./prisma-gitlab-protected-publisher-credential";
import { GitLabCurrentReviewRevision } from "./gitlab-current-review-revision";
import { readGitLabRuntimeTarget } from "./gitlab-runtime-config-target";

const databaseUrl = process.env.GITLAB_PUBLISHER_CUSTODY_TEST_DATABASE_URL;
if (
  process.env.GITLAB_PUBLISHER_CUSTODY_REQUIRE_POSTGRES === "1" &&
  !databaseUrl
)
  throw new Error("gitlab_publisher_custody_test_database_required");
const env = {
  REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY:
    "synthetic-test-encryption-secret-at-least-32",
};
const provisioningId = "147f7ae7-4166-4244-9dcc-3306d1e77f76";
const requestId = `review-request-${"d".repeat(64)}`;
const headSha = "a".repeat(40);

describe.skipIf(!databaseUrl)(
  "GitLab protected publisher custody on PostgreSQL",
  () => {
    let client: Client;
    let prisma: PrismaClient;
    let writer: PrismaGitLabProtectedPublisherCredentialWriter;
    let reader: PrismaGitLabProtectedPublisherCredentialReader;
    const input = {
      provisioningId,
      projectId: "123",
      workspaceId: "workspace",
      userId: "user",
      authorizationId: "auth",
      authorizationRevision: 3,
      accountId: "57",
      tokenId: "88",
      token: "synthetic-bot-secret",
      expiresAt: new Date(Date.now() + 2 * 86_400_000),
    };
    beforeAll(async () => {
      const url = new URL(databaseUrl!);
      if (
        process.env.CI !== "true" ||
        url.hostname !== "postgres" ||
        url.pathname !== "/TEST_gitlab_publisher"
      )
        throw new Error("disposable_gitlab_publisher_database_required");
      client = new Client({ connectionString: databaseUrl });
      await client.connect();
      const exists = await client.query(
        `SELECT to_regclass('public."GitLabProjectProvisioning"') AS value`,
      );
      if (exists.rows[0].value !== null)
        throw new Error("gitlab_publisher_test_database_not_empty");
      await client.query(`
      CREATE TABLE "GitLabUserAuthorization" ("id" text primary key, "userId" text, "status" text, "scope" text, "sourceBaseUrl" text, "revision" int, "accessTokenExpiresAt" timestamptz);
      CREATE TABLE "GitLabProjectProvisioning" ("id" uuid primary key, "projectId" text, "workspaceId" text, "userId" text, "authorizationId" text, "authorizationRevision" int, "phase" text, "accountId" text, "tokenId" text);
      ALTER TABLE "GitLabProjectProvisioning" ADD COLUMN "managedBranchName" text, ADD COLUMN "managedBranchCommitSha" text, ADD COLUMN "managedBranchState" text, ADD COLUMN "sourceBaseUrl" text DEFAULT 'https://gitlab.com';
      CREATE TABLE "GitLabInstallation" ("id" text primary key, "workspaceId" text, "status" text, "sourceKind" text DEFAULT 'project', "sourceBaseUrl" text DEFAULT 'https://gitlab.com');
      CREATE TABLE "WorkspaceMember" ("workspaceId" text, "userId" text, "role" text);
      CREATE TABLE "ScmRepositoryIdentity" ("scmRepositoryIdentityId" text primary key, "currentWorkspaceId" text, "currentRepositoryConnectionId" text, "provider" text, "normalizedSourceBaseUrl" text, "externalRepositoryId" text, "boundAt" timestamptz, "unboundAt" timestamptz);
      CREATE TABLE "RepositoryConnection" ("id" text primary key, "workspaceId" text, "scmRepositoryIdentityId" text, "gitlabInstallationId" text, "externalRepositoryId" text, "fullName" text, "defaultBranch" text, "provider" text, "sourceBaseUrl" text, "selected" boolean, "archived" boolean, "retiredAt" timestamp);
      CREATE TABLE "ReviewRequestedIntent" ("requestId" text primary key, "workspaceId" text, "repositoryConnectionId" text, "scmRepositoryIdentityId" text, "pullRequestNumber" int, "headSha" text, "state" text, "sourceRunId" text, "sourceRunAttempt" text, "authorizationId" text, "resolutionDeadlineAt" timestamptz, "supersededByRequestId" text, "baseSha" text, "mergeBaseSha" text);
      CREATE TABLE "GitLabProtectedReviewConfig" ("requestId" text primary key, "protectedBranch" text, "configRefUri" text, "runtimeImage" text);
      CREATE TABLE "ReviewRunAuthorization" ("authorizationId" text primary key, "workspaceId" text, "repositoryConnectionId" text, "scmRepositoryIdentityId" text, "pullRequestNumber" int, "headSha" text, "sourceRunId" text, "sourceRunAttempt" text, "state" text, "expiresAt" timestamptz, "baseSha" text, "mergeBaseSha" text);
      ALTER TABLE "ReviewRequestedIntent" ADD COLUMN "admissionState" text, ADD COLUMN "reviewRevisionHash" text, ADD COLUMN "executionId" text;
      ALTER TABLE "GitLabProtectedReviewConfig" ADD COLUMN "targetBranch" text, ADD COLUMN "configSha" text;
      ALTER TABLE "ReviewRunAuthorization" ADD COLUMN "reviewRevisionHash" text, ADD COLUMN "maxExpiresAt" timestamptz, ADD COLUMN "createdAt" timestamptz;
      DO $$ BEGIN CREATE ROLE reviewrouter_web NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE ROLE reviewrouter_api NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE ROLE reviewrouter_worker NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO PUBLIC;
    `);
      await client.query(
        readFileSync(
          "packages/platform/db/prisma/migrations/000180_gitlab_publisher_custody/migration.sql",
          "utf8",
        ),
      );
      await client.query(
        "ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT ON TABLES FROM PUBLIC",
      );
      await client.query(`
        GRANT USAGE ON SCHEMA public TO reviewrouter_api;
        GRANT SELECT ON "ReviewRequestedIntent", "GitLabProtectedReviewConfig", "RepositoryConnection",
          "GitLabInstallation", "GitLabProjectProvisioning", "WorkspaceMember", "ScmRepositoryIdentity",
          "ReviewRunAuthorization" TO reviewrouter_api;
        GRANT SELECT ("id", "userId", "status", "scope", "sourceBaseUrl", "accessTokenExpiresAt")
          ON "GitLabUserAuthorization" TO reviewrouter_api;
      `);
      prisma = createPrismaClient({ databaseUrl: databaseUrl!, poolMax: 4 });
      writer = new PrismaGitLabProtectedPublisherCredentialWriter(
        prisma,
        "https://gitlab.com",
        env,
      );
      reader = new PrismaGitLabProtectedPublisherCredentialReader(prisma, env);
    }, 60_000);
    beforeEach(async () => {
      await client.query(
        `TRUNCATE "GitLabProjectPublisherCredential", "ReviewRequestedIntent", "GitLabProtectedReviewConfig", "RepositoryConnection", "GitLabInstallation", "GitLabProjectProvisioning", "GitLabUserAuthorization", "ReviewRunAuthorization", "WorkspaceMember", "ScmRepositoryIdentity" CASCADE`,
      );
      await client.query(`
      INSERT INTO "GitLabUserAuthorization" VALUES ('auth','user','active','api','https://gitlab.com',3,clock_timestamp()+interval '1 hour');
      INSERT INTO "GitLabProjectProvisioning" VALUES ('${provisioningId}','123','workspace','user','auth',3,'installing','57','88');
      INSERT INTO "GitLabInstallation" ("id", "workspaceId", "status") VALUES ('installation','workspace','active');
      INSERT INTO "WorkspaceMember" VALUES ('workspace','user','admin');
      INSERT INTO "ScmRepositoryIdentity" VALUES ('identity','workspace','repository','gitlab','https://gitlab.com','123',clock_timestamp(),NULL);
      INSERT INTO "RepositoryConnection" VALUES ('repository','workspace','identity','installation','123','group/project','main','gitlab','https://gitlab.com',true,false);
      INSERT INTO "ReviewRequestedIntent" VALUES ('${requestId}','workspace','repository','identity',5,'${headSha}','awaiting_authorization','100','1',NULL,clock_timestamp()+interval '1 hour',NULL,'${"b".repeat(40)}','${"c".repeat(40)}');
      INSERT INTO "GitLabProtectedReviewConfig" VALUES ('${requestId}','main','gitlab.com/group/project//.gitlab-ci.yml@refs/heads/main','ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"d".repeat(64)}');
    `);
    });
    afterAll(async () => {
      await prisma?.$disconnect();
      await client?.end();
    });

    it("stores only ciphertext, requires a completed live setup and fences revoked access", async () => {
      await writer.save(input);
      const stored = await client.query(
        `SELECT "ciphertext" FROM "GitLabProjectPublisherCredential"`,
      );
      expect(stored.rows[0].ciphertext).not.toContain(input.token);
      await expect(writer.save(input)).rejects.toThrow(
        "gitlab_publisher_credential_exists",
      );
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).rejects.toThrow("gitlab_publisher_credential_unavailable");
      await client.query(
        `UPDATE "GitLabProjectProvisioning" SET "phase"='completed'`,
      );
      expect(await writer.readForSetup(input)).toEqual({
        token: input.token,
        expiresAt: input.expiresAt,
      });
      await expect(
        writer.readForSetup({ ...input, userId: "another" }),
      ).rejects.toThrow("gitlab_project_setup_repair_required");
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).resolves.toBe(input.token);
      // The connecting Maintainer needs no workspace role.
      await client.query(`DELETE FROM "WorkspaceMember"`);
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).resolves.toBe(input.token);
      await client.query(
        `UPDATE "ScmRepositoryIdentity" SET "unboundAt"=clock_timestamp()`,
      );
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).rejects.toThrow("gitlab_publisher_credential_unavailable");
      await client.query(`UPDATE "ScmRepositoryIdentity" SET "unboundAt"=NULL`);
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).resolves.toBe(input.token);
      await client.query(
        `UPDATE "GitLabUserAuthorization" SET "status"='revoked'`,
      );
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).rejects.toThrow("gitlab_publisher_credential_unavailable");
      await client.query(
        `UPDATE "GitLabUserAuthorization" SET "status"='active'`,
      );
      await client.query(
        `UPDATE "GitLabUserAuthorization" SET "accessTokenExpiresAt"=clock_timestamp()-interval '1 second'`,
      );
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).rejects.toThrow("gitlab_publisher_credential_unavailable");
      await client.query(
        `UPDATE "GitLabUserAuthorization" SET "accessTokenExpiresAt"=clock_timestamp()+interval '1 hour'`,
      );
      await client.query(`UPDATE "RepositoryConnection" SET "selected"=false`);
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).rejects.toThrow("gitlab_publisher_credential_unavailable");
    });
    it("rejects stale setup attempts and enforces narrow credential table privileges", async () => {
      await client.query(`UPDATE "GitLabUserAuthorization" SET "revision"=4`);
      await expect(writer.save(input)).rejects.toThrow(
        "gitlab_publisher_credential_stale",
      );
      const result = await client.query(
        `SELECT has_table_privilege('reviewrouter_web', '"GitLabProjectPublisherCredential"', 'INSERT') AS web_insert, has_table_privilege('reviewrouter_web', '"GitLabProjectPublisherCredential"', 'UPDATE') AS web_update, has_table_privilege('reviewrouter_api', '"GitLabProjectPublisherCredential"', 'SELECT') AS api_select, has_table_privilege('reviewrouter_api', '"GitLabProjectPublisherCredential"', 'INSERT') AS api_insert, has_table_privilege('reviewrouter_worker', '"GitLabProjectPublisherCredential"', 'SELECT') AS worker_select`,
      );
      expect(result.rows[0]).toEqual({
        web_insert: true,
        web_update: false,
        api_select: true,
        api_insert: false,
        worker_select: false,
      });
    });

    it("allows only the owning live grant to reconcile an expired publisher, while publication stays denied", async () => {
      const expired = { ...input, expiresAt: new Date("2020-01-01T00:00:00Z") };
      const ciphertext = encryptGitLabPublisherCredential(
        expired,
        expired.token,
        env,
      );
      await client.query(
        `UPDATE "GitLabProjectProvisioning" SET "phase"='completed'`,
      );
      await client.query(
        `INSERT INTO "GitLabProjectPublisherCredential" ("provisioningId", "accountId", "tokenId", "ciphertext", "expiresAt") VALUES ($1, $2, $3, $4, $5)`,
        [
          expired.provisioningId,
          expired.accountId,
          expired.tokenId,
          ciphertext,
          expired.expiresAt,
        ],
      );
      await expect(writer.readForSetup(expired)).resolves.toEqual({
        token: expired.token,
        expiresAt: expired.expiresAt,
      });
      await expect(
        reader.read({
          requestId,
          accountId: expired.accountId,
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).rejects.toThrow("gitlab_publisher_credential_unavailable");
      await client.query(
        `UPDATE "GitLabUserAuthorization" SET "status"='revoked'`,
      );
      await expect(writer.readForSetup(expired)).rejects.toThrow(
        "gitlab_project_setup_repair_required",
      );
    });

    it("releases a publisher only for the ready managed branch and exact commit", async () => {
      await writer.save(input);
      const branch = `reviewrouter/managed-${"a".repeat(32)}`;
      const sha = "e".repeat(40);
      await client.query(
        `UPDATE "GitLabProjectProvisioning" SET "phase"='completed', "managedBranchState"='protect_pending', "managedBranchName"=$1, "managedBranchCommitSha"=$2`,
        [branch, sha],
      );
      await client.query(
        `UPDATE "GitLabProtectedReviewConfig" SET "protectedBranch"=$1, "configSha"=$2, "configRefUri"=$3`,
        [
          branch,
          sha,
          `gitlab.com/group/project//.gitlab-ci.yml@refs/heads/${branch}`,
        ],
      );
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).rejects.toThrow("gitlab_publisher_credential_unavailable");
      await client.query(
        `UPDATE "GitLabProjectProvisioning" SET "managedBranchState"='ready'`,
      );
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).resolves.toBe(input.token);
      await client.query(
        `UPDATE "GitLabProtectedReviewConfig" SET "configSha"=$1`,
        ["f".repeat(40)],
      );
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).rejects.toThrow("gitlab_publisher_credential_unavailable");
    });

    it("requires the recorded image and the exact authorized review revision", async () => {
      await writer.save(input);
      await client.query(
        `UPDATE "GitLabProjectProvisioning" SET "phase"='completed'`,
      );
      await client.query(
        `UPDATE "GitLabProtectedReviewConfig" SET "runtimeImage"=NULL`,
      );
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).rejects.toThrow("gitlab_publisher_credential_unavailable");
      await client.query(
        `UPDATE "GitLabProtectedReviewConfig" SET "runtimeImage"='ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"d".repeat(64)}'`,
      );
      await client.query(
        `UPDATE "ReviewRequestedIntent" SET "state"='dispatched', "authorizationId"='run'`,
      );
      await client.query(
        `INSERT INTO "ReviewRunAuthorization" VALUES ('run','workspace','repository','identity',5,'${headSha}','100','1','active',clock_timestamp()+interval '1 hour','${"e".repeat(40)}','${"c".repeat(40)}')`,
      );
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).rejects.toThrow("gitlab_publisher_credential_unavailable");
      await client.query(
        `UPDATE "ReviewRunAuthorization" SET "baseSha"='${"b".repeat(40)}', "mergeBaseSha"='${"f".repeat(40)}'`,
      );
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).rejects.toThrow("gitlab_publisher_credential_unavailable");
      await client.query(
        `UPDATE "ReviewRunAuthorization" SET "mergeBaseSha"='${"c".repeat(40)}'`,
      );
      await expect(
        reader.read({
          requestId,
          accountId: "57",
          sourceBaseUrl: "https://gitlab.com",
        }),
      ).resolves.toBe(input.token);
    });

    it("reads runtime configuration scope under the restricted API role and rejects revoked access", async () => {
      await client.query(
        `UPDATE "GitLabProjectProvisioning" SET "phase"='completed'`,
      );
      const identity = {
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
      };
      const read = () =>
        prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL ROLE reviewrouter_api`);
          return readGitLabRuntimeTarget(tx, identity);
        });
      await expect(read()).resolves.toEqual({
        projectId: "123",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
      });
      await client.query(`DELETE FROM "WorkspaceMember"`);
      await expect(read()).resolves.not.toBeNull();
      await client.query(`UPDATE "RepositoryConnection" SET "selected"=false`);
      await expect(read()).resolves.toBeNull();
      await client.query(`UPDATE "RepositoryConnection" SET "selected"=true`);
      // The relay NVIDIA source gate reuses this reader: every binding fact
      // below must deny on its own, and a self-managed base URL saved in both
      // the identity and the connection never widens the trusted source.
      for (const [deny, restore] of [
        [
          `UPDATE "RepositoryConnection" SET "archived"=true`,
          `UPDATE "RepositoryConnection" SET "archived"=false`,
        ],
        [
          `UPDATE "GitLabInstallation" SET "status"='suspended'`,
          `UPDATE "GitLabInstallation" SET "status"='active'`,
        ],
        [
          `UPDATE "ScmRepositoryIdentity" SET "unboundAt"=clock_timestamp()`,
          `UPDATE "ScmRepositoryIdentity" SET "unboundAt"=NULL`,
        ],
        [
          `UPDATE "ScmRepositoryIdentity" SET "currentRepositoryConnectionId"='other-repository'`,
          `UPDATE "ScmRepositoryIdentity" SET "currentRepositoryConnectionId"='repository'`,
        ],
        ...(
          [
            ["ScmRepositoryIdentity", "normalizedSourceBaseUrl"],
            ["RepositoryConnection", "sourceBaseUrl"],
            ["GitLabUserAuthorization", "sourceBaseUrl"],
          ] as const
        ).map(
          ([table, column]) =>
            [
              `UPDATE "${table}" SET "${column}"='https://gitlab.example.test'`,
              `UPDATE "${table}" SET "${column}"='https://gitlab.com'`,
            ] as const,
        ),
        [
          `UPDATE "ScmRepositoryIdentity" SET "normalizedSourceBaseUrl"='https://gitlab.example.test'; UPDATE "RepositoryConnection" SET "sourceBaseUrl"='https://gitlab.example.test'; UPDATE "GitLabUserAuthorization" SET "sourceBaseUrl"='https://gitlab.example.test'`,
          `UPDATE "ScmRepositoryIdentity" SET "normalizedSourceBaseUrl"='https://gitlab.com'; UPDATE "RepositoryConnection" SET "sourceBaseUrl"='https://gitlab.com'; UPDATE "GitLabUserAuthorization" SET "sourceBaseUrl"='https://gitlab.com'`,
        ] as const,
      ] as const) {
        await client.query(deny);
        await expect(read()).resolves.toBeNull();
        await client.query(restore);
        await expect(read()).resolves.not.toBeNull();
      }
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL ROLE reviewrouter_api`);
          return readGitLabRuntimeTarget(tx, {
            ...identity,
            workspaceId: "foreign-workspace",
          });
        }),
      ).resolves.toBeNull();
      await client.query(
        `UPDATE "GitLabUserAuthorization" SET "accessTokenExpiresAt"=clock_timestamp()-interval '1 second'`,
      );
      await expect(read()).resolves.toBeNull();
    });

    it("revalidates a GitLab run against provider responses and current custody under the API role", async () => {
      await writer.save(input);
      const scope = {
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: "identity",
        pullRequestNumber: 5,
      };
      const baseSha = "b".repeat(40),
        mergeBaseSha = "c".repeat(40);
      const revisionHash = createHash("sha256")
        .update(canonicalJson({ ...scope, baseSha, mergeBaseSha, headSha }))
        .digest("hex");
      await client.query(
        `UPDATE "GitLabProjectProvisioning" SET "phase"='completed'`,
      );
      await client.query(
        `UPDATE "GitLabProtectedReviewConfig" SET "targetBranch"='main', "configSha"='${"e".repeat(40)}'`,
      );
      await client.query(
        `UPDATE "ReviewRequestedIntent" SET "admissionState"='admitted', "reviewRevisionHash"=$1`,
        [revisionHash],
      );
      await client.query(
        `INSERT INTO "ReviewRunAuthorization" ("authorizationId","workspaceId","repositoryConnectionId","scmRepositoryIdentityId","pullRequestNumber","headSha","sourceRunId","sourceRunAttempt","state","expiresAt","baseSha","mergeBaseSha","reviewRevisionHash","maxExpiresAt","createdAt") VALUES ('run','workspace','repository','identity',5,$1,'100','1','active',clock_timestamp()+interval '1 hour',$2,$3,$4,clock_timestamp()+interval '1 hour',clock_timestamp())`,
        [headSha, baseSha, mergeBaseSha, revisionHash],
      );
      let currentHead = headSha;
      const fetchImpl = vi.fn(
        async (url: string | URL | Request, init?: RequestInit) => {
          expect(init?.headers).toMatchObject({ "PRIVATE-TOKEN": input.token });
          if (String(url).includes("/versions?"))
            return Response.json([
              {
                id: 7,
                state: "collected",
                head_commit_sha: headSha,
                base_commit_sha: mergeBaseSha,
              },
            ]);
          if (String(url).includes("/repository/branches/"))
            return Response.json({ name: "main", commit: { id: baseSha } });
          return Response.json({
            project_id: 123,
            iid: 5,
            source_project_id: 123,
            target_project_id: 123,
            state: "opened",
            sha: currentHead,
            target_branch: "main",
            changes_count: "1",
            title: "Review title",
            description: "Review description",
            author: { username: "author" },
            draft: false,
            labels: ["bug"],
          });
        },
      ) as unknown as typeof fetch;
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE reviewrouter_api`);
        const current = new GitLabCurrentReviewRevision(
          tx as unknown as PrismaClient,
          env,
          fetchImpl,
        );
        await expect(current.hasCurrentLocalScope(scope)).resolves.toBe(true);
        await expect(current.readLifecycleTarget(scope)).resolves.toEqual({
          instance: expect.objectContaining({ baseUrl: "https://gitlab.com" }),
          projectId: "123",
          botUserId: "57",
          token: input.token,
        });
        await expect(current.resolve(scope)).resolves.toEqual({
          status: "found",
          revision: {
            baseSha,
            mergeBaseSha,
            headSha,
            reviewRevisionHash: revisionHash,
          },
        });
        await expect(current.readReviewMetadata(scope)).resolves.toEqual({
          number: 5,
          title: "Review title",
          body: "Review description",
          author: "author",
          draft: false,
          labels: ["bug"],
          baseSha,
          mergeBaseSha,
          headSha,
        });
      });
      expect(fetchImpl).toHaveBeenCalledTimes(12);
      await client.query(
        `UPDATE "ReviewRequestedIntent" SET "state"='dispatched', "authorizationId"='run', "executionId"='execution'`,
      );
      const linked = new GitLabCurrentReviewRevision(prisma, env, fetchImpl);
      await expect(linked.resolve(scope)).resolves.toMatchObject({
        status: "found",
      });
      currentHead = "f".repeat(40);
      const current = new GitLabCurrentReviewRevision(prisma, env, fetchImpl);
      await expect(current.resolve(scope)).resolves.toEqual({
        status: "unavailable",
      });
      await expect(current.readReviewMetadata(scope)).resolves.toBeNull();
      await client.query(
        `UPDATE "ReviewRunAuthorization" SET "state"='revoked'`,
      );
      await expect(current.hasCurrentLocalScope(scope)).resolves.toBe(false);
      await expect(current.readLifecycleTarget(scope)).resolves.toBeNull();
      await expect(current.resolve(scope)).resolves.toEqual({
        status: "unavailable",
      });
    });

    it("releases the exact publisher under the restricted API role without OAuth token access", async () => {
      await writer.save(input);
      await client.query(
        `UPDATE "GitLabProjectProvisioning" SET "phase"='completed'`,
      );
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE reviewrouter_api`);
        const restrictedReader =
          new PrismaGitLabProtectedPublisherCredentialReader(
            tx as unknown as PrismaClient,
            env,
          );
        await expect(
          restrictedReader.read({
            requestId,
            accountId: "57",
            sourceBaseUrl: "https://gitlab.com",
          }),
        ).resolves.toBe(input.token);
        const rights = await tx.$queryRaw<
          Array<{ oauth: boolean; publisher: boolean }>
        >`
          SELECT has_column_privilege(current_user, 'public."GitLabUserAuthorization"', 'status', 'SELECT') AS oauth,
                 has_table_privilege(current_user, 'public."GitLabProjectPublisherCredential"', 'SELECT') AS publisher
        `;
        expect(rights[0]).toEqual({ oauth: true, publisher: true });
      });
    });
  },
);
