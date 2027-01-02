import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { createHash, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { PrismaReviewExecutionStore } from "@reviewrouter/features-review-executions/composition";
import {
  ReviewInvocationLeaseAcquireStatus,
  ReviewInvocationLeasePurpose,
} from "@reviewrouter/features-review-executions";
import {
  PrismaReviewRunAuthorizationRepository,
  PrismaReviewSafetyQueryRepository,
  type PrismaLockedReviewRunPrincipalReader,
} from "@reviewrouter/features-review-run-control/composition";
import {
  canonicalJson,
  parseReviewRunRuntimeSnapshotV7,
  parseReviewRunRuntimeSnapshotV6,
  ReviewSafetyDecisionKind,
  ReviewTaskKind,
  ReviewProviderKind,
  ResolveReviewSafetyPolicy,
  type ClockPort,
  type Sha256DigestPort,
} from "@reviewrouter/features-review-run-control";
import {
  parseReviewFindingPairLeaseManifestV1,
  reviewFindingPairLeaseManifestV1Preimage,
} from "@reviewrouter/shared";
import type { ReviewActionV2ExecutionEvidenceCapabilityAdapter } from "./review-action-v2-execution-evidence-capabilities";
import type { createReviewRunGatewayAuthority } from "./review-run-gateway-authority";
import { readGitLabRuntimeTarget } from "./gitlab/gitlab-runtime-config-target";
import { validateFindingPairLeaseManifestWithinTransaction } from "./review-finding-pair-lease-manifest";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const denied = () => {
  throw new Error("staged_pair_lease_denied");
};

/** The execution/scope locks fence the ordinary attachment writer. A pair
 * attempt is not leased while any discovery is pending, failed, or lacks its
 * accepted persisted evidence. This is deliberately staged fail-closed: it
 * does not yet support legitimate optional/fallback failures or skips. It is
 * a phase gate, not pair provenance or complete fallback semantics. */
async function assertDiscoveryAccepted(
  tx: Prisma.TransactionClient,
  executionId: string,
  scope: Readonly<{
    workspaceId: string;
    repositoryConnectionId: string;
    scmRepositoryIdentityId: string;
    pullRequestNumber: number;
  }>,
) {
  const slots = await tx.reviewExecutionWorkSlotV2.findMany({
    where: { executionId, taskKind: "finding_discovery" },
  });
  if (
    slots.length === 0 ||
    slots.some(
      (slot) =>
        slot.state !== "satisfied" ||
        slot.activeLeaseId !== null ||
        !slot.acceptedObservationRefId,
    )
  )
    throw new Error("staged_pair_discovery_incomplete");
  for (const slot of slots) {
    const ref = await tx.reviewExecutionObservationRefV2.findUnique({
      where: { observationRefId: slot.acceptedObservationRefId! },
    });
    if (
      !ref ||
      ref.executionId !== executionId ||
      ref.workSlotId !== slot.workSlotId ||
      ref.providerVoteIdentityHash !== slot.providerVoteIdentityHash
    )
      throw new Error("staged_pair_discovery_incomplete");
    const observation = await tx.reviewEvidenceObservation.findUnique({
      where: { observationId: ref.observationId },
    });
    if (
      !observation ||
      observation.manifestVersion === 2 ||
      observation.workspaceId !== scope.workspaceId ||
      observation.repositoryConnectionId !== scope.repositoryConnectionId ||
      observation.scmRepositoryIdentityId !== scope.scmRepositoryIdentityId ||
      observation.pullRequestNumber !== scope.pullRequestNumber ||
      observation.sourceExecutionId !== ref.sourceExecutionId ||
      (ref.sourceLeaseId !== null &&
        observation.sourceLeaseId !== ref.sourceLeaseId) ||
      (ref.sourceFencingToken !== null &&
        observation.sourceFencingToken !== ref.sourceFencingToken) ||
      observation.providerKind !== slot.providerKind ||
      observation.providerVoteIdentityHash !== ref.providerVoteIdentityHash ||
      observation.providerInvocationKey !== ref.providerInvocationKey ||
      observation.payloadHash !== ref.payloadHash ||
      observation.byteCount !== ref.byteCount ||
      observation.findingCount !== ref.findingCount ||
      !observation.taskKindSet.includes("finding_discovery")
    )
      throw new Error("staged_pair_discovery_incomplete");
  }
}

/** Private staging only: it is not mounted to HTTP and must not be enabled for
 * public run issuance. Every effectful downstream operation must revalidate. */
export function createStagedFindingPairLease(
  input: Readonly<{
    enabled: boolean;
    prisma: PrismaClient;
    principalReader: PrismaLockedReviewRunPrincipalReader;
    authority: ReturnType<typeof createReviewRunGatewayAuthority>;
    executionStore: PrismaReviewExecutionStore;
    capabilities: ReviewActionV2ExecutionEvidenceCapabilityAdapter;
    clock: ClockPort;
    digest: Sha256DigestPort;
    env: Readonly<Record<string, string | undefined>>;
  }>,
) {
  return async (
    request: Readonly<{
      bearer: string;
      manifest: unknown;
      requestId: string;
      ownerIdHash: string;
    }>,
  ) => {
    if (!input.enabled) return denied();
    const manifest = parseReviewFindingPairLeaseManifestV1(request.manifest);
    const bearer = request.bearer;
    const requestId = request.requestId;
    const ownerIdHash = request.ownerIdHash;
    if (
      typeof bearer !== "string" ||
      !/^[A-Za-z0-9._~-]{1,16384}$/.test(bearer) ||
      typeof requestId !== "string" ||
      !/^[A-Za-z0-9._:-]{1,160}$/.test(requestId) ||
      typeof ownerIdHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(ownerIdHash)
    )
      return denied();
    const principal = await input.principalReader.preflight(bearer);
    if (principal.token.authorizationId !== manifest.authorizationId)
      return denied();
    const authorization = await new PrismaReviewRunAuthorizationRepository(
      input.prisma,
    ).findReviewRunAuthorizationById(manifest.authorizationId);
    if (!authorization?.runtimeSnapshotCanonicalJson) return denied();
    const v7 = parseReviewRunRuntimeSnapshotV7(
      authorization.runtimeSnapshotCanonicalJson,
    );
    const v6 = parseReviewRunRuntimeSnapshotV6(v7.baseSnapshotCanonicalJson);
    if (
      !v6.pairCapability ||
      !Object.values(ReviewProviderKind).includes(
        v6.pairCapability.providerKind as ReviewProviderKind,
      )
    )
      return denied();
    const identity = await input.prisma.scmRepositoryIdentity.findUnique({
      where: { scmRepositoryIdentityId: authorization.scmRepositoryIdentityId },
    });
    const github = scmProviderCapability(
      identity?.provider,
      "relatedTargetCheckoutSource",
    )
      ? await input.authority.readCheckoutTarget(input.prisma, authorization)
      : null;
    const gitlab = scmProviderCapability(
      identity?.provider,
      "relatedTargetRuntimeSource",
    )
      ? await readGitLabRuntimeTarget(input.prisma, authorization, input.env)
      : null;
    if ((!github && !gitlab) || (github && gitlab)) return denied();
    const preparedIdentity = await input.capabilities.prepareIdentity();
    const result = await input.prisma.$transaction(
      async (tx) => {
        const locked = await input.authority.lockStagedV7CommandAuthority(
          tx,
          principal,
          authorization,
          github ? { github } : { gitlab: gitlab! },
        );
        if (!locked) return denied();
        try {
          const scope = {
            workspaceId: authorization.workspaceId,
            repositoryConnectionId: authorization.repositoryConnectionId,
            scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
            pullRequestNumber: authorization.pullRequestNumber,
          };
          const bound = await validateFindingPairLeaseManifestWithinTransaction(
            tx,
            manifest,
            { lockStreamForLease: true },
          );
          await assertDiscoveryAccepted(tx, manifest.executionId, scope);
          const safetyQueries = new PrismaReviewSafetyQueryRepository({
            reviewSafetyPolicy: tx.reviewSafetyPolicy,
            reviewSafetyPolicySelector: tx.reviewSafetyPolicySelector,
            reviewSafetyEmergencyControl: tx.reviewSafetyEmergencyControl,
          });
          const safety = await new ResolveReviewSafetyPolicy({
            clock: input.clock,
            digest: input.digest,
            policyQueries: safetyQueries,
            emergencyQueries: safetyQueries,
          }).resolveReviewSafetyPolicy({
            decisionKind: ReviewSafetyDecisionKind.InvocationLeaseAdmission,
            target: {
              ...scope,
              providerTasks: [
                {
                  providerKind: v6.pairCapability!
                    .providerKind as ReviewProviderKind,
                  taskKind: ReviewTaskKind.FindingPairVerification,
                },
              ],
            },
          });
          if (!safety.effectAllowed) return denied();
          const profile = await tx.reviewProtocolLimitsV2.findUnique({
            where: {
              protocolLimitsProfileId: authorization.protocolLimitsProfileId,
            },
          });
          const execution = await tx.reviewExecutionV2.findUnique({
            where: { executionId: manifest.executionId },
          });
          const [sample] = await tx.$queryRaw<
            readonly { now: Date }[]
          >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
          if (!profile || !execution || !sample) return denied();
          const now = new Date(
            Math.max(sample.now.getTime(), input.clock.now().getTime()),
          );
          locked.assert(now.getTime());
          const notAfter = new Date(
            Math.min(
              locked.authorization.expiresAtMs,
              locked.authorization.maxExpiresAtMs,
              principal.token.expiresAtMs,
              execution.executionDeadlineAt.getTime(),
            ),
          );
          if (notAfter <= now) return denied();
          const limits = {
            profileId: profile.protocolLimitsProfileId,
            maxWorkSlots: profile.maxWorkSlots,
            maxAttemptBudget: profile.maxAttemptsPerSlot,
            maxProjectionBytes: profile.maxProjectionBytes,
            maxFindingCount: profile.maxProjectionFindings,
            maxLeaseDurationMs: profile.maxLeaseDurationMs,
            maxResultReportDurationMs: profile.maxResultReportDurationMs,
          };
          const acquired =
            await input.executionStore.acquireStagedPairLeaseWithinTransaction(
              tx,
              {
                scope,
                executionId: manifest.executionId,
                workSlotId: manifest.workSlotId,
                purpose: ReviewInvocationLeasePurpose.ProviderExecution,
                providerInvocationKey: bound.providerInvocationKey,
                preparedManifestCanonicalJson:
                  reviewFindingPairLeaseManifestV1Preimage(manifest).split(
                    "\0",
                    2,
                  )[1]!,
                preparedManifestKey: bound.manifestKey,
                providerVoteIdentityHash: manifest.providerVoteIdentityHash,
                leaseId: `lease-${randomUUID()}`,
                attemptId: `attempt-${randomUUID()}`,
                sourceObservationId: null,
                acquireRequestIdHash: digest(requestId),
                acquireRequestHash: digest(
                  canonicalJson({
                    manifestKey: bound.manifestKey,
                    ownerIdHash,
                  }),
                ),
                ownerIdHash,
                leaseCapabilityId: preparedIdentity.capabilityId,
                capabilitySigningKeyId: preparedIdentity.signingKeyId,
                leaseSafetyDecisionHash: safety.safetyDecisionHash,
                now,
                expiresAt: new Date(
                  Math.min(
                    notAfter.getTime(),
                    now.getTime() +
                      Math.min(profile.maxLeaseDurationMs, 60_000),
                  ),
                ),
                resultReportUntil: new Date(
                  Math.min(
                    notAfter.getTime(),
                    now.getTime() + profile.maxResultReportDurationMs,
                  ),
                ),
                notAfter,
                retainUntil: execution.retainUntil,
                limits,
              },
            );
          const lease = acquired.lease;
          if (
            acquired.status !== ReviewInvocationLeaseAcquireStatus.Acquired &&
            acquired.status !== ReviewInvocationLeaseAcquireStatus.Restored
          )
            return denied();
          if (
            !lease ||
            lease.executionId !== manifest.executionId ||
            lease.workSlotId !== manifest.workSlotId ||
            lease.providerInvocationKey !== bound.providerInvocationKey ||
            lease.preparedManifestKey !== bound.manifestKey ||
            lease.attemptOrdinal !== 1 ||
            lease.ownerIdHash !== ownerIdHash ||
            lease.authorizationId !== authorization.authorizationId
          )
            return denied();
          // A restored acknowledgement bypasses the store's acquisition
          // branch. Lock and re-read its exact live lease and slot independently.
          await tx.$queryRaw`SELECT "leaseId" FROM "ReviewInvocationLeaseV2" WHERE "leaseId" = ${lease.leaseId} FOR SHARE`;
          const currentLease = await tx.reviewInvocationLeaseV2.findUnique({
            where: { leaseId: lease.leaseId },
          });
          const row = await tx.reviewExecutionWorkSlotV2.findUnique({
            where: {
              executionId_workSlotId: {
                executionId: manifest.executionId,
                workSlotId: manifest.workSlotId,
              },
            },
          });
          const [final] = await tx.$queryRaw<
            readonly { now: Date }[]
          >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
          if (!final) return denied();
          const finalNow = Math.max(
            final.now.getTime(),
            input.clock.now().getTime(),
          );
          locked.assert(finalNow);
          if (
            finalNow >= locked.authorization.maxExpiresAtMs ||
            finalNow >= execution.executionDeadlineAt.getTime() ||
            finalNow >= lease.expiresAt.getTime() ||
            row?.state !== "leased" ||
            row.activeLeaseId !== lease.leaseId ||
            !currentLease ||
            currentLease.state !== "active" ||
            currentLease.workspaceId !== scope.workspaceId ||
            currentLease.repositoryConnectionId !==
              scope.repositoryConnectionId ||
            currentLease.scmRepositoryIdentityId !==
              scope.scmRepositoryIdentityId ||
            currentLease.pullRequestNumber !== scope.pullRequestNumber ||
            currentLease.purpose !== "provider_execution" ||
            currentLease.executionId !== execution.executionId ||
            currentLease.executionGeneration !== execution.generation ||
            currentLease.workSlotId !== manifest.workSlotId ||
            currentLease.authorizationId !== authorization.authorizationId ||
            currentLease.producerReleaseId !==
              authorization.producerReleaseId ||
            currentLease.mutationEpoch !== authorization.mutationEpoch ||
            currentLease.reviewRevisionHash !==
              authorization.reviewRevisionHash ||
            currentLease.providerInvocationKey !==
              bound.providerInvocationKey ||
            currentLease.providerVoteIdentityHash !==
              manifest.providerVoteIdentityHash ||
            currentLease.preparedManifestKey !== bound.manifestKey ||
            currentLease.preparedManifestCanonicalJson !==
              lease.preparedManifestCanonicalJson ||
            currentLease.acquireRequestIdHash !== digest(requestId) ||
            currentLease.ownerIdHash !== ownerIdHash ||
            currentLease.attemptOrdinal !== 1 ||
            currentLease.fencingToken !== lease.fencingToken ||
            currentLease.leaseCapabilityId !== lease.leaseCapabilityId ||
            currentLease.expiresAt.getTime() <= finalNow
          )
            return denied();
          return { status: acquired.status, lease };
        } finally {
          locked.close();
        }
      },
      { isolationLevel: "ReadCommitted" },
    );
    const leaseCapability = await input.capabilities.issueLease(
      result.lease,
      principal.token.scopeHash,
    );
    return Object.freeze({ ...result, leaseCapability });
  };
}
