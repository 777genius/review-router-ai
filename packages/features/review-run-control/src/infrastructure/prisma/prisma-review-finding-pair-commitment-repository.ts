import { Prisma, type PrismaClient } from "@prisma/client";
import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";
import {
  findingPairCanonicalJson,
  parseFindingPairCommitment,
  type FindingPairCommitmentV1,
  type PairBindingFactsV1,
} from "../../domain/review-finding-pair-commitment";
import {
  assertFindingPairSourceBindings,
  findingPairCommitmentHash,
} from "../finding-pair-digest";
import type { ReviewRunAuthorization } from "../../domain/review-run-authorization";
import { reviewRunAuthorizationToDomain } from "./prisma-review-run-control-mappers";
import { parseReviewRunRuntimeSnapshotV7 } from "../../domain/review-run-runtime-snapshot-v7";
import { parseReviewRunRuntimeSnapshotV6 } from "../../domain/review-run-runtime-snapshot-v6";
import {
  getPrimaryReviewRunReviewer,
  getReviewRunGatewayAllocation,
  parseReviewRunRuntimeSnapshot,
  reviewRunGatewayEpochMatches,
} from "../../domain/review-run-runtime-snapshot";
import { parseReviewRunGatewayExecutionBinding } from "../../application/ports/review-run-gateway-execution-binding-port";

type CapturedRoute = Readonly<{
  scope: Readonly<{
    workspaceId: string;
    repositoryConnectionId: string;
    scmRepositoryIdentityId: string;
    pullRequestNumber: number;
  }>;
  snapshotCanonicalJson: string;
  normalization: "gateway-responses-v1";
  model: string;
  maxPromptBytes: number;
  maxOutputTokens: number;
}>;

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
    slots: readonly Prisma.ReviewExecutionWorkSlotV2GetPayload<
      Record<string, never>
    >[],
  ): boolean;
}>;
function fail(): never {
  throw new Error("finding_pair_commitment_denied");
}
function row(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function freezeJson<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freezeJson(child);
    Object.freeze(value);
  }
  return value;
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
    const { status, commitment, commitmentHash } = await this.verifyAndCapture(
      authority,
      raw,
      false,
    );
    return { status, commitment, commitmentHash };
  }

  /** Revalidates a previously persisted commitment, and reads its exact
   * accepted source findings and frozen target witnesses while fences are held.
   * Returned inputs are not permission to dispatch or proof of current SCM.
   * The transaction releases its fences before return; revalidate authorization,
   * lease, hashes, target and SCM at any later effect boundary. */
  async readForRequest(
    authority: FindingPairCommitmentAuthority,
    raw: unknown,
  ): Promise<
    Saved & {
      pairs: readonly Readonly<{
        target: Readonly<Record<string, unknown>>;
        finding: Readonly<Record<string, unknown>>;
      }>[];
    }
  > {
    const { commitment, commitmentHash, pairs } = await this.verifyAndCapture(
      authority,
      raw,
      true,
    );
    return { commitment, commitmentHash, pairs };
  }

  /** Internal staging only. Call with already verified bearer and lease facts.
   * Returned data is transient and must be rechecked after SCM I/O and again
   * at any future effect boundary. It is never a dispatch authorization. */
  async readForRequestV7(
    authority: FindingPairCommitmentAuthority,
    raw: unknown,
  ) {
    const { commitment, commitmentHash, pairs, route } =
      await this.verifyAndCapture(authority, raw, true, true);
    if (!route) return fail();
    return Object.freeze({ commitment, commitmentHash, pairs, route });
  }

  /** Read inside the caller's already authenticated transaction. The caller
   * must acquire scope/selection then the authorization row FOR UPDATE before
   * taking any principal SHARE lock, to avoid concurrent lock upgrades. Verify
   * bearer and lease and retain the locks through a durable claim. This method
   * performs no network I/O and grants no permission to forward. */
  async readForRequestV7WithinTransaction(
    transaction: Prisma.TransactionClient,
    authority: FindingPairCommitmentAuthority,
    raw: unknown,
  ) {
    if (
      !transaction ||
      typeof transaction !== "object" ||
      Reflect.get(transaction, "$connect") !== undefined ||
      Reflect.get(transaction, "$disconnect") !== undefined ||
      typeof transaction.$queryRaw !== "function"
    )
      return fail();
    const { commitment, commitmentHash, pairs, route } =
      await this.verifyAndCapture(authority, raw, true, true, transaction);
    if (!route) return fail();
    return Object.freeze({ commitment, commitmentHash, pairs, route });
  }

  private async verifyAndCapture(
    rawAuthority: FindingPairCommitmentAuthority,
    raw: unknown,
    requireExisting: boolean,
    requireRoute = false,
    transaction?: Prisma.TransactionClient,
  ): Promise<
    Saved & {
      status: "created" | "restored";
      route: CapturedRoute | null;
      pairs: readonly Readonly<{
        target: Readonly<Record<string, unknown>>;
        finding: Readonly<Record<string, unknown>>;
      }>[];
    }
  > {
    // Capture primitives before the first await; no mutable caller reference
    // can change the scope after its guard has been acquired.
    const authority = Object.freeze({
      authorizationId: rawAuthority.authorizationId,
      workspaceId: rawAuthority.workspaceId,
      repositoryConnectionId: rawAuthority.repositoryConnectionId,
      leaseId: rawAuthority.leaseId,
      leaseCapabilityId: rawAuthority.leaseCapabilityId,
      ownerIdHash: rawAuthority.ownerIdHash,
      fencingToken: rawAuthority.fencingToken,
    });
    if (
      [
        authority.authorizationId,
        authority.workspaceId,
        authority.repositoryConnectionId,
        authority.leaseId,
        authority.leaseCapabilityId,
      ].some(
        (value) =>
          typeof value !== "string" ||
          value.length < 1 ||
          value.length > 4096 ||
          value.includes("\0"),
      ) ||
      typeof authority.ownerIdHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(authority.ownerIdHash) ||
      typeof authority.fencingToken !== "bigint" ||
      authority.fencingToken < 1n ||
      authority.fencingToken > 9223372036854775807n
    )
      return fail();
    const commitment = parseFindingPairCommitment(raw);
    const commitmentHash = findingPairCommitmentHash(commitment);
    const canonical = findingPairCanonicalJson(commitment);
    const execute = async (tx: Prisma.TransactionClient) => {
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
      if (
        !this.dependencies.validateFrozenPlan(execution, allSlots) ||
        !this.dependencies.validateFrozenCapability(
          auth,
          release,
          execution,
          allSlots,
        )
      )
        fail();
      let route: CapturedRoute | null = null;
      if (requireRoute) {
        try {
          if (!auth.runtimeSnapshotCanonicalJson) return fail();
          const v7 = parseReviewRunRuntimeSnapshotV7(
            auth.runtimeSnapshotCanonicalJson,
          );
          const v6 = parseReviewRunRuntimeSnapshotV6(
            v7.baseSnapshotCanonicalJson,
          );
          const base = parseReviewRunRuntimeSnapshot(
            v6.baseSnapshotCanonicalJson,
          );
          if (!base || base.snapshotVersion !== 4 || !v6.pairCapability)
            return fail();
          const reviewer = getPrimaryReviewRunReviewer(base);
          const allocation = getReviewRunGatewayAllocation(
            base,
            v6.allocationId,
          );
          const selected = v7.reviewerRoutes.find(
            (item) => item.reviewerId === reviewer.reviewerId,
          );
          if (
            !selected ||
            selected.allocationId !== allocation.allocationId ||
            selected.normalization !== "gateway-responses-v1"
          )
            return fail();
          await tx.$queryRaw`SELECT "authorizationId" FROM "ReviewRunGatewayAllocationExecution" WHERE "authorizationId" = ${auth.authorizationId} AND "allocationId" = ${allocation.allocationId} FOR SHARE`;
          const saved = await tx.reviewRunGatewayAllocationExecution.findUnique(
            {
              where: {
                authorizationId_allocationId: {
                  authorizationId: auth.authorizationId,
                  allocationId: allocation.allocationId,
                },
              },
            },
          );
          if (!saved || saved.cleanupCompletedAt !== null) return fail();
          const gateway = parseReviewRunGatewayExecutionBinding(
            saved.gatewayExecutionCanonicalJson,
          );
          if (
            gateway.operationId !== allocation.operationId ||
            gateway.accountRef !== allocation.permittedAccountRef ||
            !reviewRunGatewayEpochMatches(
              base,
              gateway.authorizationEpoch,
              allocation.allocationId,
            ) ||
            gateway.deadline !== base.deadline
          )
            return fail();
          route = Object.freeze({
            scope: Object.freeze({
              workspaceId: auth.workspaceId,
              repositoryConnectionId: auth.repositoryConnectionId,
              scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
              pullRequestNumber: auth.pullRequestNumber,
            }),
            snapshotCanonicalJson: auth.runtimeSnapshotCanonicalJson,
            normalization: selected.normalization,
            model: selected.model,
            maxPromptBytes: v6.pairCapability.maxPromptBytes,
            maxOutputTokens: v6.pairCapability.maxOutputTokens,
          });
        } catch {
          return fail();
        }
      }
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
      const sources: PairBindingFactsV1["sources"][number][] = [];
      for (const ref of [...refs].sort((a, b) => {
        const left = a.sourceLeaseId ?? "";
        const right = b.sourceLeaseId ?? "";
        return left < right ? -1 : left > right ? 1 : 0;
      })) {
        const observation = observations.find(
          (entry) => entry.observationId === ref.observationId,
        );
        if (
          !observation ||
          observation.manifestVersion === 2 ||
          !ref.sourceLeaseId
        )
          return fail();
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
      const pairs = commitment.pairs.map((pair) => {
        const source = sources.find(
          (item) => item.observation.observationId === pair.observationId,
        );
        const target = targets.find((item) => item.targetId === pair.targetId);
        const payload = source?.observation.payloadJson;
        if (
          !source ||
          !target ||
          !row(payload) ||
          !Array.isArray(payload.normalizedFindings)
        )
          return fail();
        const finding = payload.normalizedFindings[pair.findingIndex];
        if (!row(finding)) return fail();
        // Clone from canonical JSON while still under the transaction fence.
        return Object.freeze({
          target: freezeJson(
            JSON.parse(findingPairCanonicalJson(target)) as Record<
              string,
              unknown
            >,
          ),
          finding: freezeJson(
            JSON.parse(findingPairCanonicalJson(finding)) as Record<
              string,
              unknown
            >,
          ),
        });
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
      const assertFinalTime = async () => {
        const [sample] = await tx.$queryRaw<
          readonly { now: Date }[]
        >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
        if (
          !sample ||
          auth.expiresAt <= sample.now ||
          auth.maxExpiresAt <= sample.now ||
          execution.executionDeadlineAt <= sample.now ||
          lease.expiresAt <= sample.now
        )
          return fail();
      };
      if (existing) {
        if (
          existing.authorizationId !== auth.authorizationId ||
          existing.leaseId !== lease.leaseId ||
          existing.fencingToken !== lease.fencingToken ||
          existing.commitmentHash !== commitmentHash ||
          existing.commitmentCanonicalJson !== canonical
        )
          fail();
        await assertFinalTime();
        return {
          status: "restored" as const,
          commitment,
          commitmentHash,
          pairs: Object.freeze(pairs),
          route,
        };
      }
      if (requireExisting) return fail();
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
      await assertFinalTime();
      return {
        status: "created" as const,
        commitment,
        commitmentHash,
        pairs: Object.freeze(pairs),
        route,
      };
    };
    return transaction
      ? execute(transaction)
      : this.prisma.$transaction(execute);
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
