import { readGitHubWorkflowCommitSha } from "@reviewrouter/features-workflow-provisioning/composition";
import { providerApiConfigurationMode } from "@reviewrouter/features-review-config";
import { contextToolsWorkflowSecrets } from "../../../context-tools/server";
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
  readCanonicalCodexRotatingT0WorkflowSourceMetadata,
  readCanonicalIsolatedQualityWorkflowSourceMetadata,
  readCanonicalHostedPoolWorkflowMetadata,
  workflowChecksOutReviewRouterRuntime,
  type ReviewRouterWorkflowStyle,
  ciSecretsWorkflowProviderKind,
  isClaudeSubscriptionConfiguration,
  readManagedReviewRouterCallerSource,
  requiredWorkflowTransport,
  validateAccountGatewayActionRef,
  reviewRouterWorkflowContract,
} from "@reviewrouter/features-workflow-provisioning";
import { isWorkflowSetupAlreadyCurrent } from "../../../workflow-provisioning/server";
import {
  resolveCodexWorkflowSecretNamespace,
  selectCodexRotatingWriterSchemaVersion,
  readGitHubRepositoryIdentity,
  readGitHubWorkflowBlob,
  codexRotatingWorkflowSecretInputs,
  resolveCodexRotatingProviderInstanceId,
} from "../server/dashboard-setup-provisioning";
import { markRepositoryWorkflowSetupNeedsAttention } from "../server/setup-pull-request-merge-status";
import type { ConfirmedSetupScope } from "./setup-pull-request-merge-scope";

export async function verifyInstalledSetupWorkflow(scope: ConfirmedSetupScope) {
  const {
    prisma,
    workspaceId,
    repositoryId,
    writerSchemaPolicy,
    repository,
    githubRepository,
    octokit,
    setupProvisioning,
    pullRequestNumber,
    setupPullRequestInspection,
    setupPullRequestStatus,
    setupBaseBranch,
    hostedBinding,
    resolvedRuntime,
  } = scope;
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
  const verifiedWorkflowArtifact = {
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
  return {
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
    verifiedWorkflowArtifact,
  };
}
