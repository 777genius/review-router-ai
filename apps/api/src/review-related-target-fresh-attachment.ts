import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { isRelatedTargetReleaseAttested } from "./review-related-target-release-proof";
import type { QualifiedRelatedTargetCapabilitiesV2 } from "./review-related-target-capability";
import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { PrismaReviewObservationStore } from "@reviewrouter/features-review-evidence/composition";
import { prepareReviewObservationPayload } from "@reviewrouter/features-review-evidence";
import {
  validateReviewAssignmentManifest,
  type ReviewExecutionSnapshot,
  type ReviewInvocationLease,
} from "@reviewrouter/features-review-executions";
import { PrismaLockedReviewRunPrincipalReader } from "@reviewrouter/features-review-run-control/composition";
import {
  canonicalJson,
  type ReviewRunAuthorization,
  type ClockPort,
} from "@reviewrouter/features-review-run-control";
import type { ReviewExecutionObservationAttachRequest } from "@reviewrouter/protocol-review-action-v2";
import type { ReviewActionV2ExecutionEvidenceCapabilityAdapter } from "./review-action-v2-execution-evidence-capabilities";
import type { createReviewRunGatewayAuthority } from "./review-run-gateway-authority";
import type { createRelatedTargetEvidenceGuard } from "./review-related-target-evidence-guard";
import { parseManifest } from "./review-action-v2-execution-evidence-validation";
import { validatePreparedManifest } from "./review-action-v2-execution-evidence-authority";
import { reviewActionV2PublishedSchemaDigest } from "@reviewrouter/protocol-review-action-v2";
import {
  parseRelatedTargetContextV1,
  relatedTargetContextHashV1,
  verifyRelatedTargetContextLive,
} from "./review-action-v2-related-target-context";
import { readGitLabRuntimeTarget } from "./gitlab/gitlab-runtime-config-target";

type Live = Parameters<typeof verifyRelatedTargetContextLive>[0];
const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
type RelatedTargetInputs = Readonly<{
  enabled: boolean;
  qualifiedV2?: QualifiedRelatedTargetCapabilitiesV2;
  prisma: PrismaClient;
  principalReader: PrismaLockedReviewRunPrincipalReader;
  authority: ReturnType<typeof createReviewRunGatewayAuthority>;
  evidenceGuard: ReturnType<typeof createRelatedTargetEvidenceGuard>;
  clock: ClockPort;
  capabilities: ReviewActionV2ExecutionEvidenceCapabilityAdapter;
  env: Readonly<Record<string, string | undefined>>;
  sourceForProvider: (provider: "github" | "gitlab") => Live["source"] | null;
  history: Live["history"];
}>;

/** Private staged path. SCM reads are transient, never permission for publication. */
export function createRelatedTargetFreshAttachment(input: RelatedTargetInputs) {
  return createRelatedTargetPreparation(input, false);
}

/** Private bearer-authenticated readback; it cannot return a mutation guard. */
export function createRelatedTargetAcceptedReadback(
  input: RelatedTargetInputs,
) {
  const prepare = createRelatedTargetPreparation(input, true);
  return async (
    raw: Parameters<ReturnType<typeof createRelatedTargetFreshAttachment>>[0],
  ) => {
    const result = await prepare(raw);
    await input.prisma.$transaction(
      async (tx) => {
        const held = await result.internal.guard.lock(tx);
        try {
          await held.validate(tx);
        } finally {
          held.close();
        }
      },
      { isolationLevel: "ReadCommitted" },
    );
    return {
      observation: result.observation,
      canonicalContext: result.canonicalContext,
      contextHash: relatedTargetContextHashV1(result.canonicalContext),
    };
  };
}

function createRelatedTargetPreparation(
  input: RelatedTargetInputs,
  acceptedReadbackOnly: boolean,
) {
  const qualifiedV2 = input.qualifiedV2
    ? Object.freeze({ ...input.qualifiedV2 })
    : undefined;
  return async (
    raw: Readonly<{
      request: ReviewExecutionObservationAttachRequest;
      authorization: ReviewRunAuthorization;
      snapshot: ReviewExecutionSnapshot;
      lease: ReviewInvocationLease;
      observationRefId: string;
    }>,
  ) => {
    if (!input.enabled)
      throw new Error("related_target_attachment_unavailable");
    const r = Object.freeze({
      bearer: raw.request.authorizationToken,
      leaseCapability: raw.request.leaseCapability,
      executionId: raw.request.executionId,
      workSlotId: raw.request.workSlotId,
      observationId: raw.request.observationId,
      observationRefId: raw.observationRefId,
      invocationKey: raw.request.providerInvocationKey,
      vote: raw.request.providerVoteIdentityHash,
      payloadHash: raw.request.payloadHash,
      byteCount: raw.request.byteCount,
      findingCount: raw.request.findingCount,
    });
    // Detach all mutable authority before the first await.
    const authorization = structuredClone(raw.authorization),
      snapshot = structuredClone(raw.snapshot),
      lease = structuredClone(raw.lease);
    const deny = (): never => {
      throw new Error("related_target_attachment_unavailable");
    };
    if (
      !lease.preparedManifestCanonicalJson ||
      !lease.preparedManifestKey ||
      !lease.attemptId ||
      lease.executionId !== r.executionId ||
      lease.workSlotId !== r.workSlotId ||
      lease.providerInvocationKey !== r.invocationKey ||
      lease.providerVoteIdentityHash !== r.vote ||
      !snapshot.execution.assignmentManifestCanonicalJson ||
      !snapshot.execution.assignmentManifestHash
    )
      return deny();
    const manifest = parseManifest(lease.preparedManifestCanonicalJson, true);
    if (
      (manifest.manifestVersion !== 2 && manifest.manifestVersion !== 3) ||
      !manifest.relatedTargetContextCanonicalJson
    )
      return deny();
    const expectedProvider = manifest.manifestVersion === 2 ? "ocr" : "codex";
    if (acceptedReadbackOnly) {
      // Do not even load or decode an observation until a live bearer has
      // passed current locked SCM/selection and principal checks.
      const preflightPrincipal = await input.principalReader.preflight(
        r.bearer,
      );
      const preflightScm = await input.prisma.scmRepositoryIdentity.findUnique({
        where: {
          scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
        },
      });
      const preflightGithub = scmProviderCapability(
        preflightScm?.provider,
        "workflowProvisioning",
      )
        ? await input.authority.readCheckoutTarget(input.prisma, authorization)
        : null;
      const preflightGitlab = scmProviderCapability(
        preflightScm?.provider,
        "gatewayOnlyReview",
      )
        ? await readGitLabRuntimeTarget(input.prisma, authorization, input.env)
        : null;
      if (
        (!preflightGithub && !preflightGitlab) ||
        (preflightGithub && preflightGitlab)
      )
        return deny();
      const current = await input.prisma.$transaction(
        async (tx) => {
          const locked = await input.authority.lockV4CommandAuthority(
            tx,
            preflightPrincipal,
            authorization,
            preflightGithub
              ? { github: preflightGithub }
              : { gitlab: preflightGitlab! },
          );
          if (!locked) return false;
          try {
            const [sample] = await tx.$queryRaw<
              readonly { now: Date }[]
            >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
            if (!sample) return false;
            const now = Math.max(
              sample.now.getTime(),
              input.clock.now().getTime(),
            );
            locked.assert(now);
            return now < locked.authorization.maxExpiresAtMs;
          } finally {
            locked.close();
          }
        },
        { isolationLevel: "ReadCommitted" },
      );
      if (!current) return deny();
    }
    const store = new PrismaReviewObservationStore(input.prisma);
    const observation = await store.findRelatedTargetForVerification(
      r.observationId,
    );
    if (
      !observation ||
      observation.sourceAuthorizationId !== authorization.authorizationId ||
      observation.sourceExecutionId !== r.executionId ||
      observation.sourceWorkSlotId !== r.workSlotId ||
      observation.sourceLeaseId !== lease.leaseId ||
      observation.attemptId !== lease.attemptId ||
      observation.sourceFencingToken !== lease.fencingToken.toString() ||
      observation.manifestKey !== lease.preparedManifestKey ||
      observation.providerInvocationKey !== r.invocationKey ||
      observation.providerVoteIdentityHash !== r.vote ||
      observation.payloadHash !== r.payloadHash ||
      observation.byteCount !== r.byteCount ||
      observation.findingCount !== r.findingCount
    )
      return deny();
    const prepared = prepareReviewObservationPayload(observation.payload);
    if (
      hash(prepared.canonicalBytes) !== r.payloadHash ||
      prepared.byteCount !== r.byteCount ||
      prepared.findingCount !== r.findingCount
    )
      return deny();
    if (
      !acceptedReadbackOnly &&
      !(await input.evidenceGuard({
        bearer: r.bearer,
        leaseCapability: r.leaseCapability,
        contextHash: relatedTargetContextHashV1(
          manifest.relatedTargetContextCanonicalJson,
        ),
        facts: {
          sourceAuthorizationId: observation.sourceAuthorizationId,
          sourceExecutionId: observation.sourceExecutionId,
          sourceWorkSlotId: observation.sourceWorkSlotId,
          sourceLeaseId: observation.sourceLeaseId,
          sourceFencingToken: observation.sourceFencingToken,
          attemptId: observation.attemptId,
          leaseCapabilityId: lease.leaseCapabilityId,
          ownerIdHash: lease.ownerIdHash,
          manifestKey: observation.manifestKey,
          providerInvocationKey: observation.providerInvocationKey,
          providerVoteIdentityHash: observation.providerVoteIdentityHash,
          producerReleaseId: observation.producerReleaseId,
          manifest,
        },
      }))
    )
      return deny();
    const plan = validateReviewAssignmentManifest(
      JSON.parse(snapshot.execution.assignmentManifestCanonicalJson),
      snapshot.execution.workSlots.map((slot) => slot.workSlotId),
    );
    const assignment = plan.assignments.find(
      (item) => item.workSlotId === r.workSlotId,
    );
    if (!assignment) return deny();
    const scope = {
      workspaceId: authorization.workspaceId,
      repositoryConnectionId: authorization.repositoryConnectionId,
      scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
      pullRequestNumber: authorization.pullRequestNumber,
    };
    const scm = await input.prisma.scmRepositoryIdentity.findUnique({
      where: { scmRepositoryIdentityId: scope.scmRepositoryIdentityId },
    });
    if (
      scm === null ||
      (!scmProviderCapability(scm.provider, "workflowProvisioning") &&
        !scmProviderCapability(scm.provider, "gatewayOnlyReview"))
    )
      return deny();
    const source = input.sourceForProvider(scm.provider);
    if (!source || source.provider !== scm.provider) return deny();
    const github = scmProviderCapability(scm.provider, "workflowProvisioning")
      ? await input.authority.readCheckoutTarget(input.prisma, authorization)
      : null;
    const gitlab = scmProviderCapability(scm.provider, "gatewayOnlyReview")
      ? await readGitLabRuntimeTarget(input.prisma, authorization, input.env)
      : null;
    if ((!github && !gitlab) || (github && gitlab)) return deny();
    const principal = await input.principalReader.preflight(r.bearer);
    let signed:
      | Awaited<ReturnType<typeof input.capabilities.verifyLease>>
      | undefined;
    if (acceptedReadbackOnly) {
      const slot = snapshot.execution.workSlots.find(
        (item) => item.workSlotId === r.workSlotId,
      );
      const context = parseRelatedTargetContextV1(
        manifest.relatedTargetContextCanonicalJson,
      );
      if (
        manifest.lifecycleTargetSetHash !==
          hash(new TextEncoder().encode(canonicalJson(context.targets))) ||
        manifest.liveLifecycleStateHash !== context.lifecycleStateHash
      )
        return deny();
      if (
        !slot ||
        slot.state !== "satisfied" ||
        slot.acceptedObservationRefId !== r.observationRefId ||
        authorization.schemaDigest !== reviewActionV2PublishedSchemaDigest ||
        manifest.scopeHash !== principal.token.scopeHash
      )
        return deny();
      await validatePreparedManifest(
        {
          manifestCanonicalJson: lease.preparedManifestCanonicalJson,
          manifestKey: lease.preparedManifestKey,
          providerInvocationKey: r.invocationKey,
          providerVoteIdentityHash: r.vote,
        },
        authorization,
        slot,
        {
          digest: {
            digest: async (bytes) => hash(bytes),
            digestUtf8: async (text) => hash(new TextEncoder().encode(text)),
          },
        },
        snapshot.execution.assignmentManifestCanonicalJson,
        true,
      );
    } else {
      signed = await input.capabilities.verifyLease(
        r.leaseCapability,
        input.clock.now(),
      );
      if (
        signed.leaseId !== lease.leaseId ||
        signed.capabilityId !== lease.leaseCapabilityId ||
        signed.executionId !== r.executionId ||
        signed.workSlotId !== r.workSlotId ||
        signed.attemptId !== lease.attemptId ||
        signed.ownerIdHash !== lease.ownerIdHash ||
        signed.providerInvocationKey !== r.invocationKey
      )
        return deny();
    }
    if (
      !(await verifyRelatedTargetContextLive({
        canonicalContext: manifest.relatedTargetContextCanonicalJson,
        expectedExecutionId: r.executionId,
        expectedWorkSlotId: r.workSlotId,
        expectedHeadSha: authorization.headSha,
        expectedReviewRevisionHash: authorization.reviewRevisionHash,
        assignedPaths: assignment.paths,
        source,
        history: input.history,
        scope,
      }))
    )
      return deny();
    // Bound waiting on database locks after the request-local SCM observation.
    // SCM remains transient and must be re-read at publication effect.
    const observedAt = input.clock.now().getTime();
    if (!Number.isFinite(observedAt)) return deny();
    const assignmentHash = snapshot.execution.assignmentManifestHash,
      planHash = snapshot.execution.planHash;
    return {
      observation,
      canonicalContext: manifest.relatedTargetContextCanonicalJson,
      internal: {
        guard: {
          lock: async (rawTx: unknown) => {
            const tx =
              rawTx as import("@prisma/client").Prisma.TransactionClient;
            const locked = await input.authority.lockV4CommandAuthority(
              tx,
              principal,
              authorization,
              github ? { github } : { gitlab: gitlab! },
            );
            if (!locked) return deny();
            try {
              await tx.$queryRaw`SELECT "activeExecutionId" FROM "ReviewExecutionStreamV2" WHERE "workspaceId"=${scope.workspaceId} AND "repositoryConnectionId"=${scope.repositoryConnectionId} AND "scmRepositoryIdentityId"=${scope.scmRepositoryIdentityId} AND "pullRequestNumber"=${scope.pullRequestNumber} FOR UPDATE`;
              await tx.$queryRaw`SELECT "executionId" FROM "ReviewExecutionV2" WHERE "executionId"=${r.executionId} FOR UPDATE`;
              await tx.$queryRaw`SELECT "workSlotId" FROM "ReviewExecutionWorkSlotV2" WHERE "executionId"=${r.executionId} AND "workSlotId"=${r.workSlotId} FOR UPDATE`;
              await tx.$queryRaw`SELECT "leaseId" FROM "ReviewInvocationLeaseV2" WHERE "leaseId"=${lease.leaseId} FOR UPDATE`;
              await tx.$queryRaw`SELECT "observationId" FROM "ReviewEvidenceObservation" WHERE "observationId"=${r.observationId} FOR SHARE`;
              await tx.$queryRaw`SELECT "producerReleaseId" FROM "ProducerRelease" WHERE "producerReleaseId"=${authorization.producerReleaseId} FOR SHARE`;
              return {
                validate: async (value: unknown) => {
                  if (value !== tx) return deny();
                  const stream = await tx.reviewExecutionStreamV2.findUnique({
                    where: {
                      workspaceId_repositoryConnectionId_scmRepositoryIdentityId_pullRequestNumber:
                        scope,
                    },
                  });
                  const execution = await tx.reviewExecutionV2.findUnique({
                    where: { executionId: r.executionId },
                  });
                  const slot = await tx.reviewExecutionWorkSlotV2.findUnique({
                    where: {
                      executionId_workSlotId: {
                        executionId: r.executionId,
                        workSlotId: r.workSlotId,
                      },
                    },
                  });
                  const sourceLease =
                    await tx.reviewInvocationLeaseV2.findUnique({
                      where: { leaseId: lease.leaseId },
                    });
                  const stored = await tx.reviewEvidenceObservation.findUnique({
                    where: { observationId: r.observationId },
                  });
                  const release = await tx.producerRelease.findUnique({
                    where: {
                      producerReleaseId: authorization.producerReleaseId,
                    },
                  });
                  const [sample] = await tx.$queryRaw<
                    readonly { now: Date }[]
                  >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
                  if (!sample) return deny();
                  const now = Math.max(
                    sample.now.getTime(),
                    input.clock.now().getTime(),
                  );
                  locked.assert(now);
                  const payload = stored
                    ? prepareReviewObservationPayload(
                        stored.payloadJson as never,
                      )
                    : null;
                  if (
                    !stream ||
                    !execution ||
                    !slot ||
                    !sourceLease ||
                    !stored ||
                    !release ||
                    !payload ||
                    release.state !== "registered" ||
                    !isRelatedTargetReleaseAttested(
                      release,
                      authorization,
                      r.vote,
                      qualifiedV2,
                    ) ||
                    release.schemaDigest !== authorization.schemaDigest ||
                    execution.authorizationId !==
                      authorization.authorizationId ||
                    execution.producerReleaseId !== release.producerReleaseId ||
                    execution.assignmentManifestHash !== assignmentHash ||
                    execution.planHash !== planHash ||
                    execution.reviewRevisionHash !==
                      authorization.reviewRevisionHash ||
                    execution.workspaceId !== scope.workspaceId ||
                    execution.repositoryConnectionId !==
                      scope.repositoryConnectionId ||
                    execution.scmRepositoryIdentityId !==
                      scope.scmRepositoryIdentityId ||
                    execution.pullRequestNumber !== scope.pullRequestNumber ||
                    execution.headSha !== authorization.headSha ||
                    execution.state !== "running" ||
                    execution.executionDeadlineAt.getTime() <= now ||
                    slot.taskKind !== "finding_discovery" ||
                    slot.providerKind !== expectedProvider ||
                    slot.providerVoteIdentityHash !== r.vote ||
                    execution.mutationEpoch !== authorization.mutationEpoch ||
                    stream.activeExecutionId !== execution.executionId ||
                    stream.lastAllocatedGeneration !== execution.generation ||
                    stream.currentHeadSha !== execution.headSha ||
                    stream.currentReviewRevisionHash !==
                      execution.reviewRevisionHash ||
                    sourceLease.executionId !== execution.executionId ||
                    sourceLease.workSlotId !== slot.workSlotId ||
                    sourceLease.executionGeneration !== execution.generation ||
                    sourceLease.authorizationId !==
                      authorization.authorizationId ||
                    sourceLease.producerReleaseId !==
                      authorization.producerReleaseId ||
                    sourceLease.mutationEpoch !== authorization.mutationEpoch ||
                    sourceLease.reviewRevisionHash !==
                      authorization.reviewRevisionHash ||
                    sourceLease.leaseCapabilityId !== lease.leaseCapabilityId ||
                    sourceLease.attemptId !== lease.attemptId ||
                    sourceLease.ownerIdHash !== lease.ownerIdHash ||
                    sourceLease.purpose !== "provider_execution" ||
                    sourceLease.fencingToken !== lease.fencingToken ||
                    sourceLease.preparedManifestCanonicalJson !==
                      lease.preparedManifestCanonicalJson ||
                    sourceLease.preparedManifestKey !==
                      lease.preparedManifestKey ||
                    sourceLease.providerInvocationKey !== r.invocationKey ||
                    sourceLease.providerVoteIdentityHash !== r.vote ||
                    stored.manifestVersion !== manifest.manifestVersion ||
                    stored.providerKind !== expectedProvider ||
                    stored.taskKindSet.length !== 1 ||
                    stored.taskKindSet[0] !== "finding_discovery" ||
                    stored.workspaceId !== scope.workspaceId ||
                    stored.repositoryConnectionId !==
                      scope.repositoryConnectionId ||
                    stored.scmRepositoryIdentityId !==
                      scope.scmRepositoryIdentityId ||
                    stored.pullRequestNumber !== scope.pullRequestNumber ||
                    stored.authorizationScopeHash !==
                      principal.token.scopeHash ||
                    stored.producerReleaseId !==
                      authorization.producerReleaseId ||
                    stored.selectedProtocolVersion !==
                      authorization.selectedProtocolVersion ||
                    stored.requestedModel !== manifest.requestedModel ||
                    stored.actualModel !== observation.actualModel ||
                    stored.transportAttemptCount !==
                      observation.transportAttemptCount ||
                    canonicalJson(stored.qualityFlagsJson as never) !==
                      canonicalJson(observation.qualityFlags) ||
                    stored.sourceHeadSha !== authorization.headSha ||
                    stored.sourceReviewRevisionHash !==
                      authorization.reviewRevisionHash ||
                    stored.sourcePlanHash !== planHash ||
                    stored.sourceRunId !== execution.sourceRunId ||
                    stored.sourceRunAttempt !== execution.sourceRunAttempt ||
                    stored.attemptId !== sourceLease.attemptId ||
                    stored.sourceExecutionId !== r.executionId ||
                    stored.sourceWorkSlotId !== r.workSlotId ||
                    stored.sourceAuthorizationId !==
                      authorization.authorizationId ||
                    stored.sourceLeaseId !== sourceLease.leaseId ||
                    stored.sourceFencingToken !== sourceLease.fencingToken ||
                    stored.manifestKey !== sourceLease.preparedManifestKey ||
                    stored.providerInvocationKey !== r.invocationKey ||
                    stored.providerVoteIdentityHash !== r.vote ||
                    stored.payloadHash !== r.payloadHash ||
                    stored.byteCount !== r.byteCount ||
                    stored.findingCount !== r.findingCount ||
                    hash(payload.canonicalBytes) !== r.payloadHash ||
                    payload.byteCount !== r.byteCount ||
                    payload.findingCount !== r.findingCount ||
                    stored.retainUntil.getTime() <= now ||
                    (acceptedReadbackOnly
                      ? slot.state !== "satisfied"
                      : !signed ||
                        sourceLease.resultReportUntil.getTime() <= now ||
                        signed.ownershipExpiresAt.getTime() <= now ||
                        signed.resultReportUntil.getTime() <= now) ||
                    now >= locked.authorization.maxExpiresAtMs ||
                    now >= observedAt + 30_000
                  )
                    return deny();
                  assertFreshRelatedTargetLeaseState({
                    slotState: slot.state,
                    activeLeaseId: slot.activeLeaseId,
                    acceptedObservationRefId: slot.acceptedObservationRefId,
                    expectedRefId: r.observationRefId,
                    leaseId: sourceLease.leaseId,
                    leaseState: sourceLease.state,
                    expiresAt: sourceLease.expiresAt,
                    now,
                  });
                  if (slot.state === "satisfied") {
                    const ref =
                      await tx.reviewExecutionObservationRefV2.findUnique({
                        where: { observationRefId: r.observationRefId },
                      });
                    if (
                      !ref ||
                      ref.executionId !== r.executionId ||
                      ref.workSlotId !== r.workSlotId ||
                      ref.observationId !== r.observationId ||
                      ref.sourceExecutionId !== r.executionId ||
                      ref.sourceLeaseId !== sourceLease.leaseId ||
                      ref.sourceFencingToken !== sourceLease.fencingToken ||
                      ref.providerInvocationKey !== r.invocationKey ||
                      ref.providerVoteIdentityHash !== r.vote ||
                      ref.payloadHash !== r.payloadHash ||
                      ref.byteCount !== r.byteCount ||
                      ref.findingCount !== r.findingCount ||
                      ref.attachmentKind !== "fresh_lease"
                    )
                      return deny();
                  }
                },
                close: () => locked.close(),
              };
            } catch (error) {
              locked.close();
              throw error;
            }
          },
        },
      },
    };
  };
}

/** Evaluated only on rows re-read under the attachment transaction locks. */
export function assertFreshRelatedTargetLeaseState(
  input: Readonly<{
    slotState: string;
    activeLeaseId: string | null;
    acceptedObservationRefId: string | null;
    expectedRefId: string;
    leaseId: string;
    leaseState: string;
    expiresAt: Date;
    now: number;
  }>,
): void {
  if (
    input.slotState === "leased" &&
    input.activeLeaseId === input.leaseId &&
    input.acceptedObservationRefId === null &&
    input.leaseState === "active" &&
    input.expiresAt.getTime() > input.now
  )
    return;
  if (
    input.slotState === "satisfied" &&
    input.activeLeaseId === null &&
    input.acceptedObservationRefId === input.expectedRefId &&
    input.leaseState === "released"
  )
    return;
  throw new Error("related_target_attachment_unavailable");
}
