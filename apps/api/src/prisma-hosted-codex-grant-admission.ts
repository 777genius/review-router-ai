import { createHash } from "node:crypto";
import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  acquireReviewSchedulingGuard,
  readReviewSchedulingState,
} from "@reviewrouter/platform-db";
import { PrismaActionControlPlaneRepository } from "@reviewrouter/features-action-control-plane";
import {
  mapConfigToRuntimeEnv,
  type ReviewProviderConfiguration,
} from "@reviewrouter/features-review-config";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import {
  canonicalHostedPoolProviderInstanceId,
  canonicalHostedPoolReusableWorkflowIdentity,
  type HostedPoolWorkflowSourceAttestation,
} from "@reviewrouter/features-workflow-provisioning";
import {
  assertHostedPoolPullRequestAuthority,
  hostedWorkflowSourcesArePinEquivalent,
  type HostedPoolPullRequestAuthority,
  type HostedCodexGrantAdmission,
  type HostedCodexGrantAdmissionPort,
} from "./hosted-codex-grant-composition.js";

export interface HostedWorkflowSourceReaderPort {
  readPullRequestAuthority(input: {
    readonly githubInstallationId: string;
    readonly owner: string;
    readonly repository: string;
    readonly pullRequestNumber: number;
  }): Promise<HostedPoolPullRequestAuthority>;
  readMergeBaseSha(input: {
    readonly githubInstallationId: string;
    readonly owner: string;
    readonly repository: string;
    readonly baseSha: string;
    readonly headSha: string;
  }): Promise<string>;
  readWorkflowAtRevision(input: {
    readonly githubInstallationId: string;
    readonly owner: string;
    readonly repository: string;
    readonly revisionSha: string;
    readonly workflowPath: string;
  }): Promise<{
    readonly commitSha: string;
    readonly blobSha: string;
    readonly contents: string;
  }>;
}

const admittedReviewRequestSelect = {
  requestId: true,
  workspaceId: true,
  repositoryConnectionId: true,
  scmRepositoryIdentityId: true,
  pullRequestNumber: true,
  baseSha: true,
  mergeBaseSha: true,
  headSha: true,
  reviewRevisionHash: true,
  sourceRunId: true,
  sourceRunAttempt: true,
} as const;

type AdmittedHostedReviewRequest = {
  readonly requestId: string;
  readonly workspaceId: string;
  readonly repositoryConnectionId: string;
  readonly scmRepositoryIdentityId: string;
  readonly pullRequestNumber: number;
  readonly baseSha: string;
  readonly mergeBaseSha: string;
  readonly headSha: string;
  readonly reviewRevisionHash: string;
  readonly sourceRunId: string | null;
  readonly sourceRunAttempt: string | null;
};

type GrantAdmissionRepository = {
  readonly id: string;
  readonly workspaceId: string;
  readonly scmRepositoryIdentityId: string | null;
  readonly githubRepositoryId: bigint;
  readonly owner: string;
  readonly name: string;
  readonly installation: {
    readonly githubInstallationId: bigint;
  };
};

export function parseHostedPullRequestNumberFromRef(
  ref: string | undefined,
): number {
  const match = /^refs\/pull\/([1-9][0-9]*)\/merge$/u.exec(ref ?? "");
  if (!match) throw new Error("hosted_pull_request_ref_invalid");
  return Number(match[1]);
}

/**
 * Prisma-backed authority resolver. The caller supplies only opaque identifiers;
 * repository, provider strategy, policy, request and workflow facts come from
 * current server state and the exact admitted caller-revision source reader.
 */
export class PrismaHostedCodexGrantAdmission implements HostedCodexGrantAdmissionPort {
  private readonly actionRepositories: PrismaActionControlPlaneRepository;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly workflowSources: HostedWorkflowSourceReaderPort,
    private readonly requiredWorkflowSchemaVersion: number,
  ) {
    this.actionRepositories = new PrismaActionControlPlaneRepository(prisma);
  }

  async resolve(
    input: Parameters<HostedCodexGrantAdmissionPort["resolve"]>[0],
  ) {
    if (input.workflowSchemaVersion !== this.requiredWorkflowSchemaVersion) {
      throw new Error("hosted_workflow_schema_version_mismatch");
    }
    const [repository, runtimeGate] = await Promise.all([
      this.prisma.repositoryConnection.findFirst({
        where: {
          provider: "github",
          githubRepositoryId: BigInt(input.claims.repository_id),
        },
        select: {
          id: true,
          workspaceId: true,
          scmRepositoryIdentityId: true,
          githubRepositoryId: true,
          owner: true,
          name: true,
          fullName: true,
          visibility: true,
          selected: true,
          archived: true,
          installation: {
            select: { githubInstallationId: true, status: true },
          },
          hostedCodexBindings: {
            where: { id: input.bindingId },
            take: 1,
            select: {
              id: true,
              status: true,
              revision: true,
              workflowPath: true,
              workflowActionRef: true,
              workflowSourceCommitSha: true,
              workflowSourceBlobSha: true,
              workflowSourceSha256: true,
              workflowSemanticSha256: true,
              workflowSourceTrust: true,
              attestedGithubRepositoryId: true,
              attestedBindingRevision: true,
              pool: { select: { authzEpoch: true, status: true } },
            },
          },
        },
      }),
      this.prisma.hostedCodexRuntimeGate.findUnique({
        where: { id: "global" },
        select: { status: true, authzEpoch: true },
      }),
    ]);
    if (
      !runtimeGate ||
      runtimeGate.status !== "active" ||
      runtimeGate.authzEpoch < 1n
    ) {
      throw new Error("hosted_runtime_gate_not_active");
    }
    const binding = repository?.hostedCodexBindings[0];
    if (
      !repository ||
      !repository.githubRepositoryId ||
      !repository.installation ||
      repository.archived ||
      !binding ||
      binding.status !== "active" ||
      binding.pool.status !== "active"
    ) {
      throw new Error("hosted_repository_not_eligible");
    }
    const bindingRevision = toPositiveSafeNumber(
      binding.revision,
      "hosted_binding_revision_invalid",
    );
    if (
      bindingRevision !== input.bindingVersion ||
      binding.attestedBindingRevision !== binding.revision ||
      binding.attestedGithubRepositoryId !== repository.githubRepositoryId
    ) {
      throw new Error("hosted_grant_binding_mismatch");
    }
    const expectedProviderInstanceId = canonicalHostedPoolProviderInstanceId(
      repository.githubRepositoryId.toString(),
    );
    if (input.providerInstanceId !== expectedProviderInstanceId) {
      throw new Error("hosted_provider_instance_mismatch");
    }
    const attestation = parseAttestation(
      binding,
      repository.githubRepositoryId,
    );
    const pullRequestNumber = parseHostedPullRequestNumberFromRef(
      input.claims.ref,
    );
    const { reviewRequest, pullRequest } =
      await this.ensureAdmittedReviewRequest({
        repository: {
          id: repository.id,
          workspaceId: repository.workspaceId,
          scmRepositoryIdentityId: repository.scmRepositoryIdentityId,
          githubRepositoryId: repository.githubRepositoryId,
          owner: repository.owner,
          name: repository.name,
          installation: repository.installation,
        },
        claims: input.claims,
        pullRequestNumber,
        now: input.now,
      });
    const reviewIdentity = assertHostedReviewIdentity({
      workspaceId: repository.workspaceId,
      repositoryConnectionId: repository.id,
      scmRepositoryIdentityId: reviewRequest.scmRepositoryIdentityId,
      pullRequestNumber: reviewRequest.pullRequestNumber,
      baseSha: reviewRequest.baseSha,
      mergeBaseSha: reviewRequest.mergeBaseSha,
      headSha: reviewRequest.headSha,
      reviewRevisionHash: reviewRequest.reviewRevisionHash,
    });
    const { headSha: reviewHeadSha, reviewRevisionHash } = reviewIdentity;
    assertHostedPoolPullRequestAuthority({
      githubRepositoryId: repository.githubRepositoryId.toString(),
      pullRequestNumber: reviewRequest.pullRequestNumber,
      reviewHeadSha,
      pullRequest,
    });
    const callerRevisionSha = requireCommitSha(
      input.claims.workflow_sha ?? "",
      "hosted_workflow_caller_revision_invalid",
    );
    const mergeCommitSha =
      pullRequest.mergeCommitSha === null ||
      pullRequest.mergeCommitSha === undefined
        ? null
        : requireCommitSha(
            pullRequest.mergeCommitSha,
            "hosted_workflow_merge_revision_invalid",
          );
    if (
      callerRevisionSha !== reviewHeadSha &&
      callerRevisionSha !== mergeCommitSha
    ) {
      const callerAncestry = await this.workflowSources.readMergeBaseSha({
        githubInstallationId:
          repository.installation.githubInstallationId.toString(),
        owner: repository.owner,
        repository: repository.name,
        baseSha: callerRevisionSha,
        headSha: reviewHeadSha,
      });
      if (callerAncestry !== callerRevisionSha) {
        throw new Error("hosted_workflow_caller_revision_mismatch");
      }
    }
    const liveSource = await this.workflowSources.readWorkflowAtRevision({
      githubInstallationId:
        repository.installation.githubInstallationId.toString(),
      owner: repository.owner,
      repository: repository.name,
      revisionSha: callerRevisionSha,
      workflowPath: attestation.workflowPath,
    });
    if (
      requireCommitSha(
        liveSource.commitSha,
        "hosted_workflow_source_revision_invalid",
      ) !== callerRevisionSha ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(liveSource.blobSha)
    ) {
      throw new Error("hosted_workflow_source_revision_mismatch");
    }
    if (
      callerRevisionSha !== reviewHeadSha &&
      callerRevisionSha !== mergeCommitSha
    ) {
      const headSource = await this.workflowSources.readWorkflowAtRevision({
        githubInstallationId:
          repository.installation.githubInstallationId.toString(),
        owner: repository.owner,
        repository: repository.name,
        revisionSha: reviewHeadSha,
        workflowPath: attestation.workflowPath,
      });
      if (
        !hostedWorkflowSourcesArePinEquivalent(
          liveSource.contents,
          headSource.contents,
        )
      ) {
        throw new Error("hosted_workflow_caller_revision_mismatch");
      }
    }
    const runtime =
      await this.actionRepositories.findRuntimeReviewConfiguration({
        workspaceId: repository.workspaceId,
        repositoryId: repository.id,
      });
    if (!runtime) throw new Error("workspace_review_policy_not_configured");
    const config = runtime.config;
    const hostedProviders = config.providers.filter(
      (provider) =>
        provider.kind === "codex" &&
        provider.authMode === "codex_subscription_oauth_hosted_pool",
    );
    if (hostedProviders.length !== 1 || config.providers.length !== 1) {
      throw new Error("hosted_provider_strategy_not_configured");
    }
    const provider = hostedProviders[0]!;
    const runtimeConfigVersion = runtime.version;
    const authorityIdentity = hostedGrantAuthorityIdentity({
      workspaceId: repository.workspaceId,
      repositoryId: repository.id,
      reviewRequestId: reviewRequest.requestId,
      pullRequestNumber: reviewRequest.pullRequestNumber,
      reviewHeadSha,
      reviewRevisionHash,
      runtimeConfigVersion,
      provider,
      bindingId: binding.id,
      bindingRevision,
      authzEpoch: binding.pool.authzEpoch.toString(),
      runtimeAuthzEpoch: runtimeGate.authzEpoch.toString(),
      workflowSourceSha256: attestation.workflowSourceSha256,
    });
    const workflowSource = `${repository.fullName}/${attestation.workflowPath}@refs/pull/${reviewRequest.pullRequestNumber}/merge`;
    const workflowJob = canonicalHostedPoolReusableWorkflowIdentity(
      binding.workflowActionRef!,
    );
    const workflowExecutionSource = workflowJob.ref.replace(
      /\/reviewrouter-t0-reusable\.yml@/u,
      "/reviewrouter-execution-reusable.yml@",
    );
    if (workflowExecutionSource === workflowJob.ref) {
      throw new Error("hosted_workflow_job_source_invalid");
    }

    return {
      workspaceId: repository.workspaceId,
      repositoryId: repository.id,
      githubRepositoryId: repository.githubRepositoryId.toString(),
      githubInstallationId:
        repository.installation.githubInstallationId.toString(),
      repository: repository.fullName,
      owner: repository.owner,
      selected: repository.selected,
      visibility: parseEligibleVisibility(repository.visibility),
      installationStatus: repository.installation.status,
      bindingId: binding.id,
      bindingRevision,
      authzEpoch: binding.pool.authzEpoch,
      runtimeAuthzEpoch: runtimeGate.authzEpoch,
      workflowSchemaVersion: this.requiredWorkflowSchemaVersion,
      workflowSource,
      workflowJobSource: workflowJob.ref,
      workflowExecutionSource,
      workflowJobSha: workflowJob.sha,
      pullRequestNumber: reviewRequest.pullRequestNumber,
      reviewHeadSha,
      reviewRevisionHash,
      workflowAttestation: attestation,
      workflowPath: attestation.workflowPath,
      workflowSourceCommitSha: liveSource.commitSha,
      workflowSourceBlobSha: liveSource.blobSha,
      workflowContents: liveSource.contents,
      reviewRequestId: reviewRequest.requestId,
      providerInvocationKey: authorityIdentity.providerInvocationKey,
      runtimeConfigVersion,
      runtimeEnv: mapConfigToRuntimeEnv(config),
      model: provider.model,
      policyFingerprint: authorityIdentity.policyFingerprint,
    } satisfies HostedCodexGrantAdmission;
  }

  private async ensureAdmittedReviewRequest(input: {
    readonly repository: GrantAdmissionRepository;
    readonly claims: Parameters<
      HostedCodexGrantAdmissionPort["resolve"]
    >[0]["claims"];
    readonly pullRequestNumber: number;
    readonly now: Date;
  }): Promise<{
    readonly reviewRequest: AdmittedHostedReviewRequest;
    readonly pullRequest: HostedPoolPullRequestAuthority;
  }> {
    const existing = await this.findAdmittedReviewRequestBySourceRun({
      workspaceId: input.repository.workspaceId,
      repositoryConnectionId: input.repository.id,
      sourceRunId: input.claims.run_id,
      sourceRunAttempt: input.claims.run_attempt,
    });
    if (existing) {
      if (existing.pullRequestNumber !== input.pullRequestNumber) {
        throw new Error("hosted_pull_request_ref_mismatch");
      }
      return {
        reviewRequest: existing,
        pullRequest: await this.workflowSources.readPullRequestAuthority({
          githubInstallationId:
            input.repository.installation.githubInstallationId.toString(),
          owner: input.repository.owner,
          repository: input.repository.name,
          pullRequestNumber: existing.pullRequestNumber,
        }),
      };
    }

    const pullRequest = await this.workflowSources.readPullRequestAuthority({
      githubInstallationId:
        input.repository.installation.githubInstallationId.toString(),
      owner: input.repository.owner,
      repository: input.repository.name,
      pullRequestNumber: input.pullRequestNumber,
    });
    const reviewHeadSha = requireCommitSha(
      pullRequest.headSha,
      "hosted_review_head_sha_invalid",
    );
    assertHostedPoolPullRequestAuthority({
      githubRepositoryId: input.repository.githubRepositoryId.toString(),
      pullRequestNumber: input.pullRequestNumber,
      reviewHeadSha,
      pullRequest,
    });
    const bindable = await this.findBindableAdmittedReviewRequest({
      workspaceId: input.repository.workspaceId,
      repositoryConnectionId: input.repository.id,
      pullRequestNumber: input.pullRequestNumber,
      headSha: reviewHeadSha,
    });
    if (bindable) {
      return {
        reviewRequest: await this.bindAdmittedReviewRequest({
          reviewRequest: bindable,
          sourceRunId: input.claims.run_id,
          sourceRunAttempt: input.claims.run_attempt,
          now: input.now,
        }),
        pullRequest,
      };
    }
    return {
      reviewRequest: await this.createAdmittedReviewRequest({
        repository: input.repository,
        claims: input.claims,
        pullRequestNumber: input.pullRequestNumber,
        pullRequest,
        reviewHeadSha,
        now: input.now,
      }),
      pullRequest,
    };
  }

  private findAdmittedReviewRequestBySourceRun(where: {
    readonly workspaceId: string;
    readonly repositoryConnectionId: string;
    readonly sourceRunId: string;
    readonly sourceRunAttempt: string;
  }) {
    return this.prisma.reviewRequestedIntent.findFirst({
      where: {
        ...where,
        admissionState: "admitted",
        state: { in: ["awaiting_authorization", "dispatched"] },
      },
      orderBy: { updatedAt: "desc" },
      select: admittedReviewRequestSelect,
    });
  }

  private findBindableAdmittedReviewRequest(where: {
    readonly workspaceId: string;
    readonly repositoryConnectionId: string;
    readonly pullRequestNumber: number;
    readonly headSha: string;
  }) {
    return this.prisma.reviewRequestedIntent.findFirst({
      where: {
        ...where,
        sourceRunId: null,
        admissionState: "admitted",
        state: { in: ["awaiting_authorization", "dispatched"] },
      },
      orderBy: { updatedAt: "desc" },
      select: admittedReviewRequestSelect,
    });
  }

  private async bindAdmittedReviewRequest(input: {
    readonly reviewRequest: AdmittedHostedReviewRequest;
    readonly sourceRunId: string;
    readonly sourceRunAttempt: string;
    readonly now: Date;
  }): Promise<AdmittedHostedReviewRequest> {
    if (
      input.reviewRequest.sourceRunId === input.sourceRunId &&
      input.reviewRequest.sourceRunAttempt === input.sourceRunAttempt
    ) {
      return input.reviewRequest;
    }
    const updated = await this.prisma.reviewRequestedIntent.updateMany({
      where: {
        requestId: input.reviewRequest.requestId,
        sourceRunId: null,
        admissionState: "admitted",
        state: { in: ["awaiting_authorization", "dispatched"] },
      },
      data: {
        sourceRunId: input.sourceRunId,
        sourceRunAttempt: input.sourceRunAttempt,
        updatedAt: input.now,
      },
    });
    if (updated.count !== 1) {
      const raced = await this.findAdmittedReviewRequestBySourceRun({
        workspaceId: input.reviewRequest.workspaceId,
        repositoryConnectionId: input.reviewRequest.repositoryConnectionId,
        sourceRunId: input.sourceRunId,
        sourceRunAttempt: input.sourceRunAttempt,
      });
      if (raced) return raced;
      throw new Error("hosted_review_request_not_admitted");
    }
    return {
      ...input.reviewRequest,
      sourceRunId: input.sourceRunId,
      sourceRunAttempt: input.sourceRunAttempt,
    };
  }

  private async createAdmittedReviewRequest(input: {
    readonly repository: GrantAdmissionRepository;
    readonly claims: Parameters<
      HostedCodexGrantAdmissionPort["resolve"]
    >[0]["claims"];
    readonly pullRequestNumber: number;
    readonly pullRequest: HostedPoolPullRequestAuthority;
    readonly reviewHeadSha: string;
    readonly now: Date;
  }): Promise<AdmittedHostedReviewRequest> {
    const scmRepositoryIdentityId = input.repository.scmRepositoryIdentityId;
    if (!scmRepositoryIdentityId) {
      throw new Error("hosted_repository_identity_missing");
    }
    const baseSha = requireCommitSha(
      input.pullRequest.baseSha,
      "hosted_review_base_sha_invalid",
    );
    const mergeBaseSha = requireCommitSha(
      await this.workflowSources.readMergeBaseSha({
        githubInstallationId:
          input.repository.installation.githubInstallationId.toString(),
        owner: input.repository.owner,
        repository: input.repository.name,
        baseSha,
        headSha: input.reviewHeadSha,
      }),
      "hosted_review_merge_base_sha_invalid",
    );
    const reviewRevisionHash = digestCanonical({
      workspaceId: input.repository.workspaceId,
      repositoryConnectionId: input.repository.id,
      scmRepositoryIdentityId: scmRepositoryIdentityId,
      pullRequestNumber: input.pullRequestNumber,
      baseSha,
      mergeBaseSha,
      headSha: input.reviewHeadSha,
    });
    const deliveryIdentityHash = digest(
      [
        "rr.hosted-grant-intent.v1",
        input.repository.workspaceId,
        input.repository.id,
        input.claims.run_id,
        input.claims.run_attempt,
      ].join("\0"),
    );
    const requestId = `hosted-grant-${deliveryIdentityHash}`;
    const canonicalRequestHash = digestCanonical({
      workspaceId: input.repository.workspaceId,
      repositoryConnectionId: input.repository.id,
      scmRepositoryIdentityId: scmRepositoryIdentityId,
      pullRequestNumber: input.pullRequestNumber,
      revision: {
        baseSha,
        mergeBaseSha,
        headSha: input.reviewHeadSha,
        reviewRevisionHash,
      },
      triggerKind: "pull_request_synchronized",
      deliveryIdentityHash,
      sourceRunId: input.claims.run_id,
      sourceRunAttempt: input.claims.run_attempt,
    });
    const policySnapshotId = "hosted-grant-admit-v1";
    const changedLines = 0;
    const maxChangedLines = 1_000_000;
    const decisionHash = digestCanonical({
      policySnapshotId,
      changedLines,
      maxChangedLines,
      verdict: "admitted",
      requestId,
      reviewRevisionHash,
    });
    const retainUntil = new Date(
      input.now.getTime() + 30 * 24 * 60 * 60 * 1000,
    );
    const nextResolutionAt = new Date(input.now.getTime() + 5 * 60 * 1000);
    const resolutionDeadlineAt = new Date(
      input.now.getTime() + 24 * 60 * 60 * 1000,
    );
    const created: AdmittedHostedReviewRequest = {
      requestId,
      workspaceId: input.repository.workspaceId,
      repositoryConnectionId: input.repository.id,
      scmRepositoryIdentityId: scmRepositoryIdentityId,
      pullRequestNumber: input.pullRequestNumber,
      baseSha,
      mergeBaseSha,
      headSha: input.reviewHeadSha,
      reviewRevisionHash,
      sourceRunId: input.claims.run_id,
      sourceRunAttempt: input.claims.run_attempt,
    };
    try {
      await this.prisma.$transaction(async (tx) => {
        await acquireReviewSchedulingGuard(
          tx,
          input.repository.workspaceId,
          "read",
        );
        const scheduling = await readReviewSchedulingState(
          tx,
          input.repository.workspaceId,
          input.repository.id,
        );
        if (
          !scheduling ||
          scheduling.workspacePaused ||
          scheduling.repositoryPaused
        )
          throw new Error("reviews_paused");
        await tx.reviewRequestedIntent.create({
          data: {
            requestId,
            workspaceId: input.repository.workspaceId,
            repositoryConnectionId: input.repository.id,
            scmRepositoryIdentityId: scmRepositoryIdentityId,
            pullRequestNumber: input.pullRequestNumber,
            baseSha,
            mergeBaseSha,
            headSha: input.reviewHeadSha,
            reviewRevisionHash,
            triggerKind: "pull_request_synchronized",
            deliveryIdentityHash,
            canonicalRequestHash,
            state: "awaiting_authorization",
            notBefore: input.now,
            submissionStartedAt: input.now,
            nextResolutionAt,
            resolutionDeadlineAt,
            sourceRunId: input.claims.run_id,
            sourceRunAttempt: input.claims.run_attempt,
            admissionState: "admitted",
            admissionChangedLines: changedLines,
            admissionMaxChangedLines: maxChangedLines,
            admissionPolicySnapshotId: policySnapshotId,
            admissionDecisionHash: decisionHash,
            admissionCheckedAt: input.now,
            createdAt: input.now,
            updatedAt: input.now,
            retainUntil,
          },
        });
      });
      return created;
    } catch (error) {
      if (error instanceof Error && error.message === "reviews_paused")
        throw error;
      const restored = await this.findAdmittedReviewRequestBySourceRun({
        workspaceId: input.repository.workspaceId,
        repositoryConnectionId: input.repository.id,
        sourceRunId: input.claims.run_id,
        sourceRunAttempt: input.claims.run_attempt,
      });
      if (restored) return restored;
      throw new Error("hosted_review_request_not_admitted", { cause: error });
    }
  }
}

function requireCommitSha(value: string, code: string): string {
  if (!/^[a-f0-9]{40}$/u.test(value)) throw new Error(code);
  return value;
}

export function assertHostedReviewIdentity(input: {
  readonly workspaceId: string;
  readonly repositoryConnectionId: string;
  readonly scmRepositoryIdentityId: string;
  readonly pullRequestNumber: number;
  readonly baseSha: string;
  readonly mergeBaseSha: string;
  readonly headSha: string;
  readonly reviewRevisionHash: string;
}): { readonly headSha: string; readonly reviewRevisionHash: string } {
  if (
    !Number.isSafeInteger(input.pullRequestNumber) ||
    input.pullRequestNumber < 1
  ) {
    throw new Error("hosted_pull_request_number_invalid");
  }
  const baseSha = requireCommitSha(
    input.baseSha,
    "hosted_review_base_sha_invalid",
  );
  const mergeBaseSha = requireCommitSha(
    input.mergeBaseSha,
    "hosted_review_merge_base_sha_invalid",
  );
  const headSha = requireCommitSha(
    input.headSha,
    "hosted_review_head_sha_invalid",
  );
  const reviewRevisionHash = requireSha256(
    input.reviewRevisionHash,
    "hosted_review_revision_hash_invalid",
  );
  const expectedReviewRevisionHash = digestCanonical({
    workspaceId: input.workspaceId,
    repositoryConnectionId: input.repositoryConnectionId,
    scmRepositoryIdentityId: input.scmRepositoryIdentityId,
    pullRequestNumber: input.pullRequestNumber,
    baseSha,
    mergeBaseSha,
    headSha,
  });
  if (reviewRevisionHash !== expectedReviewRevisionHash) {
    throw new Error("hosted_review_revision_mismatch");
  }
  return { headSha, reviewRevisionHash };
}

function requireSha256(value: string, code: string): string {
  if (!/^[a-f0-9]{64}$/u.test(value)) throw new Error(code);
  return value;
}

export function parseAttestation(
  binding: {
    readonly id: string;
    readonly revision: bigint;
    readonly workflowPath: string | null;
    readonly workflowActionRef: string | null;
    readonly workflowSourceCommitSha: string | null;
    readonly workflowSourceBlobSha: string | null;
    readonly workflowSourceSha256: string | null;
    readonly workflowSemanticSha256: string | null;
    readonly workflowSourceTrust: string | null;
  },
  githubRepositoryId: bigint,
): HostedPoolWorkflowSourceAttestation {
  if (
    !binding.workflowPath ||
    !binding.workflowActionRef ||
    !binding.workflowSourceCommitSha ||
    !binding.workflowSourceBlobSha ||
    !binding.workflowSourceSha256 ||
    !binding.workflowSemanticSha256 ||
    binding.workflowSourceTrust !== "trusted_default_branch_revision"
  ) {
    throw new Error("hosted_workflow_attestation_missing");
  }
  return {
    repositoryId: githubRepositoryId.toString(),
    workflowPath: binding.workflowPath,
    workflowSourceCommitSha: binding.workflowSourceCommitSha,
    workflowSourceBlobSha: binding.workflowSourceBlobSha,
    workflowSourceSha256: binding.workflowSourceSha256,
    workflowSemanticSha256: binding.workflowSemanticSha256,
    sourceTrust: "trusted_default_branch_revision",
    bindingId: binding.id,
    bindingRevision: toPositiveSafeNumber(
      binding.revision,
      "hosted_binding_revision_invalid",
    ),
  };
}

function parseEligibleVisibility(
  value: string,
): "public" | "private" | "internal" {
  if (value !== "public" && value !== "private" && value !== "internal") {
    throw new Error("hosted_repository_visibility_ineligible");
  }
  return value;
}

function toPositiveSafeNumber(value: bigint, code: string): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error(code);
  return number;
}

function digest(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(value), "utf8")
    .digest("hex");
}

/** Preserve the original grant's exact serialized fingerprint on capture and
 * revalidation. This function does not admit, issue, or refresh a grant. */
export function hostedGrantAuthorityIdentity(
  input: Readonly<{
    workspaceId: string;
    repositoryId: string;
    reviewRequestId: string;
    pullRequestNumber: number;
    reviewHeadSha: string;
    reviewRevisionHash: string;
    runtimeConfigVersion: number;
    provider: ReviewProviderConfiguration;
    bindingId: string;
    bindingRevision: number;
    authzEpoch: string;
    runtimeAuthzEpoch: string;
    workflowSourceSha256: string;
  }>,
): Readonly<{ providerInvocationKey: string; policyFingerprint: string }> {
  const facts = {
    workspaceId: input.workspaceId,
    repositoryId: input.repositoryId,
    reviewRequestId: input.reviewRequestId,
    pullRequestNumber: input.pullRequestNumber,
    reviewHeadSha: input.reviewHeadSha,
    reviewRevisionHash: input.reviewRevisionHash,
    runtimeConfigVersion: input.runtimeConfigVersion,
    provider: input.provider,
    bindingId: input.bindingId,
    bindingRevision: input.bindingRevision,
    authzEpoch: input.authzEpoch,
    runtimeAuthzEpoch: input.runtimeAuthzEpoch,
    workflowSourceSha256: input.workflowSourceSha256,
  };
  return {
    providerInvocationKey: digest(facts),
    policyFingerprint: digest({ version: "hosted-codex-v1", ...facts }),
  };
}

function digestCanonical(value: unknown): string {
  return createHash("sha256")
    .update(canonicalJson(value), "utf8")
    .digest("hex");
}
