import { Prisma, type PrismaClient } from "@prisma/client";
import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";
import {
  findingPairCanonicalJson,
  parseFindingPairCommitment,
  type FindingPairCommitmentV1,
} from "../../domain/review-finding-pair-commitment";
import {
  assertFindingPairSourceBindings,
  findingPairCommitmentHash,
} from "../finding-pair-digest";
import type { ReviewRunAuthorization } from "../../domain/review-run-authorization";
import { reviewRunAuthorizationToDomain } from "./prisma-review-run-control-mappers";

/** These authority values must come from verified tokens, never a request body. */
export type FindingPairCommitmentAuthority = Readonly<{
  authorizationId: string;
  workspaceId: string;
  repositoryConnectionId: string;
  leaseId: string;
  leaseCapabilityId: string;
  ownerIdHash: string;
  fencingToken: bigint;
}>;
type Saved = Readonly<{
  commitment: FindingPairCommitmentV1;
  commitmentHash: string;
}>;
type Dependencies = Readonly<{
  lockSelection(
    tx: Prisma.TransactionClient,
    authorization: ReviewRunAuthorization,
  ): Promise<boolean>;
  /** Mandatory: structurally validate the frozen manifest and recompute both
   * manifest and complete slot-plan hashes from the locked database rows. */
  validateFrozenPlan(
    execution: Prisma.ReviewExecutionV2GetPayload<Record<string, never>>,
    slots: readonly Prisma.ReviewExecutionWorkSlotV2GetPayload<
      Record<string, never>
    >[],
  ): boolean;
  /** Mandatory separate comparison to the original attested release and
   * frozen capability. This runs while the transaction holds its fences. */
  validateFrozenCapability(
    auth: Prisma.ReviewRunAuthorizationGetPayload<Record<string, never>>,
    release: Prisma.ProducerReleaseGetPayload<Record<string, never>>,
    execution: Prisma.ReviewExecutionV2GetPayload<Record<string, never>>,
    slots: readonly Prisma.ReviewExecutionWorkSlotV2GetPayload<Record<string, never>>[],
  ): boolean;
}>;
function fail(): never {
  throw new Error("finding_pair_commitment_denied");
}
function row(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Internal only: this adapter does not authenticate requests or grant dispatch. */
export class PrismaReviewFindingPairCommitmentRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly dependencies: Dependencies,
  ) {}

  async commit(
    authority: FindingPairCommitmentAuthority,
    raw: unknown,
  ): Promise<Saved & { status: "created" | "restored" }> {
    const commitment = parseFindingPairCommitment(raw);
    const commitmentHash = findingPairCommitmentHash(commitment);
    const canonical = findingPairCanonicalJson(commitment);
    return this.prisma.$transaction(async (tx) => {
      await acquireCurrentScopeGuards(tx, [
        {
          scope: "repository",
          mode: "shared",
          workspaceId: authority.workspaceId,
          repositoryId: authority.repositoryConnectionId,
        },
      ]);
      const first = await tx.reviewRunAuthorization.findUnique({
        where: { authorizationId: authority.authorizationId },
      });
      if (
        !first ||
        !(await this.dependencies.lockSelection(
          tx,
          reviewRunAuthorizationToDomain(first),
        ))
      )
        fail();
      await tx.$queryRaw`SELECT "authorizationId" FROM "ReviewRunAuthorization" WHERE "authorizationId" = ${authority.authorizationId} FOR UPDATE`;
      const auth = await tx.reviewRunAuthorization.findUnique({
        where: { authorizationId: authority.authorizationId },
      });
      if (
        !auth ||
        auth.workspaceId !== authority.workspaceId ||
        auth.repositoryConnectionId !== authority.repositoryConnectionId
      )
        fail();
      await tx.$queryRaw`SELECT "activeExecutionId" FROM "ReviewExecutionStreamV2" WHERE "workspaceId" = ${auth.workspaceId} AND "repositoryConnectionId" = ${auth.repositoryConnectionId} AND "scmRepositoryIdentityId" = ${auth.scmRepositoryIdentityId} AND "pullRequestNumber" = ${auth.pullRequestNumber} FOR SHARE`;
      await tx.$queryRaw`SELECT "executionId" FROM "ReviewExecutionV2" WHERE "executionId" = ${commitment.executionId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "leaseId" FROM "ReviewInvocationLeaseV2" WHERE "leaseId" = ${authority.leaseId} FOR SHARE`;
      const execution = await tx.reviewExecutionV2.findUnique({
        where: { executionId: commitment.executionId },
      });
      const stream = await tx.reviewExecutionStreamV2.findUnique({
        where: {
          workspaceId_repositoryConnectionId_scmRepositoryIdentityId_pullRequestNumber:
            {
              workspaceId: auth.workspaceId,
              repositoryConnectionId: auth.repositoryConnectionId,
              scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
              pullRequestNumber: auth.pullRequestNumber,
            },
        },
      });
      const lease = await tx.reviewInvocationLeaseV2.findUnique({
        where: { leaseId: authority.leaseId },
      });
      const slot = await tx.reviewExecutionWorkSlotV2.findUnique({
        where: {
          executionId_workSlotId: {
            executionId: commitment.executionId,
            workSlotId: commitment.workSlotId,
          },
        },
      });
      const release = await tx.producerRelease.findUnique({
        where: { producerReleaseId: auth.producerReleaseId },
      });
      const mutation = await tx.reviewMutationAuthority.findUnique({
        where: {
          scmRepositoryIdentityId_laneKind: {
            scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
            laneKind: "hosted_reviewrouter_app",
          },
        },
      });
      const clock = await tx.$queryRaw<
        readonly { now: Date }[]
      >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
      const now = clock[0]?.now;
      if (
        !now ||
        auth.state !== "active" ||
        auth.expiresAt <= now ||
        auth.maxExpiresAt <= now ||
        !execution ||
        !stream ||
        !lease ||
        !slot ||
        !release ||
        release.state !== "registered" ||
        !mutation ||
        mutation.mode !== "v2_active" ||
        mutation.epoch !== auth.mutationEpoch ||
        execution.authorizationId !== auth.authorizationId ||
        execution.producerReleaseId !== auth.producerReleaseId ||
        execution.mutationEpoch !== auth.mutationEpoch ||
        execution.executionDeadlineAt <= now ||
        !["planned", "running"].includes(execution.state) ||
        stream.activeExecutionId !== execution.executionId ||
        stream.lastAllocatedGeneration !== execution.generation ||
        stream.currentHeadSha !== auth.headSha ||
        stream.currentReviewRevisionHash !== auth.reviewRevisionHash ||
        execution.workspaceId !== auth.workspaceId ||
        execution.repositoryConnectionId !== auth.repositoryConnectionId ||
        execution.scmRepositoryIdentityId !== auth.scmRepositoryIdentityId ||
        execution.pullRequestNumber !== auth.pullRequestNumber ||
        execution.headSha !== auth.headSha ||
        execution.reviewRevisionHash !== auth.reviewRevisionHash ||
        execution.planHash !== commitment.staticPlanHash ||
        lease.leaseCapabilityId !== authority.leaseCapabilityId ||
        lease.ownerIdHash !== authority.ownerIdHash ||
        lease.fencingToken !== authority.fencingToken ||
        lease.executionId !== execution.executionId ||
        lease.executionGeneration !== execution.generation ||
        lease.authorizationId !== auth.authorizationId ||
        lease.producerReleaseId !== auth.producerReleaseId ||
        lease.workspaceId !== auth.workspaceId ||
        lease.repositoryConnectionId !== auth.repositoryConnectionId ||
        lease.scmRepositoryIdentityId !== auth.scmRepositoryIdentityId ||
        lease.pullRequestNumber !== auth.pullRequestNumber ||
        lease.reviewRevisionHash !== auth.reviewRevisionHash ||
        lease.mutationEpoch !== auth.mutationEpoch ||
        lease.workSlotId !== slot.workSlotId ||
        lease.providerVoteIdentityHash !== slot.providerVoteIdentityHash ||
        lease.purpose !== "provider_execution" ||
        lease.sourceObservationId !== null ||
        lease.attemptOrdinal !== 1 ||
        lease.state !== "active" ||
        lease.expiresAt <= now ||
        slot.taskKind !== "finding_pair_verification" ||
        slot.required ||
        slot.attemptBudget !== 1 ||
        slot.state !== "leased" ||
        slot.activeLeaseId !== lease.leaseId
      )
        fail();
      const allSlots = await tx.reviewExecutionWorkSlotV2.findMany({
        where: { executionId: execution.executionId },
        orderBy: { planOrdinal: "asc" },
      });
      if (!this.dependencies.validateFrozenPlan(execution, allSlots) ||
          !this.dependencies.validateFrozenCapability(auth, release, execution, allSlots)) fail();
      const manifest = execution.assignmentManifestJson;
      if (
        !row(manifest) ||
        !row(manifest.lifecyclePlan) ||
        manifest.lifecyclePlan.inventoryHash !== commitment.inventoryHash ||
        !row(manifest.pairPlan) ||
        manifest.pairPlan.inventoryHash !== commitment.inventoryHash ||
        !row(manifest.pairPlan.assignment) ||
        manifest.pairPlan.assignment.workSlotId !== slot.workSlotId ||
        !Array.isArray(manifest.pairPlan.targets) ||
        !Array.isArray(manifest.assignments) ||
        !manifest.assignments.some(
          (entry) =>
            row(entry) &&
            entry.workSlotId === slot.workSlotId &&
            Array.isArray(entry.paths) &&
            entry.paths.length === 0,
        )
      )
        fail();
      const targets = manifest.pairPlan.targets.map((target) => {
        if (!row(target)) return fail();
        return target;
      });
      const discoverySlots = allSlots.filter(
        (item) => item.taskKind === "finding_discovery",
      );
      const ids = commitment.pairs.map((pair) => pair.observationId);
      const refs = await tx.reviewExecutionObservationRefV2.findMany({
        where: {
          executionId: execution.executionId,
          observationId: { in: ids },
        },
      });
      const observations = await tx.reviewEvidenceObservation.findMany({
        where: { observationId: { in: ids } },
      });
      const sources = [];
      for (const ref of [...refs].sort((a, b) => {
        const left = a.sourceLeaseId ?? "";
        const right = b.sourceLeaseId ?? "";
        return left < right ? -1 : left > right ? 1 : 0;
      })) {
        const observation = observations.find(
          (entry) => entry.observationId === ref.observationId,
        );
        if (!observation || !ref.sourceLeaseId) return fail();
        await tx.$queryRaw`SELECT "leaseId" FROM "ReviewInvocationLeaseV2" WHERE "leaseId" = ${ref.sourceLeaseId} FOR SHARE`;
        const sourceLease = await tx.reviewInvocationLeaseV2.findUnique({
          where: { leaseId: ref.sourceLeaseId },
        });
        if (!sourceLease) return fail();
        sources.push({ ref, observation, sourceLease });
      }
      assertFindingPairSourceBindings(commitment, {
        executionId: execution.executionId,
        workSlotId: slot.workSlotId,
        authorizationId: auth.authorizationId,
        producerReleaseId: auth.producerReleaseId,
        mutationEpoch: auth.mutationEpoch,
        executionGeneration: execution.generation,
        workspaceId: auth.workspaceId,
        repositoryConnectionId: auth.repositoryConnectionId,
        scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
        pullRequestNumber: auth.pullRequestNumber,
        reviewRevisionHash: auth.reviewRevisionHash,
        headSha: auth.headSha,
        staticPlanHash: execution.planHash,
        inventoryHash: commitment.inventoryHash,
        discoverySlots,
        sources,
        targets,
      });
      const key = {
        executionId_workSlotId: {
          executionId: execution.executionId,
          workSlotId: slot.workSlotId,
        },
      };
      const existing = await tx.reviewFindingPairCommitmentV1.findUnique({
        where: key,
      });
      if (existing) {
        if (
          existing.authorizationId !== auth.authorizationId ||
          existing.leaseId !== lease.leaseId ||
          existing.fencingToken !== lease.fencingToken ||
          existing.commitmentHash !== commitmentHash ||
          existing.commitmentCanonicalJson !== canonical
        )
          fail();
        return { status: "restored" as const, commitment, commitmentHash };
      }
      await tx.reviewFindingPairCommitmentV1.create({
        data: {
          executionId: execution.executionId,
          workSlotId: slot.workSlotId,
          authorizationId: auth.authorizationId,
          leaseId: lease.leaseId,
          fencingToken: lease.fencingToken,
          commitmentHash,
          commitmentCanonicalJson: canonical,
          retainUntil: execution.retainUntil,
        },
      });
      return { status: "created" as const, commitment, commitmentHash };
    });
  }

  /** The caller MUST first verify authorization; no expired dispatch is retried. */
  async read(
    authorizationId: string,
    executionId: string,
    workSlotId: string,
  ): Promise<Saved | null> {
    const saved = await this.prisma.reviewFindingPairCommitmentV1.findUnique({
      where: { executionId_workSlotId: { executionId, workSlotId } },
    });
    if (!saved || saved.authorizationId !== authorizationId) return null;
    let decoded: unknown;
    try {
      decoded = JSON.parse(saved.commitmentCanonicalJson);
    } catch {
      return fail();
    }
    const commitment = parseFindingPairCommitment(decoded);
    if (
      commitment.executionId !== executionId ||
      commitment.workSlotId !== workSlotId ||
      findingPairCanonicalJson(commitment) !== saved.commitmentCanonicalJson ||
      findingPairCommitmentHash(commitment) !== saved.commitmentHash
    )
      fail();
    return { commitment, commitmentHash: saved.commitmentHash };
  }
}
