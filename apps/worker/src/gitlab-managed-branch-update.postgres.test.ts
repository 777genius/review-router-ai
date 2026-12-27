import { dotComInstances } from "./test-support/gitlab-instances";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { encryptServerToken } from "@reviewrouter/features-auth";
import { PrismaGitLabAutomationStore } from "@reviewrouter/features-auth/gitlab-connection";
import { renderGitLabProtectedReviewCiConfig } from "@reviewrouter/features-gitlab-integration";
import { createPrismaClient } from "@reviewrouter/platform-db";
import { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import {
  GitLabManagedBranchUpdateSweep,
  parseGitLabBranchUpdateProjects,
} from "./gitlab-managed-branch-update";
import { GitLabProtectedReviewConfigStore } from "./gitlab-protected-review-config-store";
import { GitLabReviewIngressScopes } from "./gitlab-review-ingress-scope";

// Runs inside deploy/hetzner/db-grants/web-gitlab-inventory.test.sh, on every
// real migration and with the real worker grants.
const workerUrl = process.env.GITLAB_ROTATION_TEST_WORKER_URL;
const adminUrl = process.env.GITLAB_ROTATION_TEST_ADMIN_URL;
if (workerUrl || adminUrl) {
  const worker = new URL(workerUrl!),
    admin = new URL(adminUrl!);
  if (
    process.env.CI !== "true" ||
    worker.hostname !== "postgres" ||
    admin.hostname !== "postgres" ||
    worker.pathname !== "/review_router_dimy" ||
    admin.pathname !== worker.pathname ||
    worker.username !== "reviewrouter_worker"
  )
    throw new Error("disposable_gitlab_branch_update_database_required");
}
const env = {
  REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY:
    "synthetic-test-encryption-secret-at-least-32",
};
const image = (digit: string) =>
  `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${digit.repeat(64)}`;
const branch = `reviewrouter/managed-${"a".repeat(32)}`;
const oldImage = image("1");
const newImage = image("2");
const oldSha = "b".repeat(40);
const newSha = "c".repeat(40);

/** A GitLab project whose first commit response is lost after it lands. */
function provider(fullName: string) {
  const state = {
    head: oldSha,
    posts: 0,
    loseResponse: true,
    offline: false,
    refuse: false,
    pushLevel: 0,
  };
  const contentAt = (ref: string) =>
    renderGitLabProtectedReviewCiConfig({
      runtimeImage: ref === oldSha ? oldImage : newImage,
    });
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    const path = decodeURIComponent(url.pathname).replace(
      "/api/v4/projects/7654321",
      "",
    );
    if (path === "")
      return Response.json({
        id: 7654321,
        path_with_namespace: fullName,
        default_branch: "main",
        ci_config_path: "",
        ci_pipeline_variables_minimum_override_role: "no_one_allowed",
      });
    if (path === `/repository/branches/${branch}`)
      return Response.json({
        name: branch,
        protected: true,
        commit: { id: state.head },
      });
    if (path === "/protected_branches")
      return Response.json([
        {
          name: branch,
          allow_force_push: false,
          push_access_levels: [{ access_level: state.pushLevel }],
          merge_access_levels: [{ access_level: 40 }],
        },
      ]);
    if (path === "/repository/commits" && init?.method === "POST") {
      if (state.offline) throw new Error("connection refused");
      if (state.refuse) return new Response("{}", { status: 403 });
      state.posts++;
      const body = JSON.parse(String(init.body));
      expect(body.actions[0]).toMatchObject({
        last_commit_id: oldSha,
        content: contentAt(newSha),
      });
      state.head = newSha;
      if (state.loseResponse) throw new Error("connection reset");
      return Response.json({ id: newSha, parent_ids: [oldSha] });
    }
    if (path === `/repository/commits/${newSha}`)
      return Response.json({ id: newSha, parent_ids: [oldSha] });
    if (path === "/repository/tree")
      return Response.json(
        url.searchParams.get("page") === "1"
          ? [
              {
                name: ".gitlab-ci.yml",
                path: ".gitlab-ci.yml",
                type: "blob",
                mode: "100644",
                id: url.searchParams.get("ref"),
              },
            ]
          : [],
      );
    const ref = url.searchParams.get("ref") ?? "";
    if (path === "/repository/files/.gitlab-ci.yml/raw")
      return new Response(contentAt(ref));
    if (path === "/repository/files/.gitlab-ci.yml")
      return Response.json({
        file_path: ".gitlab-ci.yml",
        encoding: "base64",
        content: Buffer.from(contentAt(ref)).toString("base64"),
        last_commit_id: ref,
      });
    if (path === "/ci/lint") {
      const { content } = JSON.parse(String(init?.body)) as { content: string };
      return Response.json({
        valid: true,
        merged_yaml: content
          .split("---\n")[1]!
          .replace(/\$\[\[ inputs\.[a-z0-9_]+ \]\]/gu, ""),
      });
    }
    throw new Error(`unexpected provider request ${path}`);
  });
  return { state, fetchImpl };
}

describe.skipIf(!workerUrl || !adminUrl)(
  "automatic GitLab managed branch update on PostgreSQL",
  () => {
    let admin: Client;
    let prisma: ReturnType<typeof createPrismaClient>;
    beforeAll(async () => {
      admin = new Client({ connectionString: adminUrl });
      prisma = createPrismaClient({ databaseUrl: workerUrl!, poolMax: 4 });
      await admin.connect();
      await admin.query("SET timezone='UTC'");
      await admin.query(
        `UPDATE "GitLabUserAuthorization" SET "encryptedAccessToken"=$1, "encryptedRefreshToken"=$2, "accessTokenExpiresAt"=clock_timestamp()+interval '3 days' WHERE id='scope-auth'`,
        [
          encryptServerToken("human-oauth", env),
          encryptServerToken("refresh-token", env),
        ],
      );
      await admin.query(
        `UPDATE "GitLabProjectProvisioning" SET "managedBranchName"=$1, "managedBranchBaseSha"=$2, "managedBranchCommitSha"=$3, "managedBranchRuntimeImage"=$4, "managedBranchBaseHasRootCi"=false, "managedBranchState"='ready' WHERE "projectId"='7654321'`,
        [branch, "d".repeat(40), oldSha, oldImage],
      );
    });
    afterAll(async () => {
      await admin.query(
        `DELETE FROM "GitLabProtectedReviewConfig" WHERE "requestId" LIKE 'update-%'`,
      );
      await asReplica(
        `DELETE FROM "ReviewPublicationOperationAttemptV2" WHERE "publicationAttemptId"='update-publication'`,
      );
      for (const table of [
        "ReviewPublicationAttemptV2",
        "ReviewRunAuthorization",
        "ReviewRequestedIntent",
      ])
        await asReplica(
          `DELETE FROM "${table}" WHERE "repositoryConnectionId"='scope-repository'`,
        );
      await admin.query(
        `UPDATE "GitLabProjectProvisioning" SET "managedBranchName"=NULL, "managedBranchBaseSha"=NULL, "managedBranchCommitSha"=NULL, "managedBranchRuntimeImage"=NULL, "managedBranchBaseHasRootCi"=NULL, "managedBranchState"=NULL, "managedBranchTargetImage"=NULL WHERE "projectId"='7654321'`,
      );
      await admin.query(
        `UPDATE "GitLabUserAuthorization" SET "encryptedAccessToken"='fixture', "encryptedRefreshToken"='fixture' WHERE id='scope-auth'`,
      );
      await prisma.$disconnect();
      await admin.end();
    });
    /** Seed only the columns the claim reads; other invariants are not under test. */
    async function asReplica(sql: string) {
      await admin.query("SET session_replication_role=replica");
      try {
        await admin.query(sql);
      } finally {
        await admin.query("SET session_replication_role=origin");
      }
    }
    async function seed(table: string, values: Record<string, unknown>) {
      const { rows } = await admin.query<{
        name: string;
        type: string;
        label: string | null;
      }>(
        `SELECT a.attname AS name, a.atttypid::regtype::text AS type,
          (SELECT e.enumlabel FROM pg_enum e WHERE e.enumtypid=a.atttypid ORDER BY e.enumsortorder LIMIT 1) AS label
        FROM pg_attribute a WHERE a.attrelid=$1::regclass AND a.attnum>0 AND NOT a.attisdropped AND a.attnotnull AND NOT a.atthasdef`,
        [`"${table}"`],
      );
      const row: Record<string, unknown> = { ...values };
      for (const { name, type, label } of rows)
        row[name] ??=
          label ??
          (type.startsWith("timestamp")
            ? "2099-01-01"
            : type === "jsonb"
              ? "[]"
              : /int|numeric/u.test(type)
                ? 1
                : type === "boolean"
                  ? false
                  : "a".repeat(64));
      const names = Object.keys(row);
      const literals = names.map((name) =>
        row[name] === null
          ? "NULL"
          : `'${String(row[name]).replaceAll("'", "''")}'`,
      );
      await asReplica(
        `INSERT INTO "${table}" (${names.map((name) => `"${name}"`).join(",")}) VALUES (${literals.join(",")})`,
      );
    }
    const receipt = async () =>
      (
        await admin.query(
          `SELECT "managedBranchState" AS state, "managedBranchCommitSha" AS sha, "managedBranchRuntimeImage" AS image, "managedBranchTargetImage" AS target FROM "GitLabProjectProvisioning" WHERE "projectId"='7654321'`,
        )
      ).rows[0];

    it("waits for running work, survives a lost commit response and never commits twice", async () => {
      const { rows } = await admin.query(
        `SELECT "fullName" FROM "RepositoryConnection" WHERE id='scope-repository'`,
      );
      const { state, fetchImpl } = provider(rows[0].fullName);
      let clock = Date.now();
      const release = { inspect: vi.fn().mockResolvedValue({}) };
      const dependencies = {
        prisma,
        scopes: new GitLabReviewIngressScopes(prisma, "client"),
        leases: new GitLabAutomationCredentialLeases(
          new PrismaGitLabAutomationStore(prisma, env),
          dotComInstances({
            configuration: {
              sourceBaseUrl: "https://gitlab.com",
              clientId: "client",
              callbackUrl:
                "https://example.com/api/connections/gitlab/callback",
            },
            oauth: { refresh: vi.fn() },
            fetch: fetchImpl,
          }),
        ),
        release: release as never,
        instances: dotComInstances(),
        currentImage: newImage,
        selfManagedImages: new Set<string>(),
        now: () => new Date(clock),
      };
      const off = new GitLabManagedBranchUpdateSweep({
        ...dependencies,
        projects: parseGitLabBranchUpdateProjects(undefined),
      });
      await expect(off.run(10)).resolves.toMatchObject({ scanned: 0 });
      const sweep = new GitLabManagedBranchUpdateSweep({
        ...dependencies,
        projects: parseGitLabBranchUpdateProjects("7654321"),
      });
      const run = async () => {
        const result = await sweep.run(10);
        await sweep.run(10); // Reset the cursor; the retry delay skips the row.
        clock += 121_000;
        return result;
      };
      const ready = {
        state: "ready",
        sha: oldSha,
        image: oldImage,
        target: null,
      };
      const busy = { scanned: 1, updated: 0, failed: 0 };
      const target = {
        workspaceId: "scope-workspace",
        repositoryConnectionId: "scope-repository",
        scmRepositoryIdentityId: "scope-identity",
      };
      const refused = { scanned: 1, updated: 0, failed: 1 };
      const sixHours = 6 * 60 * 60_000;
      // An unavailable release leaves the old digest ready before any GitLab request.
      release.inspect.mockRejectedValueOnce(
        new Error("gitlab_runtime_release_unavailable"),
      );
      await expect(run()).resolves.toEqual(refused);
      await expect(receipt()).resolves.toEqual(ready);
      expect(fetchImpl).not.toHaveBeenCalled();
      release.inspect.mockClear();
      clock += sixHours;

      // Nobody may push: no claim, and no early retry.
      await expect(run()).resolves.toEqual(refused);
      await expect(receipt()).resolves.toEqual(ready);
      state.pushLevel = 40;
      await expect(run()).resolves.toEqual(busy);
      expect(release.inspect).toHaveBeenCalledTimes(1);
      clock += sixHours;

      await seed("ReviewRequestedIntent", {
        ...target,
        requestId: "update-request",
        state: "awaiting_authorization",
        sourceRunId: "100",
        sourceRunAttempt: "200",
        submissionStartedAt: "2020-01-01",
        nextResolutionAt: "2099-01-01",
        resolutionDeadlineAt: "2099-01-01",
      });
      await expect(run()).resolves.toEqual(busy);
      expect(release.inspect).toHaveBeenCalledWith(newImage);

      // A dispatched request blocks while its job runs or its result publishes.
      await asReplica(
        `UPDATE "ReviewRequestedIntent" SET state='dispatched', "nextResolutionAt"=NULL, "authorizationId"='update-authorization' WHERE "requestId"='update-request'`,
      );
      await seed("ReviewRunAuthorization", {
        ...target,
        authorizationId: "update-authorization",
        state: "active",
        createdAt: "2020-01-01",
      });
      await expect(run()).resolves.toEqual(busy);
      await seed("ReviewPublicationAttemptV2", {
        ...target,
        publicationAttemptId: "update-publication",
        authorizationId: "update-authorization",
        state: "publishing",
      });
      await expect(run()).resolves.toEqual(busy);
      await expect(receipt()).resolves.toEqual(ready);
      expect(state.posts).toBe(0);

      // A revoked run still settles issued writes until their window ends.
      const setAuthorization = (value: "active" | "revoked") =>
        asReplica(
          `UPDATE "ReviewRunAuthorization" SET state='${value}' WHERE "authorizationId"='update-authorization'`,
        );
      await setAuthorization("revoked");
      await seed("ReviewPublicationOperationAttemptV2", {
        publicationAttemptId: "update-publication",
        startedAt: "2020-01-01",
        effectReportUntil: "2099-01-01",
      });
      await expect(run()).resolves.toEqual(busy);
      await expect(receipt()).resolves.toEqual(ready);
      await asReplica(
        `UPDATE "ReviewPublicationOperationAttemptV2" SET "effectReportUntil"='2021-01-01' WHERE "publicationAttemptId"='update-publication'`,
      );
      state.offline = true;
      await expect(run()).resolves.toEqual({
        scanned: 1,
        updated: 0,
        failed: 1,
      });
      await expect(receipt()).resolves.toMatchObject({
        state: "update_pending",
      });
      state.offline = false;
      // GitLab refuses the retry: reviews continue on the previous image.
      state.refuse = true;
      await expect(run()).resolves.toEqual(refused);
      await expect(receipt()).resolves.toEqual(ready);
      state.refuse = false;
      await expect(run()).resolves.toEqual(busy);
      clock += sixHours;
      await setAuthorization("active");

      // The commit lands but its response is lost: keep the claim, not a guess.
      await asReplica(
        `UPDATE "ReviewPublicationAttemptV2" SET state='terminal', "terminalOutcome"='succeeded' WHERE "publicationAttemptId"='update-publication'`,
      );

      // A capture that is still committing is seen by the claim.
      const setClaim = (from: string, until: string) =>
        asReplica(
          `UPDATE "ReviewRequestedIntent" SET "claimedAt"='${from}', "claimUntil"='${until}' WHERE "requestId"='update-prepared'`,
        );
      await seed("ReviewRequestedIntent", {
        ...target,
        requestId: "update-prepared",
        deliveryIdentityHash: "9".repeat(64),
        pullRequestNumber: 2,
        state: "dispatching",
        version: 1,
        claimId: "update-claim",
        claimOwnerIdHash: "owner",
        claimFencingToken: 1,
        claimedAt: "2020-01-01",
        claimUntil: "2099-01-01",
        headSha: "1".repeat(40),
        baseSha: "2".repeat(40),
        mergeBaseSha: "3".repeat(40),
      });
      const capture = (configSha: string, runtimeImage: string) =>
        new GitLabProtectedReviewConfigStore(prisma).capture({
          requestId: "update-prepared",
          expectedVersion: 1n,
          claimId: "update-claim",
          ownerIdHash: "owner",
          fencingToken: 1n,
          projectId: "7654321",
          headSha: "1".repeat(40),
          targetBranch: "main",
          targetSha: "2".repeat(40),
          mergeBaseSha: "3".repeat(40),
          protectedBranch: branch,
          configSha,
          configRefUri: `gitlab.com/${rows[0].fullName}//.gitlab-ci.yml@refs/heads/${branch}`,
          runtimeImage,
        });
      const waiting = (count: number) =>
        vi.waitFor(async () => {
          const locks = await admin.query(
            `SELECT count(DISTINCT pid)::int AS count FROM pg_locks WHERE NOT granted`,
          );
          expect(locks.rows[0].count).toBe(count);
        });
      await admin.query("BEGIN");
      await admin.query(
        `SELECT 1 FROM "ReviewRequestedIntent" WHERE "requestId"='update-prepared' FOR UPDATE`,
      );
      const captured = capture(oldSha, oldImage);
      await waiting(1);
      const racing = run();
      await waiting(2);
      await admin.query("COMMIT");
      await captured;
      await expect(racing).resolves.toEqual(busy);
      await expect(receipt()).resolves.toEqual(ready);
      await setClaim("2020-01-01", "2020-01-02");

      await expect(run()).resolves.toEqual({
        scanned: 1,
        updated: 0,
        failed: 1,
      });
      await expect(receipt()).resolves.toEqual({
        ...ready,
        state: "update_pending",
        target: newImage,
      });

      fetchImpl.mockClear();
      // A release can be revoked while the worker waits to recover the
      // external commit. Its presence on GitLab alone must not make it ready.
      release.inspect.mockRejectedValueOnce(
        new Error("gitlab_runtime_release_unavailable"),
      );
      await expect(run()).resolves.toEqual(refused);
      await expect(receipt()).resolves.toEqual({
        ...ready,
        state: "update_pending",
        target: newImage,
      });
      expect(state.posts).toBe(1);
      expect(fetchImpl).not.toHaveBeenCalled();
      // Restart with updates disabled and a different default image. A pending
      // claim must finish with its recorded target, even on a restarted worker.
      const restarted = new GitLabManagedBranchUpdateSweep({
        ...dependencies,
        currentImage: image("3"),
        projects: parseGitLabBranchUpdateProjects(undefined),
      });
      release.inspect.mockClear();
      await expect(restarted.run(10)).resolves.toEqual({
        scanned: 1,
        updated: 1,
        failed: 0,
      });
      expect(release.inspect).toHaveBeenCalledExactlyOnceWith(newImage);
      await expect(receipt()).resolves.toEqual({
        state: "ready",
        sha: newSha,
        image: newImage,
        target: null,
      });
      expect(state.posts).toBe(1);
      // The abandoned preparation can capture the new commit on its retry.
      await setClaim("2020-01-01", "2099-01-01");
      await expect(capture(newSha, newImage)).resolves.toBeUndefined();
      await expect(run()).resolves.toEqual({
        scanned: 0,
        updated: 0,
        failed: 0,
      });
    });
  },
);
