import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { isRelatedTargetReleaseAttested } from "./review-related-target-release-proof";
import type { QualifiedRelatedTargetCapabilitiesV2 } from "./review-related-target-capability";
import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import {
  buildProviderInvocationIdentity,
  normalizeProviderInvocationManifest,
  serializeProviderInvocationManifestCanonicalWireJson,
  type ReviewExecutionAttemptFacts,
} from "@reviewrouter/features-review-evidence";
import {
  PrismaReviewRunAuthorizationRepository,
  type PrismaLockedReviewRunPrincipalReader,
} from "@reviewrouter/features-review-run-control/composition";
import {
  canonicalJson,
  type ClockPort,
} from "@reviewrouter/features-review-run-control";
import { PrismaReviewExecutionStore } from "@reviewrouter/features-review-executions/composition";
import type { ReviewActionV2DigestPort } from "./review-action-v2-execution-evidence-dependencies";
import { validatePreparedManifest } from "./review-action-v2-execution-evidence-authority";
import { reviewActionV2PublishedSchemaDigest } from "@reviewrouter/protocol-review-action-v2";
import type { ReviewActionV2ExecutionEvidenceCapabilityAdapter } from "./review-action-v2-execution-evidence-capabilities";
import type { createReviewRunGatewayAuthority } from "./review-run-gateway-authority";
import { readGitLabRuntimeTarget } from "./gitlab/gitlab-runtime-config-target";
import {
  parseRelatedTargetContextV1,
  relatedTargetContextHashV1,
} from "./review-action-v2-related-target-context";

/** Private default-off gate for inert evidence; never an attachment or publication permit. */
export function createRelatedTargetEvidenceGuard(
  input: Readonly<{
    enabled: boolean;
    prisma: PrismaClient;
    principalReader: PrismaLockedReviewRunPrincipalReader;
    authority: ReturnType<typeof createReviewRunGatewayAuthority>;
    capabilities: ReviewActionV2ExecutionEvidenceCapabilityAdapter;
    clock: ClockPort;
    digest: ReviewActionV2DigestPort;
    executionStore: PrismaReviewExecutionStore;
    env: Readonly<Record<string, string | undefined>>;
    qualifiedV2?: QualifiedRelatedTargetCapabilitiesV2;
  }>,
) {
  const qualifiedV2 = input.qualifiedV2
    ? Object.freeze({ ...input.qualifiedV2 })
    : undefined;
  return async (
    raw: Readonly<{
      bearer: string;
      leaseCapability: string;
      contextHash: string;
      facts: Pick<
        ReviewExecutionAttemptFacts,
        | "sourceAuthorizationId"
        | "sourceExecutionId"
        | "sourceWorkSlotId"
        | "sourceLeaseId"
        | "sourceFencingToken"
        | "attemptId"
        | "leaseCapabilityId"
        | "ownerIdHash"
        | "manifestKey"
        | "providerInvocationKey"
        | "providerVoteIdentityHash"
        | "producerReleaseId"
        | "manifest"
      >;
    }>,
  ): Promise<boolean> => {
    if (!input.enabled) return false;
    try {
      // Detached primitives are captured before I/O. Never log claim text.
      const r = Object.freeze({
        bearer: raw.bearer,
        leaseCapability: raw.leaseCapability,
        contextHash: raw.contextHash,
        authorizationId: raw.facts.sourceAuthorizationId,
        executionId: raw.facts.sourceExecutionId,
        workSlotId: raw.facts.sourceWorkSlotId,
        leaseId: raw.facts.sourceLeaseId,
        fence: raw.facts.sourceFencingToken,
        attemptId: raw.facts.attemptId,
        capabilityId: raw.facts.leaseCapabilityId,
        ownerIdHash: raw.facts.ownerIdHash,
        manifestKey: raw.facts.manifestKey,
        invocationKey: raw.facts.providerInvocationKey,
        vote: raw.facts.providerVoteIdentityHash,
        producerReleaseId: raw.facts.producerReleaseId,
        manifestJson: serializeProviderInvocationManifestCanonicalWireJson(
          raw.facts.manifest,
        ),
      });
      const manifest = normalizeProviderInvocationManifest(
        JSON.parse(r.manifestJson),
      );
      if (
        (manifest.manifestVersion !== 2 && manifest.manifestVersion !== 3) ||
        !manifest.relatedTargetContextCanonicalJson ||
        relatedTargetContextHashV1(
          manifest.relatedTargetContextCanonicalJson,
        ) !== r.contextHash
      )
        return false;
      const context = parseRelatedTargetContextV1(
        manifest.relatedTargetContextCanonicalJson,
      );
      if (
        manifest.lifecycleTargetSetHash !==
          createHash("sha256")
            .update(canonicalJson(context.targets))
            .digest("hex") ||
        manifest.liveLifecycleStateHash !== context.lifecycleStateHash
      )
        return false;
      const identity = await buildProviderInvocationIdentity(
        {
          digest: async (bytes) =>
            createHash("sha256").update(bytes).digest("hex"),
        },
        { manifest, providerVoteIdentityHash: r.vote },
      );
      if (
        identity.manifestKey !== r.manifestKey ||
        identity.providerInvocationKey !== r.invocationKey
      )
        return false;
      const principal = await input.principalReader.preflight(r.bearer);
      const signed = await input.capabilities.verifyLease(
        r.leaseCapability,
        input.clock.now(),
      );
      const auth = await new PrismaReviewRunAuthorizationRepository(
        input.prisma,
      ).findReviewRunAuthorizationById(principal.token.authorizationId);
      if (
        !auth ||
        auth.authorizationId !== r.authorizationId ||
        auth.schemaDigest !== reviewActionV2PublishedSchemaDigest ||
        auth.producerReleaseId !== r.producerReleaseId ||
        manifest.producerReleaseId !== auth.producerReleaseId ||
        manifest.scopeHash !== principal.token.scopeHash ||
        manifest.selectedProtocolVersion !== auth.selectedProtocolVersion ||
        context.reviewedHeadSha !== auth.headSha ||
        context.reviewRevisionHash !== auth.reviewRevisionHash ||
        signed.authorizationId !== auth.authorizationId ||
        signed.scopeHash !== principal.token.scopeHash ||
        signed.executionId !== r.executionId ||
        signed.workSlotId !== r.workSlotId ||
        signed.leaseId !== r.leaseId ||
        signed.capabilityId !== r.capabilityId ||
        signed.ownerIdHash !== r.ownerIdHash ||
        signed.attemptId !== r.attemptId ||
        signed.providerInvocationKey !== r.invocationKey ||
        signed.purpose !== "provider_execution" ||
        signed.mutationEpoch !== auth.mutationEpoch ||
        signed.reviewRevisionHash !== auth.reviewRevisionHash
      )
        return false;
      const snapshot = await input.executionStore.findExecution(r.executionId);
      const snapshotSlot = snapshot?.execution.workSlots.find(
        (slot) => slot.workSlotId === r.workSlotId,
      );
      if (
        !snapshot ||
        !snapshotSlot ||
        !snapshot.execution.assignmentManifestCanonicalJson ||
        !snapshot.execution.assignmentManifestHash
      )
        return false;
      await validatePreparedManifest(
        {
          manifestCanonicalJson: r.manifestJson,
          manifestKey: r.manifestKey,
          providerInvocationKey: r.invocationKey,
          providerVoteIdentityHash: r.vote,
        },
        auth,
        snapshotSlot,
        { digest: input.digest },
        snapshot.execution.assignmentManifestCanonicalJson,
        true,
      );
      const expectedAssignmentHash = snapshot.execution.assignmentManifestHash;
      const expectedPlanHash = snapshot.execution.planHash;
      const scm = await input.prisma.scmRepositoryIdentity.findUnique({
        where: { scmRepositoryIdentityId: auth.scmRepositoryIdentityId },
      });
      const github = scmProviderCapability(
        scm?.provider,
        "relatedTargetCheckoutSource",
      )
        ? await input.authority.readCheckoutTarget(input.prisma, auth)
        : null;
      const gitlab = scmProviderCapability(
        scm?.provider,
        "relatedTargetRuntimeSource",
      )
        ? await readGitLabRuntimeTarget(input.prisma, auth, input.env)
        : null;
      if ((!github && !gitlab) || (github && gitlab)) return false;
      return await input.prisma.$transaction(
        async (tx) => {
          const locked = await input.authority.lockV4CommandAuthority(
            tx,
            principal,
            auth,
            github ? { github } : { gitlab: gitlab! },
          );
          if (!locked) return false;
          try {
            const scope = {
              workspaceId: auth.workspaceId,
              repositoryConnectionId: auth.repositoryConnectionId,
              scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
              pullRequestNumber: auth.pullRequestNumber,
            };
            await tx.$queryRaw`SELECT "activeExecutionId" FROM "ReviewExecutionStreamV2" WHERE "workspaceId"=${scope.workspaceId} AND "repositoryConnectionId"=${scope.repositoryConnectionId} AND "scmRepositoryIdentityId"=${scope.scmRepositoryIdentityId} AND "pullRequestNumber"=${scope.pullRequestNumber} FOR SHARE`;
            await tx.$queryRaw`SELECT "executionId" FROM "ReviewExecutionV2" WHERE "executionId"=${r.executionId} FOR SHARE`;
            await tx.$queryRaw`SELECT "workSlotId" FROM "ReviewExecutionWorkSlotV2" WHERE "executionId"=${r.executionId} AND "workSlotId"=${r.workSlotId} FOR SHARE`;
            await tx.$queryRaw`SELECT "leaseId" FROM "ReviewInvocationLeaseV2" WHERE "leaseId"=${r.leaseId} FOR SHARE`;
            await tx.$queryRaw`SELECT "producerReleaseId" FROM "ProducerRelease" WHERE "producerReleaseId"=${r.producerReleaseId} FOR SHARE`;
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
            const lease = await tx.reviewInvocationLeaseV2.findUnique({
              where: { leaseId: r.leaseId },
            });
            const release = await tx.producerRelease.findUnique({
              where: { producerReleaseId: r.producerReleaseId },
            });
            const [sample] = await tx.$queryRaw<
              readonly { now: Date }[]
            >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
            if (!sample) return false;
            const now = Math.max(
              sample.now.getTime(),
              input.clock.now().getTime(),
            );
            locked.assert(now);
            return (
              !!stream &&
              !!execution &&
              !!slot &&
              !!lease &&
              !!release &&
              release.state === "registered" &&
              isRelatedTargetReleaseAttested(
                release,
                auth,
                r.vote,
                qualifiedV2,
              ) &&
              stream.activeExecutionId === execution.executionId &&
              stream.lastAllocatedGeneration === execution.generation &&
              stream.currentHeadSha === execution.headSha &&
              stream.currentReviewRevisionHash ===
                execution.reviewRevisionHash &&
              release.schemaDigest === auth.schemaDigest &&
              execution.authorizationId === auth.authorizationId &&
              execution.producerReleaseId === release.producerReleaseId &&
              execution.workspaceId === auth.workspaceId &&
              execution.repositoryConnectionId ===
                auth.repositoryConnectionId &&
              execution.scmRepositoryIdentityId ===
                auth.scmRepositoryIdentityId &&
              execution.pullRequestNumber === auth.pullRequestNumber &&
              execution.assignmentManifestHash === expectedAssignmentHash &&
              execution.planHash === expectedPlanHash &&
              execution.headSha === auth.headSha &&
              execution.reviewRevisionHash === auth.reviewRevisionHash &&
              execution.mutationEpoch === auth.mutationEpoch &&
              slot.taskKind === "finding_discovery" &&
              slot.providerKind === manifest.providerKind &&
              slot.providerVoteIdentityHash === r.vote &&
              auth.providerVoteLanes.some(
                (lane) =>
                  lane.providerVoteIdentityHash === r.vote &&
                  lane.providerKind === manifest.providerKind,
              ) &&
              lease.executionId === execution.executionId &&
              lease.executionGeneration === execution.generation &&
              lease.workSlotId === slot.workSlotId &&
              lease.authorizationId === auth.authorizationId &&
              lease.producerReleaseId === release.producerReleaseId &&
              lease.mutationEpoch === auth.mutationEpoch &&
              lease.reviewRevisionHash === auth.reviewRevisionHash &&
              lease.leaseCapabilityId === r.capabilityId &&
              lease.attemptId === r.attemptId &&
              lease.ownerIdHash === r.ownerIdHash &&
              lease.fencingToken.toString() === r.fence &&
              lease.purpose === "provider_execution" &&
              lease.providerInvocationKey === r.invocationKey &&
              lease.providerVoteIdentityHash === r.vote &&
              lease.preparedManifestKey === r.manifestKey &&
              lease.preparedManifestCanonicalJson === r.manifestJson &&
              ["active", "released", "expired"].includes(lease.state) &&
              lease.resultReportUntil.getTime() > now &&
              signed.resultReportUntil.getTime() > now &&
              now < locked.authorization.maxExpiresAtMs
            );
          } finally {
            locked.close();
          }
        },
        { isolationLevel: "ReadCommitted" },
      );
    } catch {
      return false;
    }
  };
}
