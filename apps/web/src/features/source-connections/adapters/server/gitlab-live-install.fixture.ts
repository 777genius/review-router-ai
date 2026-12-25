import { Client } from "pg";
import { createPrismaClient } from "@reviewrouter/platform-db";
import { encryptServerToken } from "@reviewrouter/features-auth";
import type { GitLabConnectionLease } from "@reviewrouter/features-auth/gitlab-connection";
import {
  GitLabInstallationGateway,
  GitLabManagedReviewBranchGateway,
  GitLabProjectReviewWebhook,
  GitLabProjectServiceAccounts,
} from "@reviewrouter/features-gitlab-integration";
import { installProtectedGitLabAccountProject } from "./gitlab-protected-account-install";
import { PrismaGitLabInstallationInventory } from "./gitlab-installation-inventory";
import { PrismaGitLabPublisherJournal } from "./gitlab-project-publisher-journal";
import { PrismaGitLabProtectedPublisherCredentialWriter } from "./gitlab-protected-publisher-credential";
import { PrismaGitLabProjectWebhookProvisioner } from "./gitlab-project-webhook-provisioner";
import { qualifyInstalledGitLabPublication } from "./gitlab-live-installed-publication.fixture";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

/** Exercise the actual protected installer on a newly created disposable project. */
export async function qualifyLiveGitLabInstallation(input: {
  lease: GitLabConnectionLease;
  assertCurrent: () => Promise<void>;
  clientId: string;
  env: Readonly<Record<string, string | undefined>>;
}): Promise<void> {
  const projectId = process.env.GITLAB_LIVE_INSTALL_PROJECT_ID;
  const projectPath = process.env.GITLAB_LIVE_INSTALL_PROJECT_PATH;
  const adminUrl = process.env.GITLAB_LIVE_INSTALL_ADMIN_URL;
  const webUrl = process.env.GITLAB_LIVE_INSTALL_WEB_URL;
  if (
    process.env.CI !== "true" ||
    process.env.CI_PROJECT_ID !== "90292267" ||
    !projectId ||
    !/^[1-9][0-9]{0,15}$/u.test(projectId) ||
    projectId === "90292267" ||
    !projectPath ||
    !/^quantjumppro\/rr-live-installer-[0-9]+$/u.test(projectPath) ||
    !adminUrl ||
    !webUrl
  )
    throw new Error("disposable_gitlab_live_install_required");
  const admin = new URL(adminUrl),
    web = new URL(webUrl);
  if (
    admin.hostname !== "postgres" ||
    web.hostname !== "postgres" ||
    admin.pathname !== "/review_router_dimy" ||
    web.pathname !== admin.pathname ||
    admin.username !== "postgres" ||
    web.username !== "reviewrouter_web"
  )
    throw new Error("disposable_gitlab_live_install_required");
  const root = `https://gitlab.com/api/v4/projects/${projectId}`;
  const headers = {
    Authorization: `Bearer ${input.lease.accessToken}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  const projectResponse = await fetch(root, { headers, redirect: "error" });
  if (!projectResponse.ok) throw new Error("disposable_gitlab_project_missing");
  const project = (await projectResponse.json()) as {
    id: number;
    path_with_namespace: string;
    visibility: string;
    default_branch: string;
  };
  if (
    String(project.id) !== projectId ||
    project.path_with_namespace !== projectPath ||
    project.visibility !== "private" ||
    project.default_branch !== "main"
  )
    throw new Error("disposable_gitlab_project_invalid");
  const db = new Client({ connectionString: adminUrl });
  const prisma = createPrismaClient({ databaseUrl: webUrl, poolMax: 4 });
  await db.connect();
  try {
    await db.query(
      `UPDATE "GitLabUserAuthorization" SET status='active', scope='api', revision=1, "clientId"=$1, "externalUserId"=$2, "encryptedAccessToken"=$3, "encryptedRefreshToken"=$4, "accessTokenExpiresAt"=$5, "refreshAttemptId"=NULL, "refreshDeadline"=NULL WHERE id='scope-auth'`,
      [
        input.clientId,
        input.lease.externalUserId,
        encryptServerToken(input.lease.accessToken, input.env),
        encryptServerToken("disposable-unused-refresh", input.env),
        input.lease.accessTokenExpiresAt,
      ],
    );
    const lease = {
      ...input.lease,
      userId: "scope-user",
      authorizationId: "scope-auth",
      revision: 1,
    };
    const gateway = new GitLabInstallationGateway({
      token: lease.accessToken,
      tokenAuthMode: "bearer",
      assertCurrent: input.assertCurrent,
      instance: gitLabDotCom(async (url, init) => {
        const response = await fetch(url, init);
        if (String(url).includes("/ci/lint") && response.ok) {
          const result = (await response.clone().json()) as {
            valid?: boolean;
            errors?: unknown;
          };
          if (result.valid === false)
            process.stdout.write(
              `GITLAB_LIVE_LINT_DIAGNOSTIC ${JSON.stringify({ errors: result.errors })}\n`,
            );
        }
        return response;
      }),
    });
    const apiBaseUrl = "https://reviewrouter-live-test.invalid";
    const dependencies = {
      gateway,
      accounts: new GitLabProjectServiceAccounts(
        lease.accessToken,
        gitLabDotCom(),
      ),
      branch: new GitLabManagedReviewBranchGateway(
        lease.accessToken,
        input.assertCurrent,
        gitLabDotCom(),
      ),
      journal: new PrismaGitLabPublisherJournal(prisma, "https://gitlab.com"),
      credentials: new PrismaGitLabProtectedPublisherCredentialWriter(
        prisma,
        "https://gitlab.com",
        input.env,
      ),
      inventory: new PrismaGitLabInstallationInventory(prisma),
      webhook: new PrismaGitLabProjectWebhookProvisioner(
        prisma,
        new GitLabProjectReviewWebhook(
          lease.accessToken,
          input.assertCurrent,
          gitLabDotCom(),
        ),
        input.env,
      ),
      assertCurrent: input.assertCurrent,
      now: () => new Date(),
    };
    const setup = {
      workspaceId: "scope-workspace",
      projectId,
      lease,
      runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`,
      sourceBaseUrl: "https://gitlab.com",
      apiBaseUrl,
      audience: "reviewrouter",
    };
    const installed = await installProtectedGitLabAccountProject(
      setup,
      dependencies,
    );
    if (
      installed.result.mode !== "protected_setup_ready" ||
      !installed.installationId
    )
      throw new Error("disposable_gitlab_setup_incomplete");
    const firstReceipt = await db.query(
      `SELECT "accountId", "tokenId", "managedBranchName", "managedBranchCommitSha", "managedBranchState" FROM "GitLabProjectProvisioning" WHERE "projectId"=$1`,
      [projectId],
    );
    const repeated = await installProtectedGitLabAccountProject(
      setup,
      dependencies,
    );
    if (
      repeated.result.mode !== "protected_setup_ready" ||
      repeated.installationId !== installed.installationId
    )
      throw new Error("disposable_gitlab_setup_not_idempotent");
    const repeatedReceipt = await db.query(
      `SELECT "accountId", "tokenId", "managedBranchName", "managedBranchCommitSha", "managedBranchState" FROM "GitLabProjectProvisioning" WHERE "projectId"=$1`,
      [projectId],
    );
    const branchReceipt = firstReceipt.rows[0];
    if (
      firstReceipt.rows.length !== 1 ||
      repeatedReceipt.rows.length !== 1 ||
      JSON.stringify(branchReceipt) !==
        JSON.stringify(repeatedReceipt.rows[0]) ||
      branchReceipt.managedBranchState !== "ready" ||
      !/^reviewrouter\/managed-[a-f0-9]{32}$/u.test(
        branchReceipt.managedBranchName,
      ) ||
      !/^[a-f0-9]{40}$/u.test(branchReceipt.managedBranchCommitSha)
    )
      throw new Error("disposable_gitlab_managed_branch_receipt_invalid");
    const branchResponse = await fetch(
      `${root}/repository/branches/${encodeURIComponent(branchReceipt.managedBranchName)}`,
      { headers, redirect: "error" },
    );
    if (!branchResponse.ok)
      throw new Error("disposable_gitlab_managed_branch_missing");
    const branch = (await branchResponse.json()) as {
      protected?: boolean;
      commit?: { id?: string };
    };
    if (
      !branch.protected ||
      branch.commit?.id !== branchReceipt.managedBranchCommitSha
    )
      throw new Error("disposable_gitlab_managed_branch_changed");
    const saved = await db.query(
      `SELECT p.id, p.phase, p."accountId", p."tokenId", c.ciphertext, r."fullName", r.selected FROM "GitLabProjectProvisioning" p JOIN "GitLabProjectPublisherCredential" c ON c."provisioningId"=p.id JOIN "RepositoryConnection" r ON r."externalRepositoryId"=p."projectId" AND r."workspaceId"=p."workspaceId" WHERE p."projectId"=$1`,
      [projectId],
    );
    if (
      saved.rows.length !== 1 ||
      saved.rows[0].phase !== "completed" ||
      saved.rows[0].fullName !== projectPath ||
      saved.rows[0].selected !== true ||
      !saved.rows[0].accountId ||
      !saved.rows[0].tokenId ||
      !saved.rows[0].ciphertext ||
      saved.rows[0].ciphertext.includes(lease.accessToken)
    )
      throw new Error("disposable_gitlab_setup_receipt_invalid");
    const credential = await dependencies.credentials.readForSetup({
      provisioningId: saved.rows[0].id,
      projectId,
      workspaceId: setup.workspaceId,
      userId: lease.userId,
      authorizationId: lease.authorizationId,
      authorizationRevision: lease.revision,
      accountId: saved.rows[0].accountId,
      tokenId: saved.rows[0].tokenId,
    });
    if (
      !credential.token ||
      saved.rows[0].ciphertext.includes(credential.token)
    )
      throw new Error("disposable_gitlab_setup_credential_invalid");
    await qualifyInstalledGitLabPublication({
      projectId,
      botUserId: saved.rows[0].accountId,
      botToken: credential.token,
      oauthToken: lease.accessToken,
      assertCurrent: input.assertCurrent,
    });
    await input.assertCurrent();
  } finally {
    await prisma.$disconnect();
    await db.end();
  }
}
