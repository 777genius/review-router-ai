import {
  readGitHubWorkflowRepositoryIdentity,
  readGitHubVerifiedWorkflowBlob,
} from "@reviewrouter/features-workflow-provisioning/composition";
import { createHash } from "node:crypto";
import {
  resolveReviewRuntimeEnv,
  type ResolvedReviewRuntimeEnv,
  type ReviewConfiguration,
} from "@reviewrouter/features-review-config";
import { PrismaReviewPolicyHeadReader } from "@reviewrouter/features-review-config/composition";
import type { PrismaClient } from "@reviewrouter/platform-db";
import { readCodexRuntimeMigrationCandidateActionRef } from "./codex-runtime-migration-setup";
import {
  requireReviewRouterDatabaseRecoveryWitness,
  resolveReviewRouterCodexRotatingActionRef,
  resolveReviewRouterCodexRotatingTrustedActionRefs,
} from "@reviewrouter/platform-config";
import {
  codexWorkflowPathForRepository,
  defaultCodexRotatingWorkflowPath,
  isolatedQualityWorkflowPath,
  preferredSetupBaseBranches,
  assertActiveVersionedSecretWorkflowAttestation,
  assertTrustedCanonicalVersionedWorkflow,
  createVersionedSecretWorkflowSourceAttestation,
  isVersionedSecretNamespaceCodexWorkflowSchemaVersion,
  readCanonicalCodexRotatingT0WorkflowSourceMetadata,
  readCanonicalIsolatedQualityWorkflowSourceMetadata,
  workflowDocumentSemanticSha256,
  WorkflowSourceTrust,
} from "@reviewrouter/features-workflow-provisioning";
import {
  inspectCodexRotatingWorkflowNamespace,
  type CodexRotatingWorkflowNamespaceInspection,
} from "@reviewrouter/features-provider-setup";
import { resolveWorkflowPublicApiUrl } from "../../../workflow-provisioning/adapters/server/workflow-public-api-url";
import { PrismaCodexRotatingWorkflowNamespace } from "@reviewrouter/features-provider-setup/composition";
import type {
  CodexRotatingVersionedWriterSchemaVersion,
  CodexRotatingWriterSchemaPolicy,
} from "./codex-rotating-writer-schema-policy";
import { githubApiStatus } from "../../../provider-setup/application/dashboard-github-verification";
import { assertCodexRotatingOAuthRepositoryAllowed } from "../../../provider-setup/adapters/server/dashboard-review-configuration-validation";

type GitHubBranchRequester = {
  request: (
    route: string,
    parameters?: Record<string, unknown>,
  ) => Promise<{ readonly data: unknown }>;
};

export async function resolveDashboardSetupBaseBranch(input: {
  readonly octokit: GitHubBranchRequester;
  readonly owner: string;
  readonly name: string;
  readonly defaultBranch: string;
}): Promise<string> {
  for (const branch of preferredSetupBaseBranches(input.defaultBranch)) {
    if (await dashboardBranchExists(input, branch)) {
      return branch;
    }
  }
  return input.defaultBranch;
}

async function dashboardBranchExists(
  input: {
    readonly octokit: GitHubBranchRequester;
    readonly owner: string;
    readonly name: string;
  },
  branch: string,
): Promise<boolean> {
  try {
    await input.octokit.request("GET /repos/{owner}/{repo}/git/ref/{ref}", {
      owner: input.owner,
      repo: input.name,
      ref: `heads/${branch}`,
    });
    return true;
  } catch (error) {
    if (githubApiStatus(error) === 404) {
      return false;
    }
    throw error;
  }
}

export async function loadResolvedReviewRuntime(input: {
  readonly prisma: PrismaClient;
  readonly workspaceId: string;
  readonly repositoryId: string;
}): Promise<ResolvedReviewRuntimeEnv> {
  return resolveReviewRuntimeEnv(
    {
      scope: "repository",
      workspaceId: input.workspaceId,
      repositoryId: input.repositoryId,
    },
    { policyHeads: new PrismaReviewPolicyHeadReader(input.prisma) },
  );
}

export async function resolveCodexWorkflowSecretNamespace(input: {
  readonly prisma: PrismaClient;
  readonly workspaceId: string;
  readonly repositoryId: string;
  readonly githubRepositoryId: string;
  readonly providerInstanceId: string;
}): Promise<CodexRotatingWorkflowNamespaceInspection> {
  const inspection = await inspectCodexRotatingWorkflowNamespace(
    {
      workspaceId: input.workspaceId,
      repositoryId: input.repositoryId,
      githubRepositoryId: input.githubRepositoryId,
      providerInstanceId: input.providerInstanceId,
    },
    {
      workflowNamespace: new PrismaCodexRotatingWorkflowNamespace(
        input.prisma,
        requireReviewRouterDatabaseRecoveryWitness(),
      ),
    },
  );
  return inspection;
}

export async function selectCodexRotatingWriterSchemaVersion(input: {
  readonly prisma: PrismaClient;
  readonly inspection: CodexRotatingWorkflowNamespaceInspection;
  readonly policy: CodexRotatingWriterSchemaPolicy;
}): Promise<CodexRotatingVersionedWriterSchemaVersion> {
  const activeNamespace =
    input.inspection.source === "active"
      ? await input.prisma.codexOAuthSecretNamespace.findUnique({
          where: {
            id: input.inspection.namespace.namespaceId,
          },
          select: { workflowSchemaVersion: true },
        })
      : null;
  return input.policy.selectWriterSchemaVersion({
    existingNamespace: input.inspection.source === "active",
    existingWorkflowSchemaVersion:
      activeNamespace?.workflowSchemaVersion ?? null,
  });
}

export async function resolveCodexRotatingProvisioningActionRef(input: {
  readonly prisma: PrismaClient;
  readonly inspection: CodexRotatingWorkflowNamespaceInspection;
  readonly octokit: {
    request(
      route: string,
      parameters?: Record<string, unknown>,
    ): Promise<{ data: unknown }>;
  };
  readonly owner: string;
  readonly name: string;
  readonly defaultBranch: string;
  readonly expectedRepositoryId: string;
  readonly expectedRepositoryFullName: string;
  readonly expectedProviderInstanceId: string;
}): Promise<string> {
  if (input.inspection.source === "confirmed_setup_candidate") {
    return (
      (await readCodexRuntimeMigrationCandidateActionRef({
        prisma: input.prisma,
        namespaceId: input.inspection.namespace.namespaceId,
        trustedActionRefs: resolveReviewRouterCodexRotatingTrustedActionRefs(),
      })) ?? resolveReviewRouterCodexRotatingActionRef()
    );
  }

  // An active namespace is durably attested to the workflow already on the
  // default branch. Keep that exact Action SHA during an A -> B trust overlap;
  // changing it in place would strand queued A runs because a namespace has a
  // single active workflow-source attestation.
  const repositoryResponse = await input.octokit.request(
    "GET /repos/{owner}/{repo}",
    { owner: input.owner, repo: input.name },
  );
  const observedRepository = readGitHubRepositoryIdentity(
    repositoryResponse.data,
  );
  if (observedRepository.defaultBranch !== input.defaultBranch) {
    throw new Error("codex_rotating_workflow_default_branch_mismatch");
  }
  const expectedSource =
    await input.prisma.codexOAuthSecretNamespace.findUnique({
      where: { id: input.inspection.namespace.namespaceId },
      select: {
        workflowPath: true,
        workflowSourceCommitSha: true,
        workflowSourceBlobSha: true,
        workflowSourceSha256: true,
        workflowSemanticSha256: true,
        workflowSourceTrust: true,
        workflowSchemaVersion: true,
        attestedRepositoryId: true,
      },
    });
  const selectedWorkflowPath = codexWorkflowPathForRepository({
    repositoryId: input.expectedRepositoryId,
    repositoryFullName: input.expectedRepositoryFullName,
  });
  const isolatedWorkflowMigration =
    selectedWorkflowPath === isolatedQualityWorkflowPath &&
    expectedSource?.workflowPath === defaultCodexRotatingWorkflowPath;
  if (
    !expectedSource ||
    (expectedSource.workflowPath !== selectedWorkflowPath &&
      !isolatedWorkflowMigration) ||
    !expectedSource.workflowPath ||
    !expectedSource.workflowSourceCommitSha ||
    !expectedSource.workflowSourceBlobSha ||
    !expectedSource.workflowSourceSha256 ||
    !expectedSource.workflowSemanticSha256 ||
    expectedSource.workflowSchemaVersion === null ||
    expectedSource.workflowSourceTrust !==
      WorkflowSourceTrust.TrustedDefaultBranchRevision ||
    expectedSource.attestedRepositoryId !== input.expectedRepositoryId
  ) {
    throw new Error("codex_rotating_workflow_source_attestation_missing");
  }
  const contentResponse = await input.octokit.request(
    "GET /repos/{owner}/{repo}/contents/{path}",
    {
      owner: input.owner,
      repo: input.name,
      path: expectedSource.workflowPath,
      ref: expectedSource.workflowSourceCommitSha,
    },
  );
  const { source, blobSha } = readGitHubWorkflowBlob(contentResponse.data);
  const metadata =
    expectedSource.workflowPath === defaultCodexRotatingWorkflowPath
      ? readCanonicalCodexRotatingT0WorkflowSourceMetadata(source)
      : readCanonicalIsolatedQualityWorkflowSourceMetadata(source);
  if (
    !isVersionedSecretNamespaceCodexWorkflowSchemaVersion(
      metadata.workflowSchemaVersion,
    )
  ) {
    throw new Error("codex_rotating_workflow_schema_version_mismatch");
  }
  assertTrustedCanonicalVersionedWorkflow({
    metadata,
    observedRepositoryId: observedRepository.id,
    observedRepositoryFullName: observedRepository.fullName,
    expectedRepositoryId: input.expectedRepositoryId,
    expectedRepositoryFullName: input.expectedRepositoryFullName,
    trustedActionRefs: resolveReviewRouterCodexRotatingTrustedActionRefs(),
    expectedApiUrl: resolveWorkflowPublicApiUrl(),
    expectedProviderInstanceId: input.expectedProviderInstanceId,
    expectedSecretNamespace: input.inspection.namespace,
    expectedWorkflowSchemaVersion: expectedSource.workflowSchemaVersion,
  });
  const observedAttestation = createVersionedSecretWorkflowSourceAttestation({
    repositoryId: input.expectedRepositoryId,
    workflowPath: expectedSource.workflowPath,
    workflowSourceCommitSha: expectedSource.workflowSourceCommitSha,
    workflowSourceBlobSha: blobSha,
    workflowSourceSha256: createHash("sha256").update(source).digest("hex"),
    workflowSemanticSha256: workflowDocumentSemanticSha256(source),
    workflowSchemaVersion: metadata.workflowSchemaVersion,
    sourceTrust: WorkflowSourceTrust.TrustedDefaultBranchRevision,
    secretNamespace: input.inspection.namespace,
  });
  assertActiveVersionedSecretWorkflowAttestation({
    attestation: observedAttestation,
    repositoryId: input.expectedRepositoryId,
    workflowPath: expectedSource.workflowPath,
    workflowSourceCommitSha: expectedSource.workflowSourceCommitSha,
    activeSecretNamespace: input.inspection.namespace,
    expectedWorkflowSource: {
      workflowPath: expectedSource.workflowPath,
      workflowSourceCommitSha: expectedSource.workflowSourceCommitSha,
      workflowSourceBlobSha: expectedSource.workflowSourceBlobSha,
      workflowSourceSha256: expectedSource.workflowSourceSha256,
      workflowSemanticSha256: expectedSource.workflowSemanticSha256,
      sourceTrust: expectedSource.workflowSourceTrust,
      repositoryId: expectedSource.attestedRepositoryId,
    },
  });
  return metadata.actionRef;
}

export function readGitHubRepositoryIdentity(data: unknown) {
  return readGitHubWorkflowRepositoryIdentity(data, "codex_rotating_workflow");
}

export function readGitHubWorkflowBlob(data: unknown) {
  return readGitHubVerifiedWorkflowBlob(data, {
    errorPrefix: "codex_rotating_workflow",
  });
}

export function codexRotatingWorkflowSecretInputs(
  config: ReviewConfiguration,
): {
  readonly codexRotatingClaudeCodeOAuthTokenSecret: boolean;
  readonly codexRotatingOpenRouterApiKeySecret: boolean;
  readonly codexRotatingMimoTokenPlanApiKeySecret: boolean;
} {
  return {
    codexRotatingClaudeCodeOAuthTokenSecret: config.providers.some(
      (provider) => provider.kind === "claude",
    ),
    codexRotatingOpenRouterApiKeySecret: config.providers.some(
      (provider) => provider.kind === "openrouter",
    ),
    codexRotatingMimoTokenPlanApiKeySecret: config.providers.some(
      (provider) => provider.kind === "codex-mimo",
    ),
  };
}

export function resolveCodexRotatingProviderInstanceId(input: {
  readonly config: ReviewConfiguration;
  readonly githubRepositoryId: string;
  readonly repositoryFullName: string;
  readonly repositoryVisibility: string;
}): string {
  assertCodexRotatingOAuthRepositoryAllowed({
    repositoryFullName: input.repositoryFullName,
  });
  const rotatingProviders = input.config.providers.filter(
    (provider) => provider.authMode === "codex_subscription_oauth_rotating",
  );
  if (
    rotatingProviders.length !== 1 ||
    rotatingProviders[0]?.kind !== "codex"
  ) {
    throw new Error("codex_rotating_single_provider_required");
  }
  return `codex-rotating:${input.githubRepositoryId}`;
}
