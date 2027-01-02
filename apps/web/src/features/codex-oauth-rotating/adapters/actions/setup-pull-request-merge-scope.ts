import { scmProviderCapability } from "@reviewrouter/shared/scm";
import type { getPrisma } from "../../../../platform/database/prisma";
import {
  classifySetupPullRequestHead,
  preferredSetupBaseBranches,
} from "@reviewrouter/features-workflow-provisioning";
import {
  assertDashboardRepositoryMutationAllowed,
  createGitHubAppInstallationOctokit,
} from "../../../workspace-access/server";
import {
  assertDashboardEntitlement,
  assertRepositoryConfigMutable,
} from "../../../repository/server";
import { inspectSetupPullRequest } from "../../../workflow-provisioning/server";
import { createCodexRotatingWriterSchemaPolicy } from "../server/codex-rotating-writer-schema-policy-env";
import { assertCodexRotatingReviewConfigAllowed } from "../../../provider-setup/server";
import {
  resolveDashboardSetupBaseBranch,
  loadResolvedReviewRuntime,
} from "../server/dashboard-setup-provisioning";
import {
  markRepositoryWorkflowSetupNeedsAttention,
  pullRequestNumberFromUrl,
} from "../server/setup-pull-request-merge-status";

export async function loadConfirmedSetupScope(
  prisma: ReturnType<typeof getPrisma>,
  workspaceId: string,
  repositoryId: string,
) {
  const writerSchemaPolicy = createCodexRotatingWriterSchemaPolicy();
  const repository = await prisma.repositoryConnection.findUnique({
    where: { id: repositoryId },
    select: {
      id: true,
      workspaceId: true,
      installationId: true,
      provider: true,
      githubRepositoryId: true,
      owner: true,
      name: true,
      fullName: true,
      visibility: true,
      defaultBranch: true,
      selected: true,
      archived: true,
      installation: {
        select: { status: true, githubInstallationId: true },
      },
      provisioning: {
        where: {
          workspaceId,
        },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        take: 1,
        select: {
          attemptId: true,
          revision: true,
          branch: true,
          workflowPath: true,
          actionVersion: true,
          pullRequestUrl: true,
          pullRequestHeadSha: true,
        },
      },
    },
  });
  if (!repository || repository.workspaceId !== workspaceId) {
    throw new Error("repository_not_found");
  }
  if (
    !scmProviderCapability(repository.provider, "workflowProvisioning") ||
    !repository.githubRepositoryId ||
    !repository.installation ||
    !repository.installationId
  ) {
    throw new Error("repository_not_found");
  }
  const githubRepository = {
    ...repository,
    githubRepositoryId: repository.githubRepositoryId,
    installationId: repository.installationId,
    installation: repository.installation,
  };
  assertRepositoryConfigMutable(githubRepository);

  const actor = await assertDashboardRepositoryMutationAllowed(
    workspaceId,
    githubRepository,
  );
  await assertDashboardEntitlement({
    prisma,
    workspaceId,
    actor: actor.actor,
    feature: "workflow_provisioning",
  });

  const octokit = await createGitHubAppInstallationOctokit(
    githubRepository.installation.githubInstallationId.toString(),
  );
  const setupProvisioning = repository.provisioning[0] ?? null;
  const pullRequestNumber = pullRequestNumberFromUrl(
    setupProvisioning?.pullRequestUrl ?? "",
  );
  const setupPullRequestInspection = pullRequestNumber
    ? await inspectSetupPullRequest(
        {
          owner: repository.owner,
          name: repository.name,
          pullRequestNumber,
          setupBranch: setupProvisioning?.branch ?? null,
          allowedBaseBranches: preferredSetupBaseBranches(
            repository.defaultBranch,
          ),
        },
        octokit,
      )
    : null;
  const setupPullRequestStatus = setupPullRequestInspection?.status ?? null;
  // Missing/changed PR heads are not authorization; independent installed
  // workflow verification and the attempt CAS remain mandatory.
  const { historicalMergedSetupPullRequest, setupPullRequestMerged } =
    classifySetupPullRequestHead({
      persistedHeadSha: setupProvisioning?.pullRequestHeadSha,
      inspection: setupPullRequestInspection,
    });
  const setupBaseBranch = historicalMergedSetupPullRequest
    ? repository.defaultBranch
    : (setupPullRequestInspection?.baseBranch ??
      (await resolveDashboardSetupBaseBranch({
        octokit,
        owner: repository.owner,
        name: repository.name,
        defaultBranch: repository.defaultBranch,
      })));
  if (
    setupPullRequestStatus === "wrong_base_branch" &&
    !historicalMergedSetupPullRequest
  ) {
    await markRepositoryWorkflowSetupNeedsAttention({
      prisma,
      repositoryId,
      workspaceId,
      installationId: repository.installationId,
      expectedAttempt: setupProvisioning!,
      setupBranch: setupProvisioning?.branch ?? null,
      pullRequestNumber,
      reason: "setup_pr_wrong_base_branch",
    });
    throw new Error("setup_pr_wrong_base_branch");
  }
  const hostedBinding = await prisma.hostedCodexRepositoryBinding.findFirst({
    where: {
      repositoryConnectionId: repositoryId,
      workspaceId,
      status: { in: ["pending_activation", "active"] },
      tombstonedAt: null,
      repository: {
        workspaceId,
        installationId: repository.installationId,
        provider: "github",
        selected: true,
        archived: false,
        installation: { status: "active" },
      },
    },
    select: { id: true, status: true, revision: true, stateVersion: true },
  });
  const resolvedRuntime = await loadResolvedReviewRuntime({
    prisma,
    workspaceId,
    repositoryId,
  });
  assertCodexRotatingReviewConfigAllowed({
    config: resolvedRuntime.config,
    repository: githubRepository,
  });
  return {
    prisma,
    workspaceId,
    repositoryId,
    writerSchemaPolicy,
    repository: githubRepository,
    githubRepository,
    actor,
    octokit,
    setupProvisioning,
    pullRequestNumber,
    setupPullRequestInspection,
    setupPullRequestStatus,
    historicalMergedSetupPullRequest,
    setupPullRequestMerged,
    setupBaseBranch,
    hostedBinding,
    resolvedRuntime,
  };
}

export type ConfirmedSetupScope = Awaited<
  ReturnType<typeof loadConfirmedSetupScope>
>;
