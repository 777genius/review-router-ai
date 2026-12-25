import { Client } from "pg";
import { createPrismaClient } from "@reviewrouter/platform-db";
import { encryptServerToken } from "@reviewrouter/features-auth";
import {
  PrismaGitLabAutomationStore,
  type GitLabConnectionConfiguration,
  type GitLabConnectionLease,
  type GitLabConnectionOAuthPort,
} from "@reviewrouter/features-auth/gitlab-connection";
import { GitLabAutomationCredentialLeases } from "../../../../../../worker/src/gitlab-automation-credential-leases";
import { GitLabRepositoryMetadataSynchronizer } from "../../../../../../worker/src/gitlab-repository-metadata-synchronization";
import { GitLabReviewIngressScopes } from "../../../../../../worker/src/gitlab-review-ingress-scope";
import { dotComInstances } from "../../../../../../worker/src/test-support/gitlab-instances";

/** Real selected-project metadata sync on a disposable CI project and database. */
export async function qualifyLiveGitLabRepositorySync(input: {
  lease: GitLabConnectionLease;
  assertCurrent: () => Promise<void>;
  oauth: Pick<GitLabConnectionOAuthPort, "refresh">;
  configuration: GitLabConnectionConfiguration;
  env: Readonly<Record<string, string | undefined>>;
}): Promise<void> {
  const workerUrl = process.env.GITLAB_LIVE_SYNC_WORKER_URL;
  const adminUrl = process.env.GITLAB_LIVE_SYNC_ADMIN_URL;
  if (
    !workerUrl ||
    !adminUrl ||
    process.env.CI !== "true" ||
    process.env.CI_PROJECT_ID !== "90292267"
  )
    throw new Error("disposable_gitlab_live_sync_required");
  const worker = new URL(workerUrl),
    admin = new URL(adminUrl);
  if (
    worker.hostname !== "postgres" ||
    admin.hostname !== "postgres" ||
    worker.pathname !== "/review_router_dimy" ||
    admin.pathname !== worker.pathname ||
    worker.username !== "reviewrouter_worker" ||
    admin.username !== "postgres"
  )
    throw new Error("disposable_gitlab_live_sync_required");
  const api = "https://gitlab.com/api/v4/projects/90292267";
  const headers = {
    Authorization: `Bearer ${input.lease.accessToken}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  const read = await fetch(api, { headers, redirect: "error" });
  if (!read.ok)
    throw new Error("disposable_gitlab_live_sync_project_unavailable");
  const project = (await read.json()) as {
    id: number;
    name: string;
    path_with_namespace: string;
    default_branch: string;
    visibility: string;
    archived: boolean;
  };
  if (
    project.id !== 90292267 ||
    project.path_with_namespace !==
      "quantjumppro/rr-custody-ci-1797247056162" ||
    !project.name ||
    !project.default_branch ||
    project.visibility !== "private" ||
    project.archived
  )
    throw new Error("disposable_gitlab_live_sync_project_invalid");
  const originalName = project.name;
  const renamed = `${originalName.slice(0, 200)} sync qualification`;
  const db = new Client({ connectionString: adminUrl });
  const prisma = createPrismaClient({ databaseUrl: workerUrl, poolMax: 4 });
  await db.connect();
  let renameAttempted = false;
  try {
    await input.assertCurrent();
    await db.query("BEGIN");
    try {
      await db.query(
        `UPDATE "WorkspaceMember" SET role='admin' WHERE id='scope-member'`,
      );
      await db.query(
        `UPDATE "GitLabInstallation" SET "namespacePath"=$1, status='active' WHERE id='scope-installation'`,
        [project.path_with_namespace],
      );
      await db.query(
        `UPDATE "ScmRepositoryIdentity" SET "externalRepositoryId"='90292267' WHERE "scmRepositoryIdentityId"='scope-identity'`,
      );
      await db.query(
        `UPDATE "RepositoryConnection" SET "externalRepositoryId"='90292267', "fullName"=$1, owner=$2, name=$3, "defaultBranch"=$4, visibility='private', selected=true, archived=false, "lastSyncedAt"=NULL WHERE id='scope-repository'`,
        [
          project.path_with_namespace,
          "quantjumppro",
          originalName,
          project.default_branch,
        ],
      );
      await db.query(
        `UPDATE "GitLabProjectProvisioning" SET "projectId"='90292267', phase='completed', "authorizationRevision"=1 WHERE "authorizationId"='scope-auth'`,
      );
      await db.query(
        `UPDATE "GitLabUserAuthorization" SET status='active', scope='api', revision=1, "clientId"=$1, "externalUserId"=$2, "encryptedAccessToken"=$3, "encryptedRefreshToken"=$4, "accessTokenExpiresAt"=$5, "refreshAttemptId"=NULL, "refreshDeadline"=NULL WHERE id='scope-auth'`,
        [
          input.configuration.clientId,
          input.lease.externalUserId,
          encryptServerToken(input.lease.accessToken, input.env),
          encryptServerToken("disposable-unused-refresh", input.env),
          input.lease.accessTokenExpiresAt,
        ],
      );
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
    renameAttempted = true;
    const changed = await fetch(api, {
      method: "PUT",
      headers,
      redirect: "error",
      body: JSON.stringify({ name: renamed }),
    });
    if (!changed.ok)
      throw new Error("disposable_gitlab_live_sync_rename_failed");
    const leases = new GitLabAutomationCredentialLeases(
      new PrismaGitLabAutomationStore(prisma, input.env),
      dotComInstances(input),
    );
    const sync = new GitLabRepositoryMetadataSynchronizer(
      prisma,
      new GitLabReviewIngressScopes(prisma, input.configuration.clientId),
      leases,
      dotComInstances(),
    );
    const result = await sync.synchronize(10);
    if (result.scanned !== 1 || result.updated !== 1 || result.failed !== 0)
      throw new Error("disposable_gitlab_live_sync_failed");
    const rows = await db.query(
      `SELECT r.name, r."fullName", r."lastSyncedAt", g."namespacePath" FROM "RepositoryConnection" r JOIN "GitLabInstallation" g ON g.id=r."gitlabInstallationId" WHERE r.id='scope-repository'`,
    );
    if (
      rows.rows.length !== 1 ||
      rows.rows[0].name !== renamed ||
      rows.rows[0].fullName !== project.path_with_namespace ||
      rows.rows[0].namespacePath !== project.path_with_namespace ||
      !(rows.rows[0].lastSyncedAt instanceof Date)
    )
      throw new Error("disposable_gitlab_live_sync_result_invalid");
    await input.assertCurrent();
  } finally {
    const restoreOriginalName = async (): Promise<void> => {
      if (!renameAttempted) return;
      const restored = await fetch(api, {
        method: "PUT",
        headers,
        redirect: "error",
        body: JSON.stringify({ name: originalName }),
      });
      if (!restored.ok)
        throw new Error("disposable_gitlab_live_sync_restore_failed");
    };
    try {
      await restoreOriginalName();
    } finally {
      await prisma.$disconnect();
      await db.end();
    }
  }
}
