"use server";

import {
  readGitHubWorkflowCommitSha,
  PrismaCurrentWorkflowSetupQuery,
  PrismaWorkflowProvisioningStatusAuthority,
  createInstalledGatewayReviewConfirmation,
  supportsInstalledGatewayReviewConfirmation,
} from "@reviewrouter/features-workflow-provisioning/composition";
import { providerApiConfigurationMode } from "@reviewrouter/features-review-config";
import { contextToolsWorkflowSecrets } from "../../../context-tools/adapters/server/context-tools";
import { recordAuditEvent } from "@reviewrouter/features-audit-log";
import { PrismaAuditLogRepository } from "@reviewrouter/features-audit-log/composition";
import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  isConflictReviewFallbackAllowedForRepository,
  resolveReviewRouterActionRef,
  resolveReviewRouterCodexRotatingActionRef,
  resolveReviewRouterCodexRotatingTrustedActionRefs,
} from "@reviewrouter/platform-config";
import { OctokitRepositoryWorkflowProbe } from "@reviewrouter/features-repo-health";
import {
  CodexRotatingReviewActionV2Mode,
  codexWorkflowPathForRepository,
  defaultCodexRotatingWorkflowPath,
  defaultInteractionWorkflowPath,
  defaultWorkflowPath,
  isolatedQualityWorkflowPath,
  preferredSetupBaseBranches,
  readCanonicalCodexRotatingT0WorkflowSourceMetadata,
  readCanonicalIsolatedQualityWorkflowSourceMetadata,
  readCanonicalHostedPoolWorkflowMetadata,
  workflowChecksOutReviewRouterRuntime,
  type ReviewRouterWorkflowStyle,
  ciSecretsWorkflowProviderKind,
  classifySetupPullRequestHead,
  assertCurrentWorkflowSetup,
  isClaudeSubscriptionConfiguration,
  readManagedReviewRouterCallerSource,
  requiredWorkflowTransport,
  verifiedWorkflowRequirement,
  validateAccountGatewayActionRef,
  reviewRouterWorkflowContract,
} from "@reviewrouter/features-workflow-provisioning";
import {
  assertDashboardRepositoryMutationAllowed,
  createGitHubAppInstallationOctokit,
  dashboardMutationAccessAuditMetadata,
} from "../../../workspace-access/adapters/server/dashboard-mutations";
import {
  assertDashboardEntitlement,
  assertRepositoryConfigMutable,
} from "../../../repository/adapters/server/dashboard-repository-guards";
import { getPrisma } from "../../../../platform/database/prisma";
import { inspectSetupPullRequest } from "../../../workflow-provisioning/adapters/server/setup-pull-request-status";
import { resolveWorkflowPublicApiUrl } from "../../../workflow-provisioning/adapters/server/workflow-public-api-url";
import { isWorkflowSetupAlreadyCurrent } from "../../../workflow-provisioning/adapters/server/workflow-setup-readiness";
import { activateConfirmedCodexNamespaceAfterWorkflowMerge } from "../server/codex-rotating-workflow-activation";
import { activateConfirmedHostedPoolBindingAfterWorkflowMerge } from "../../../hosted-account-pool/adapters/server/hosted-pool-workflow-activation";
import { createCodexRotatingWriterSchemaPolicy } from "../server/codex-rotating-writer-schema-policy-env";
import { readFormString } from "../../../dashboard-mutations/application/dashboard-action-form-readers";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/application/dashboard-error-codes";
import { createPrismaHostedPoolDashboardMutationPort } from "../../../hosted-account-pool/adapters/server/prisma-hosted-pool-mutations";
import { assertCodexRotatingReviewConfigAllowed } from "../../../provider-setup/adapters/server/dashboard-review-configuration-validation";
import { provisionGatewayReviewV2Repository } from "../../../account-gateway/adapters/server/prisma-gateway-review-v2-provisioning";
import {
  resolveDashboardSetupBaseBranch,
  loadResolvedReviewRuntime,
  resolveCodexWorkflowSecretNamespace,
  selectCodexRotatingWriterSchemaVersion,
  readGitHubRepositoryIdentity,
  readGitHubWorkflowBlob,
  codexRotatingWorkflowSecretInputs,
  resolveCodexRotatingProviderInstanceId,
} from "../server/dashboard-setup-provisioning";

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
      repository.provider !== "github" ||
      !repository.githubRepositoryId ||
      !repository.installation ||
      !repository.installationId
    ) {
      throw new Error("repository_not_found");
    }
    const githubRepository = {
      ...repository,
      githubRepositoryId: repository.githubRepositoryId,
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
    // A stored PR head binds the attempt, not the installed runtime. Both hosted
    // reconfirmation and an intentional rotating switch can start with the same
    // active binding and hosted configuration. Inspect the current artifact.
    const transport = requiredWorkflowTransport(resolvedRuntime.config);
    const accountGateway = transport === "gateway";
    const mcpSecrets = accountGateway
      ? await contextToolsWorkflowSecrets(
          workspaceId,
          resolvedRuntime.config.contextTools,
        )
      : undefined;
    const openRouterDirect = transport === "provider_api";
    const providerApiAuthMode = openRouterDirect
      ? providerApiConfigurationMode(resolvedRuntime.config)
      : undefined;
    let claudeSubscriptionActionRef: string | undefined;
    if (
      isClaudeSubscriptionConfiguration(resolvedRuntime.config) &&
      (!setupProvisioning ||
        setupProvisioning.workflowPath ===
          reviewRouterWorkflowContract.callerPath)
    ) {
      const unboundProvisioningMarker =
        setupProvisioning?.pullRequestHeadSha === null &&
        setupProvisioning.pullRequestUrl === null &&
        setupProvisioning.actionVersion === "";
      if (setupProvisioning && !unboundProvisioningMarker) {
        if (
          !/^777genius\/review-router@[a-f0-9]{40}$/.test(
            setupProvisioning.actionVersion,
          )
        )
          throw new Error("workflow_provisioning_match_not_found");
        claudeSubscriptionActionRef = setupProvisioning.actionVersion;
      } else {
        // Candidate recognition only. The source is pinned and independently
        // verified below before granting execution or publication authority.
        const installed = await octokit
          .request("GET /repos/{owner}/{repo}/contents/{path}", {
            owner: repository.owner,
            repo: repository.name,
            path: reviewRouterWorkflowContract.callerPath,
            ref: setupBaseBranch,
          })
          .catch((error: unknown) => {
            if (
              typeof error === "object" &&
              error !== null &&
              "status" in error &&
              error.status === 404
            )
              return null;
            throw error;
          });
        if (installed) {
          const caller = readManagedReviewRouterCallerSource(
            readGitHubWorkflowBlob(installed.data).source,
          );
          if (caller.subscriptionAuthMode !== "claude-oauth")
            throw new Error("workflow_provisioning_match_not_found");
          claudeSubscriptionActionRef = `777genius/review-router@${caller.runtimeRef}`;
        }
      }
    }
    // Confirmation/repair must not re-authorize a legacy prepared Messages
    // caller that executes a Claude subscription token outside the official
    // customer-owned CLI. It may remain readable as historical evidence, but
    // a new setup PR must use the GitHub Secrets CLI route.
    if (claudeSubscriptionActionRef)
      throw new Error("workflow_provisioning_match_not_found");
    const managedReview =
      accountGateway || openRouterDirect || !!claudeSubscriptionActionRef;
    const gatewayActionRef = accountGateway
      ? validateAccountGatewayActionRef(
          process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_ACTION_REF,
        )
      : openRouterDirect
        ? resolveReviewRouterCodexRotatingActionRef()
        : claudeSubscriptionActionRef;
    const codexTransport =
      transport === "rotating" || transport === "hosted_pool";
    const codexWorkflowExpected =
      !managedReview && (hostedBinding !== null || codexTransport);
    const selectedCodexWorkflowPath = managedReview
      ? reviewRouterWorkflowContract.callerPath
      : setupProvisioning?.workflowPath === isolatedQualityWorkflowPath ||
          (!setupProvisioning?.workflowPath && transport === "rotating")
        ? codexWorkflowPathForRepository({
            repositoryId: githubRepository.githubRepositoryId.toString(),
            repositoryFullName: repository.fullName,
          })
        : defaultCodexRotatingWorkflowPath;
    let workflowOctokit: {
      request(
        route: string,
        parameters?: Record<string, unknown>,
      ): Promise<{ data: unknown }>;
    } = octokit;
    let codexWorkflow: {
      readonly hosted: boolean;
      readonly actionRef: string;
      readonly commitSha: string;
    } | null = null;
    let assertCurrentGatewaySource: (() => Promise<void>) | undefined;
    let currentGatewaySourceCommitSha: string | null = null;
    if (managedReview || codexWorkflowExpected) {
      const repositoryRoute = "GET /repos/{owner}/{repo}";
      const refRoute = "GET /repos/{owner}/{repo}/git/ref/{ref}";
      const contentRoute = "GET /repos/{owner}/{repo}/contents/{path}";
      const location = { owner: repository.owner, repo: repository.name };
      const assertRepositoryIdentity = (data: unknown) => {
        const current = readGitHubRepositoryIdentity(data);
        if (
          current.id !== githubRepository.githubRepositoryId.toString() ||
          current.fullName.toLowerCase() !==
            repository.fullName.toLowerCase() ||
          current.defaultBranch !== repository.defaultBranch
        )
          throw new Error("workflow_provisioning_match_not_found");
      };
      const readCommit = (data: unknown) => {
        try {
          return readGitHubWorkflowCommitSha(data, "codex_rotating_workflow");
        } catch {
          throw new Error("workflow_provisioning_match_not_found");
        }
      };
      assertRepositoryIdentity(
        (await octokit.request(repositoryRoute, location)).data,
      );
      const refParameters = {
        ...location,
        ref: `heads/${repository.defaultBranch}`,
      };
      const commitSha = readCommit(
        (await octokit.request(refRoute, refParameters)).data,
      );
      if (managedReview) currentGatewaySourceCommitSha = commitSha;
      const content = await octokit
        .request(contentRoute, {
          ...location,
          path: selectedCodexWorkflowPath,
          ref: commitSha,
        })
        .catch((error: unknown) => {
          if (
            managedReview &&
            setupPullRequestStatus === "open" &&
            setupPullRequestInspection?.merged === false &&
            typeof error === "object" &&
            error !== null &&
            "status" in error &&
            error.status === 404
          )
            throw new Error("setup_pr_not_merged");
          throw error;
        });
      if (
        (content.data as { path?: unknown } | null)?.path !==
        selectedCodexWorkflowPath
      )
        throw new Error("workflow_provisioning_match_not_found");
      const blob = readGitHubWorkflowBlob(content.data);
      // Parsing selects a candidate only. The selected adapter must still verify
      // canonical content, trust, namespace/binding and immutable source identity.
      if (!managedReview) {
        try {
          const metadata = readCanonicalHostedPoolWorkflowMetadata(blob.source);
          codexWorkflow = {
            hosted: true,
            actionRef: metadata.actionRef,
            commitSha,
          };
        } catch {
          const metadata =
            selectedCodexWorkflowPath === defaultCodexRotatingWorkflowPath
              ? readCanonicalCodexRotatingT0WorkflowSourceMetadata(blob.source)
              : readCanonicalIsolatedQualityWorkflowSourceMetadata(blob.source);
          codexWorkflow = {
            hosted: false,
            actionRef: metadata.actionRef,
            commitSha,
          };
        }
        if (
          !resolveReviewRouterCodexRotatingTrustedActionRefs().includes(
            codexWorkflow.actionRef,
          )
        )
          throw new Error("workflow_provisioning_match_not_found");
      }
      // Keep readiness and activation on the artifact that selected the route.
      // Repeated reads still reach GitHub; changed heads, identities or blobs fail.
      workflowOctokit = {
        request: async (route, parameters) => {
          const pinned =
            route === contentRoute && parameters?.ref === setupBaseBranch
              ? { ...parameters, ref: commitSha }
              : parameters;
          const response = await octokit.request(route, pinned);
          if (route === repositoryRoute)
            assertRepositoryIdentity(response.data);
          if (route === refRoute && readCommit(response.data) !== commitSha)
            throw new Error("workflow_provisioning_match_not_found");
          if (route === contentRoute) {
            if (
              typeof pinned?.ref !== "string" ||
              !/^[a-f0-9]{40}$/iu.test(pinned.ref) ||
              (response.data as { path?: unknown } | null)?.path !==
                pinned?.path
            )
              throw new Error("workflow_provisioning_match_not_found");
            const observed = readGitHubWorkflowBlob(response.data);
            if (
              pinned.ref === commitSha &&
              pinned.path === selectedCodexWorkflowPath &&
              observed.blobSha !== blob.blobSha
            )
              throw new Error("workflow_provisioning_match_not_found");
          }
          return response;
        },
      };
      await Promise.all([
        workflowOctokit.request(repositoryRoute, location),
        workflowOctokit.request(refRoute, refParameters),
      ]);
      if (managedReview) {
        assertCurrentGatewaySource = async () => {
          // Independent reads of the same pinned source: verify concurrently so
          // repeated re-checks cost one round trip instead of three.
          await Promise.all([
            workflowOctokit.request(repositoryRoute, location),
            workflowOctokit.request(refRoute, refParameters),
            workflowOctokit.request(contentRoute, {
              ...location,
              path: selectedCodexWorkflowPath,
              ref: commitSha,
            }),
          ]);
        };
      }
    }
    const hostedWorkflowRequired = codexWorkflow?.hosted === true;
    if (
      (hostedWorkflowRequired && !hostedBinding) ||
      (hostedBinding?.status === "pending_activation" &&
        !hostedWorkflowRequired)
    )
      throw new Error("hosted_pool_binding_activation_conflict");
    const workflowProviderKind = managedReview
      ? undefined
      : ciSecretsWorkflowProviderKind(resolvedRuntime.config);
    const codexRotatingProviderInstanceId =
      codexWorkflow && !hostedWorkflowRequired && codexTransport
        ? resolveCodexRotatingProviderInstanceId({
            config: {
              ...resolvedRuntime.config,
              providers: resolvedRuntime.config.providers.map((provider) =>
                provider.authMode === "codex_subscription_oauth_hosted_pool"
                  ? {
                      ...provider,
                      authMode: "codex_subscription_oauth_rotating" as const,
                    }
                  : provider,
              ),
            },
            githubRepositoryId: githubRepository.githubRepositoryId.toString(),
            repositoryFullName: repository.fullName,
            repositoryVisibility: repository.visibility,
          })
        : undefined;
    if (
      codexWorkflow &&
      !hostedWorkflowRequired &&
      !codexRotatingProviderInstanceId
    )
      throw new Error("workflow_provisioning_match_not_found");
    const codexRotatingSecretInputs = codexRotatingProviderInstanceId
      ? codexRotatingWorkflowSecretInputs(resolvedRuntime.config)
      : null;
    const codexRotatingWorkflowNamespaceInspection =
      codexRotatingProviderInstanceId
        ? await resolveCodexWorkflowSecretNamespace({
            prisma,
            workspaceId,
            repositoryId,
            githubRepositoryId: githubRepository.githubRepositoryId.toString(),
            providerInstanceId: codexRotatingProviderInstanceId,
          })
        : undefined;
    const codexRotatingWorkflowSecretNamespace =
      codexRotatingWorkflowNamespaceInspection?.namespace;
    const codexRotatingV2Provisioning = codexRotatingProviderInstanceId
      ? {
          codexRotatingReviewActionV2Mode: CodexRotatingReviewActionV2Mode.T0,
          codexRotatingWorkflowSchemaVersion:
            await selectCodexRotatingWriterSchemaVersion({
              prisma,
              inspection: codexRotatingWorkflowNamespaceInspection!,
              policy: writerSchemaPolicy,
            }),
        }
      : null;
    const forkAgenticSandboxEnabled = false;
    const conflictReviewFallbackAllowed =
      managedReview || codexRotatingProviderInstanceId
        ? false
        : isConflictReviewFallbackAllowedForRepository(repository.fullName);
    const verifiedWorkflowActionRef =
      gatewayActionRef ??
      codexWorkflow?.actionRef ??
      resolveReviewRouterActionRef();
    let genericWorkflowStyle: ReviewRouterWorkflowStyle | undefined;
    const workflowProbe = new OctokitRepositoryWorkflowProbe({
      createRequester: async () => workflowOctokit,
    });
    // Hosted readiness uses the canonical, commit-pinned verifier in the hosted
    // activation adapter, with the attempt fence below before its first write.
    const workflowReady = hostedWorkflowRequired
      ? true
      : await isWorkflowSetupAlreadyCurrent(
          {
            githubInstallationId:
              githubRepository.installation.githubInstallationId.toString(),
            githubRepositoryId: githubRepository.githubRepositoryId.toString(),
            repositoryFullName: repository.fullName,
            owner: repository.owner,
            name: repository.name,
            defaultBranch: setupBaseBranch,
            actionRef: verifiedWorkflowActionRef,
            ...(accountGateway
              ? {
                  codexSessionMode: "account-gateway" as const,
                  ...(mcpSecrets ? { mcpSecrets } : {}),
                }
              : openRouterDirect
                ? { providerApiAuthMode: providerApiAuthMode! }
                : claudeSubscriptionActionRef
                  ? { subscriptionAuthMode: "claude-oauth" as const }
                  : {}),
            conflictReviewFallbackEnabled: conflictReviewFallbackAllowed,
            ...(codexRotatingProviderInstanceId
              ? {
                  codexRotatingProviderInstanceId,
                  codexRotatingWorkflowSecretNamespace:
                    codexRotatingWorkflowSecretNamespace!,
                  forkAgenticSandboxEnabled,
                  ...(codexRotatingSecretInputs ?? {}),
                  ...(codexRotatingV2Provisioning ?? {}),
                }
              : {}),
            ...(workflowProviderKind
              ? { providerKind: workflowProviderKind }
              : {}),
          },
          {
            workflowProbe: {
              probeWorkflow: (input) =>
                workflowProbe.probeWorkflow(
                  codexWorkflow
                    ? input
                    : {
                        ...input,
                        expectedContentValidator: (workflow) => {
                          if (
                            input.expectedContentValidator &&
                            !input.expectedContentValidator(workflow)
                          )
                            return false;
                          if (managedReview) {
                            genericWorkflowStyle = "reusable";
                            return true;
                          }
                          // Classify the same bytes the probe checks for action
                          // and provider markers, never the stored setup style.
                          const refs = workflow
                            .split(/\r?\n/)
                            .map(
                              (line) =>
                                line
                                  .trim()
                                  .match(
                                    /^-?\s*uses:\s*["']?([^"'\s#]+)["']?/,
                                  )?.[1],
                            );
                          const explicit =
                            refs.includes(input.expectedActionRef) ||
                            workflowChecksOutReviewRouterRuntime(
                              workflow,
                              input.expectedActionRef,
                            );
                          const reusable = refs.includes(
                            input.expectedActionRef.replace(
                              "@",
                              "/.github/workflows/reviewrouter-reusable.yml@",
                            ),
                          );
                          if (explicit === reusable) return false;
                          genericWorkflowStyle = explicit
                            ? "explicit"
                            : "reusable";
                          return true;
                        },
                      },
                ),
            },
          },
        );

    if (!workflowReady) {
      if (
        setupPullRequestStatus === "closed" ||
        setupPullRequestStatus === "branch_deleted" ||
        // A merged PR whose head differs from the recorded artifact merged
        // bytes the setup never generated. Waiting cannot make it verify, so
        // route straight to recovery instead of an endless not-merged retry.
        (setupPullRequestStatus === "merged" &&
          setupProvisioning?.pullRequestHeadSha != null &&
          setupProvisioning.pullRequestHeadSha !==
            setupPullRequestInspection?.headSha)
      ) {
        const reason =
          setupPullRequestStatus === "closed"
            ? "setup_pr_closed"
            : setupPullRequestStatus === "branch_deleted"
              ? "setup_pr_branch_deleted"
              : "setup_pr_workflow_mismatch";
        await markRepositoryWorkflowSetupNeedsAttention({
          prisma,
          repositoryId,
          workspaceId,
          installationId: repository.installationId,
          expectedAttempt: setupProvisioning!,
          setupBranch: setupProvisioning?.branch ?? null,
          pullRequestNumber,
          reason,
        });
        throw new Error(reason);
      }

      // Gateway setup is confirmed only when no older ReviewRouter workflow is
      // left next to it. Naming that cause beats telling the user to wait for a
      // PR that was merged long ago.
      if (managedReview && setupPullRequestStatus !== "open") {
        const legacyChecks = await Promise.all(
          [
            defaultWorkflowPath,
            defaultCodexRotatingWorkflowPath,
            defaultInteractionWorkflowPath,
          ].map((workflowPath) =>
            workflowProbe.probeWorkflow({
              githubInstallationId:
                githubRepository.installation.githubInstallationId.toString(),
              owner: repository.owner,
              name: repository.name,
              defaultBranch: setupBaseBranch,
              workflowPath,
              expectedActionRef: verifiedWorkflowActionRef,
            }),
          ),
        );
        if (legacyChecks.some((check) => check.status === "present"))
          throw new Error("setup_legacy_workflows_present");
      }
      throw new Error("setup_pr_not_merged");
    }

    if (!codexWorkflow && !genericWorkflowStyle)
      throw new Error("workflow_provisioning_match_not_found");
    let verifiedWorkflowArtifact = {
      workflowPath: managedReview
        ? reviewRouterWorkflowContract.callerPath
        : codexWorkflow
          ? selectedCodexWorkflowPath
          : defaultWorkflowPath,
      workflowStyle: codexWorkflow
        ? ("reusable" as const)
        : genericWorkflowStyle!,
      actionVersion: accountGateway
        ? reviewRouterWorkflowContract.channel
        : verifiedWorkflowActionRef,
    };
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

async function markRepositoryWorkflowSetupNeedsAttention(input: {
  readonly workspaceId: string;
  readonly installationId: string;
  readonly expectedAttempt: {
    readonly attemptId: string;
    readonly revision: number;
  };
  readonly prisma: PrismaClient;
  readonly repositoryId: string;
  readonly setupBranch: string | null;
  readonly pullRequestNumber: number | null;
  readonly reason:
    | "setup_pr_closed"
    | "setup_pr_branch_deleted"
    | "setup_pr_wrong_base_branch"
    | "setup_pr_workflow_mismatch";
}): Promise<void> {
  await new PrismaWorkflowProvisioningStatusAuthority(
    input.prisma,
  ).assertFailed(input);
}

function pullRequestNumberFromUrl(url: string): number | null {
  const match = /\/pull\/(\d+)(?:$|[?#])/.exec(url);
  if (!match) return null;

  const value = Number(match[1]);
  return Number.isInteger(value) && value > 0 ? value : null;
}
