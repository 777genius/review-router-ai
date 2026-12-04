"use server";

import {
  PrismaCurrentWorkflowSetupQuery,
  PrismaWorkflowProvisioningStatusAuthority,
  createInstalledGatewayReviewConfirmation,
  supportsInstalledGatewayReviewConfirmation,
} from "@reviewrouter/features-workflow-provisioning/composition";
import { recordAuditEvent } from "@reviewrouter/features-audit-log";
import { PrismaAuditLogRepository } from "@reviewrouter/features-audit-log/composition";
import {
  type ReviewRouterWorkflowStyle,
  assertCurrentWorkflowSetup,
  verifiedWorkflowRequirement,
} from "@reviewrouter/features-workflow-provisioning";
import {
  assertDashboardRepositoryMutationAllowed,
  dashboardMutationAccessAuditMetadata,
} from "../../../workspace-access/server";
import { assertDashboardEntitlement } from "../../../repository/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { resolveWorkflowPublicApiUrl } from "../../../workflow-provisioning/server";
import { activateConfirmedCodexNamespaceAfterWorkflowMerge } from "../server/codex-rotating-workflow-activation";
import { activateConfirmedHostedPoolBindingAfterWorkflowMerge } from "../../../hosted-account-pool/server";
import { readFormString } from "../../../dashboard-mutations/public";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/public";
import { createPrismaHostedPoolDashboardMutationPort } from "../../../hosted-account-pool/server";
import { provisionGatewayReviewV2Repository } from "../../../account-gateway/server";
import { loadConfirmedSetupScope } from "./setup-pull-request-merge-scope";
import { verifyInstalledSetupWorkflow } from "./setup-pull-request-merge-verification";

export async function confirmSetupPullRequestMergedClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await confirmSetupPullRequestMergedMutation(formData);

  return { params };
}

async function confirmSetupPullRequestMergedMutation(
  formData: FormData,
): Promise<Record<string, string>> {
  const prisma = getPrisma();
  const repositoryId = readFormString(formData, "repositoryId");
  const workspaceId = readFormString(formData, "workspaceId");
  let params: Record<string, string>;
  let gatewayReviewV2Audit: {
    readonly actor: string;
    readonly repository: string;
    readonly status: string;
    readonly issue?: string;
  } | null = null;

  try {
    const scope = await loadConfirmedSetupScope(
      prisma,
      workspaceId,
      repositoryId,
    );
    const {
      writerSchemaPolicy,
      repository,
      githubRepository,
      actor,
      setupProvisioning,
      pullRequestNumber,
      setupPullRequestInspection,
      historicalMergedSetupPullRequest,
      setupPullRequestMerged,
      setupBaseBranch,
      hostedBinding,
      resolvedRuntime,
    } = scope;
    const verification = await verifyInstalledSetupWorkflow(scope);
    const {
      accountGateway,
      openRouterDirect,
      providerApiAuthMode,
      claudeSubscriptionActionRef,
      managedReview,
      gatewayActionRef,
      workflowOctokit,
      codexWorkflow,
      assertCurrentGatewaySource,
      currentGatewaySourceCommitSha,
      hostedWorkflowRequired,
      codexRotatingProviderInstanceId,
    } = verification;
    let verifiedWorkflowArtifact = verification.verifiedWorkflowArtifact;
    const currentSetupQuery = new PrismaCurrentWorkflowSetupQuery(prisma);
    const assertCurrentSetup = async (artifact: {
      readonly workflowPath: string;
      readonly workflowStyle: ReviewRouterWorkflowStyle;
      readonly actionVersion: string;
    }) => {
      await assertCurrentWorkflowSetup(
        {
          scope: {
            repositoryId,
            workspaceId,
            installationId: repository.installationId,
          },
          expectedBaseBranch: setupBaseBranch,
          expectedAttempt: setupProvisioning,
          historicalMergedSetupPullRequest,
          verifiedArtifact: artifact,
        },
        { query: currentSetupQuery },
      );
    };

    const assertCurrentBinding = async () => {
      if (!hostedBinding) return;
      const currentBinding =
        await prisma.hostedCodexRepositoryBinding.findFirst({
          where: {
            id: hostedBinding.id,
            repositoryConnectionId: repositoryId,
            workspaceId,
            status: hostedBinding.status,
            revision: hostedBinding.revision,
            stateVersion: hostedBinding.stateVersion,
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
          select: { id: true },
        });
      if (!currentBinding)
        throw new Error("hosted_pool_binding_activation_conflict");
    };
    if (hostedWorkflowRequired) {
      const activation =
        await activateConfirmedHostedPoolBindingAfterWorkflowMerge({
          prisma,
          octokit: workflowOctokit,
          workspaceId,
          repositoryId,
          githubRepositoryId: githubRepository.githubRepositoryId.toString(),
          owner: repository.owner,
          name: repository.name,
          defaultBranch: repository.defaultBranch,
          installationId: repository.installationId,
          expectedBinding: hostedBinding!,
          expectedRepositoryFullName: repository.fullName,
          expectedApiUrl: resolveWorkflowPublicApiUrl(),
          now: new Date(),
          beforeActivation: async (artifact) => {
            await assertCurrentSetup(artifact);
            await assertCurrentBinding();
          },
        });
      if (activation.status === "not_configured")
        throw new Error("hosted_pool_binding_activation_conflict");
      verifiedWorkflowArtifact = activation;
    } else if (!managedReview) {
      await assertCurrentSetup(verifiedWorkflowArtifact);
      await assertCurrentBinding();
      const activation =
        await activateConfirmedCodexNamespaceAfterWorkflowMerge({
          prisma,
          octokit: workflowOctokit,
          workspaceId,
          repositoryId,
          githubRepositoryId: githubRepository.githubRepositoryId.toString(),
          owner: repository.owner,
          name: repository.name,
          defaultBranch: repository.defaultBranch,
          expectedRepositoryFullName: repository.fullName,
          expectedApiUrl: resolveWorkflowPublicApiUrl(),
          writerSchemaPolicy,
        });
      // not_configured is an absence result, never evidence of a rotating install.
      if (
        codexRotatingProviderInstanceId &&
        (activation.status === "not_configured" ||
          activation.workflowSourceCommitSha !== codexWorkflow?.commitSha)
      )
        throw new Error("workflow_provisioning_match_not_found");
      await assertCurrentSetup(verifiedWorkflowArtifact);
      if (hostedBinding?.status === "active") {
        await assertCurrentBinding();

        await createPrismaHostedPoolDashboardMutationPort({
          prisma,
          env: process.env,
        }).setRepositorySource({
          workspaceId,
          repositoryId,
          source: "repository_secret",
          expectedVersion: Number(hostedBinding.revision),
          requestedAt: new Date(),
        });
      }
    }

    if (managedReview) {
      await assertCurrentSetup(verifiedWorkflowArtifact);
      await assertCurrentBinding();
      await assertCurrentGatewaySource!();
      // The same installed-only production service backs owner/operator repair.
      // Existing PR merges, hosted migrations and secret-bearing transports keep
      // their specialized path below; no setup PR is created by confirmation.
      if (
        accountGateway &&
        !hostedBinding &&
        (!setupProvisioning || setupProvisioning.pullRequestUrl === null) &&
        supportsInstalledGatewayReviewConfirmation(resolvedRuntime.config)
      ) {
        const confirmed = await createInstalledGatewayReviewConfirmation({
          prisma,
          env: process.env,
          assertAuthorized: async () => {
            const currentActor = await assertDashboardRepositoryMutationAllowed(
              workspaceId,
              githubRepository,
            );
            if (currentActor.actor !== actor.actor)
              throw new Error("gateway_review_actor_changed");
            await assertDashboardEntitlement({
              prisma,
              workspaceId,
              actor: currentActor.actor,
              feature: "workflow_provisioning",
            });
          },
        }).confirm({ workspaceId, repositoryId, actor: actor.actor });
        if (confirmed.status !== "ready") throw new Error(confirmed.issue);
        await recordAuditEvent(
          {
            workspaceId,
            actor: actor.actor,
            action: "workflow.setup_pr_merged_confirmed",
            targetType: "repository",
            targetId: repositoryId,
            metadata: {
              repository: repository.fullName,
              source: "workflow",
              pullRequestNumber,
              gatewayReviewV2Provisioning: "ready",
              ...dashboardMutationAccessAuditMetadata(actor),
            },
          },
          { auditLog: new PrismaAuditLogRepository(prisma) },
        );
        return {
          notice: "setup_pr_merged",
          repository: repository.fullName,
          workspace: workspaceId,
          section: "repositories",
        };
      }
      const actionCommitSha =
        verifiedWorkflowArtifact.actionVersion.match(
          /@([a-f0-9]{40})$/iu,
        )?.[1] ?? gatewayActionRef?.match(/@([a-f0-9]{40})$/iu)?.[1];
      if (!actionCommitSha || !currentGatewaySourceCommitSha)
        throw new Error("workflow_provisioning_match_not_found");
      const gatewayProvisioning = await provisionGatewayReviewV2Repository({
        prisma,
        env: process.env,
        ...(claudeSubscriptionActionRef
          ? { subscriptionAuthMode: "claude-oauth" as const }
          : {}),
        command: {
          workspaceId,
          repositoryId,
          installationId: repository.installationId,
          actor: actor.actor,
          expectedAttempt: setupProvisioning
            ? {
                attemptId: setupProvisioning.attemptId,
                revision: setupProvisioning.revision,
              }
            : null,
          repository: {
            githubRepositoryId: githubRepository.githubRepositoryId.toString(),
            githubInstallationId:
              repository.installation.githubInstallationId.toString(),
            fullName: repository.fullName,
            owner: repository.owner,
          },
          expectedGatewaySource: {
            actionRef: gatewayActionRef!,
            actionCommitSha: actionCommitSha.toLowerCase(),
            apiUrl: resolveWorkflowPublicApiUrl(),
            sourceRevision: currentGatewaySourceCommitSha,
          },
        },
        assertCurrentSetupAndSource: async () => {
          await assertCurrentSetup(verifiedWorkflowArtifact);
          await assertCurrentBinding();
          await assertCurrentGatewaySource!();
        },
      });
      const gatewayIssue =
        "issue" in gatewayProvisioning
          ? gatewayProvisioning.issue
          : `gateway_review_v2_${gatewayProvisioning.status}`;
      gatewayReviewV2Audit = {
        actor: actor.actor,
        repository: repository.fullName,
        status: gatewayProvisioning.status,
        ...(gatewayProvisioning.status === "ready"
          ? {}
          : { issue: gatewayIssue }),
      };
      if (gatewayProvisioning.status !== "ready") throw new Error(gatewayIssue);
      await assertCurrentSetup(verifiedWorkflowArtifact);
      await assertCurrentBinding();
      await assertCurrentGatewaySource!();
    }
    await assertCurrentSetup(verifiedWorkflowArtifact);

    const setupAuthority = new PrismaWorkflowProvisioningStatusAuthority(
      prisma,
    );
    const setupScope = {
      repositoryId,
      workspaceId,
      installationId: repository.installationId,
    };
    if (setupPullRequestMerged) {
      await setupAuthority.assertConfigured({
        headSha: setupPullRequestInspection?.headSha ?? null,
        ...setupScope,
        expectedAttempt: setupProvisioning!,
        setupBranch: setupProvisioning?.branch ?? null,
        pullRequestNumber,
        baseBranch: setupBaseBranch,
      });
    } else {
      await setupAuthority.confirmInstalledWorkflow({
        ...setupScope,
        expectedAttempt: setupProvisioning,
        baseBranch: setupBaseBranch,
        branch: setupProvisioning?.branch ?? "reviewrouter/setup",
        status: "configured",
        workflowPath: verifiedWorkflowArtifact.workflowPath,
        workflowStyle: verifiedWorkflowArtifact.workflowStyle,
        actionVersion: verifiedWorkflowArtifact.actionVersion,
        // The artifact verified above, not the policy read before a hosted
        // pool activation or switch changed it.
        workflowRequirement: verifiedWorkflowRequirement({
          managedTransport: accountGateway
            ? "gateway"
            : openRouterDirect
              ? "provider_api"
              : null,
          ...(providerApiAuthMode ? { providerApiAuthMode } : {}),
          codexWorkflow,
          config: resolvedRuntime.config,
        }),
      });
    }
    await recordAuditEvent(
      {
        workspaceId,
        actor: actor.actor,
        action: "workflow.setup_pr_merged_confirmed",
        targetType: "repository",
        targetId: repositoryId,
        metadata: {
          repository: repository.fullName,
          source: setupPullRequestMerged ? "github_pull_request" : "workflow",
          pullRequestNumber,
          gatewayReviewV2Provisioning: gatewayReviewV2Audit?.status ?? null,
          ...dashboardMutationAccessAuditMetadata(actor),
        },
      },
      { auditLog: new PrismaAuditLogRepository(prisma) },
    );

    params = {
      notice: "setup_pr_merged",
      repository: repository.fullName,
      workspace: workspaceId,
      section: "repositories",
    };
  } catch (error) {
    if (gatewayReviewV2Audit && gatewayReviewV2Audit.status !== "ready") {
      await recordAuditEvent(
        {
          workspaceId,
          actor: gatewayReviewV2Audit.actor,
          action: "workflow.gateway_review_v2_blocked",
          targetType: "repository",
          targetId: repositoryId,
          metadata: {
            repository: gatewayReviewV2Audit.repository,
            state: gatewayReviewV2Audit.status,
            issue: gatewayReviewV2Audit.issue ?? null,
          },
        },
        { auditLog: new PrismaAuditLogRepository(prisma) },
      );
    }
    params = {
      error: gatewayReviewV2Audit?.issue ?? safeDashboardErrorCode(error),
      workspace: workspaceId,
      section: "repositories",
    };
  }

  return params;
}
