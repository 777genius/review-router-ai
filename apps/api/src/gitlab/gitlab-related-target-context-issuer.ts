import { isRelatedTargetReleaseAttested } from "../review-related-target-release-proof";
import type { QualifiedRelatedTargetCapabilitiesV2 } from "../review-related-target-capability";
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";
import {
  canonicalJson,
  parseReviewRunRuntimeSnapshot,
  type ClockPort,
} from "@reviewrouter/features-review-run-control";
import {
  PrismaReviewRunAuthorizationRepository,
  type PrismaLockedReviewRunPrincipalReader,
} from "@reviewrouter/features-review-run-control/composition";
import {
  canonicalReviewAssignmentManifestHashPreimage,
  canonicalReviewAssignmentManifestJson,
  canonicalReviewExecutionPlanHashPreimage,
  validateReviewAssignmentManifest,
  type ReviewWorkSlotPlan,
} from "@reviewrouter/features-review-executions";
import { evaluateResolutionHistory } from "@reviewrouter/features-review-publishing/v2";
import {
  lockResolutionConnection,
  readResolutionHistoryWithinTransaction,
} from "@reviewrouter/features-review-publishing/v2/composition";
import {
  extractReviewLifecycleClaimV1,
  lifecycleVerificationContract,
  redactSensitiveText,
  type ReviewLifecycleTargetWitness,
} from "@reviewrouter/shared";
import { reviewActionV2PublishedSchemaDigest } from "@reviewrouter/protocol-review-action-v2";
import type { createGitLabReviewLifecycleAccess } from "./gitlab-review-lifecycle-access";
import { readGitLabRuntimeTarget } from "./gitlab-runtime-config-target";
import type { createReviewRunGatewayAuthority } from "../review-run-gateway-authority";
import {
  parseRelatedTargetContextV1,
  relatedTargetContextHashV1,
} from "../review-action-v2-related-target-context";

const sha = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");
// The generated private schema slot includes the issuance operation and context-bearing lease/evidence.
// A changed schema requires explicit re-attestation. No production issuance.
export const relatedTargetContextIssuerSchemaDigestV1 =
  "d6a6f3230eea649d797e99ef87a62615eac3968890eeffb2847930d6e6a030df";
const deny = (): never => {
  throw new Error("gitlab_related_context_unavailable");
};

/** Staged server-owned source. SCM/assignment are loaded independently;
 * output is transient and must be rechecked at lease and effect boundaries. */
export function createGitLabRelatedTargetContextIssuer(
  input: Readonly<{
    enabled?: boolean;
    prisma: PrismaClient;
    principalReader: PrismaLockedReviewRunPrincipalReader;
    authority: ReturnType<typeof createReviewRunGatewayAuthority>;
    lifecycle: ReturnType<typeof createGitLabReviewLifecycleAccess>;
    clock: ClockPort;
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
      executionId: string;
      workSlotId: string;
      signal: AbortSignal;
    }>,
  ) => {
    if (
      input.enabled !== true ||
      reviewActionV2PublishedSchemaDigest !==
        relatedTargetContextIssuerSchemaDigestV1
    )
      return deny();
    const request = Object.freeze({
      bearer: raw.bearer,
      executionId: raw.executionId,
      workSlotId: raw.workSlotId,
      signal: raw.signal,
    });
    if (
      !/^[A-Za-z0-9._~-]{1,16384}$/.test(request.bearer) ||
      !/^[A-Za-z0-9._:/-]{1,255}$/.test(request.executionId) ||
      !/^[A-Za-z0-9._:/-]{1,255}$/.test(request.workSlotId) ||
      request.signal.aborted
    )
      return deny();
    const principal = await input.principalReader.preflight(request.bearer);
    const auth = await new PrismaReviewRunAuthorizationRepository(
      input.prisma,
    ).findReviewRunAuthorizationById(principal.token.authorizationId);
    if (!auth || auth.schemaDigest !== relatedTargetContextIssuerSchemaDigestV1)
      return deny();
    const runtime = parseReviewRunRuntimeSnapshot(
      auth.runtimeSnapshotCanonicalJson,
    );
    if (
      !runtime ||
      runtime.snapshotVersion !== 4 ||
      runtime.producer.producerReleaseId !== auth.producerReleaseId
    )
      return deny();
    const target = await readGitLabRuntimeTarget(input.prisma, auth, input.env);
    if (!target) return deny();
    const scope = {
      workspaceId: auth.workspaceId,
      repositoryConnectionId: auth.repositoryConnectionId,
      scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
      pullRequestNumber: auth.pullRequestNumber,
    };
    const inspect = async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT "activeExecutionId" FROM "ReviewExecutionStreamV2" WHERE "workspaceId"=${scope.workspaceId} AND "repositoryConnectionId"=${scope.repositoryConnectionId} AND "scmRepositoryIdentityId"=${scope.scmRepositoryIdentityId} AND "pullRequestNumber"=${scope.pullRequestNumber} FOR SHARE`;
      await tx.$queryRaw`SELECT "executionId" FROM "ReviewExecutionV2" WHERE "executionId"=${request.executionId} FOR SHARE`;
      await tx.$queryRaw`SELECT "workSlotId" FROM "ReviewExecutionWorkSlotV2" WHERE "executionId"=${request.executionId} ORDER BY "planOrdinal" FOR SHARE`;
      await tx.$queryRaw`SELECT "producerReleaseId" FROM "ProducerRelease" WHERE "producerReleaseId"=${auth.producerReleaseId} FOR SHARE`;
      const stream = await tx.reviewExecutionStreamV2.findUnique({
        where: {
          workspaceId_repositoryConnectionId_scmRepositoryIdentityId_pullRequestNumber:
            scope,
        },
      });
      const execution = await tx.reviewExecutionV2.findUnique({
        where: { executionId: request.executionId },
      });
      const slots = await tx.reviewExecutionWorkSlotV2.findMany({
        where: { executionId: request.executionId },
        orderBy: { planOrdinal: "asc" },
      });
      const release = await tx.producerRelease.findUnique({
        where: { producerReleaseId: auth.producerReleaseId },
      });
      const slot = slots.find((x) => x.workSlotId === request.workSlotId);
      if (
        !stream ||
        !execution ||
        !release ||
        !slot ||
        release.state !== "registered" ||
        release.schemaDigest !== relatedTargetContextIssuerSchemaDigestV1 ||
        release.producerReleaseId !== runtime.producer.producerReleaseId ||
        release.actionCommitSha !== runtime.producer.actionCommitSha ||
        release.runtimeCommitSha !== runtime.producer.runtimeCommitSha ||
        execution.producerReleaseId !== release.producerReleaseId ||
        execution.authorizationId !== auth.authorizationId ||
        execution.workspaceId !== scope.workspaceId ||
        execution.repositoryConnectionId !== scope.repositoryConnectionId ||
        execution.scmRepositoryIdentityId !== scope.scmRepositoryIdentityId ||
        execution.pullRequestNumber !== scope.pullRequestNumber ||
        execution.baseSha !== auth.baseSha ||
        execution.mergeBaseSha !== auth.mergeBaseSha ||
        execution.headSha !== auth.headSha ||
        execution.reviewRevisionHash !== auth.reviewRevisionHash ||
        execution.mutationEpoch !== auth.mutationEpoch ||
        stream.activeExecutionId !== execution.executionId ||
        stream.lastAllocatedGeneration !== execution.generation ||
        stream.currentHeadSha !== execution.headSha ||
        stream.currentReviewRevisionHash !== execution.reviewRevisionHash ||
        execution.state !== "running" ||
        slot.state !== "pending" ||
        slot.taskKind !== "finding_discovery" ||
        (slot.providerKind !== "ocr" && slot.providerKind !== "codex") ||
        slot.activeLeaseId !== null ||
        slot.acceptedObservationRefId !== null ||
        !execution.assignmentManifestJson ||
        !execution.assignmentManifestHash ||
        slots.some((x, i) => x.planOrdinal !== i)
      )
        return deny();
      const reviewer = runtime.reviewers.find(
        (x) => x.providerVoteIdentityHash === slot.providerVoteIdentityHash,
      );
      if (
        !reviewer ||
        reviewer.agentProfile.agentKind !== slot.providerKind ||
        !auth.providerVoteLanes.some(
          (x) =>
            x.providerKind === slot.providerKind &&
            x.providerVoteIdentityHash === slot.providerVoteIdentityHash,
        ) ||
        !isRelatedTargetReleaseAttested(
          release,
          auth,
          slot.providerVoteIdentityHash,
          qualifiedV2,
        )
      )
        return deny();
      const plan = validateReviewAssignmentManifest(
        execution.assignmentManifestJson,
        slots.map((x) => x.workSlotId),
      );
      const assignment = plan.assignments.find(
        (x) => x.workSlotId === request.workSlotId,
      );
      const planSlots = slots.map(
        ({
          workSlotId,
          taskKind,
          providerKind,
          providerVoteIdentityHash,
          shardKey,
          required,
          attemptBudget,
          retryPolicyVersion,
        }) => ({
          workSlotId,
          taskKind,
          providerKind,
          providerVoteIdentityHash,
          shardKey,
          required,
          attemptBudget,
          retryPolicyVersion,
        }),
      ) as unknown as readonly ReviewWorkSlotPlan[];
      if (
        !assignment ||
        assignment.paths.length === 0 ||
        sha(
          canonicalReviewAssignmentManifestHashPreimage(
            canonicalReviewAssignmentManifestJson(plan),
          ),
        ) !== execution.assignmentManifestHash ||
        sha(
          canonicalReviewExecutionPlanHashPreimage({
            assignmentManifestHash: execution.assignmentManifestHash,
            compatibilityKey: execution.compatibilityKey,
            reviewRevisionHash: execution.reviewRevisionHash,
            workSlots: planSlots,
          }),
        ) !== execution.planHash
      )
        return deny();
      return {
        execution,
        paths: [...assignment.paths],
        planHash: execution.planHash,
        assignmentHash: execution.assignmentManifestHash,
      };
    };
    const before = await input.prisma.$transaction(
      async (tx) => {
        const locked = await input.authority.lockV4CommandAuthority(
          tx,
          principal,
          auth,
          { gitlab: target },
        );
        if (!locked) return deny();
        try {
          const result = await inspect(tx);
          const [sample] = await tx.$queryRaw<
            readonly { now: Date }[]
          >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
          if (!sample) return deny();
          const now = Math.max(
            sample.now.getTime(),
            input.clock.now().getTime(),
          );
          locked.assert(now);
          if (
            now >= locked.authorization.maxExpiresAtMs ||
            now >= result.execution.executionDeadlineAt.getTime()
          )
            return deny();
          return result;
        } finally {
          locked.close();
        }
      },
      { isolationLevel: "ReadCommitted" },
    );
    const inventory = await input.lifecycle.issueNormalized(
      request.bearer,
      request.signal,
    );
    if (
      inventory.state.loadedForHeadSha !== auth.headSha ||
      inventory.state.warnings.length !== 0
    )
      return deny();
    const observedAt = input.clock.now().getTime();
    if (!Number.isFinite(observedAt)) return deny();
    const paths = new Set(before.paths);
    if (paths.size !== before.paths.length) return deny();
    const chosen = inventory.state.targets.filter(
      (x) =>
        x.currentPath &&
        paths.has(x.currentPath) &&
        x.currentLine === undefined &&
        x.originalLine !== undefined,
    );
    if (chosen.length > 8) return deny();
    const byId = new Map(inventory.threads.map((x) => [x.targetId, x]));
    if (
      chosen.some((x) => !byId.has(x.targetId)) ||
      new Set(
        chosen.map((x) => JSON.stringify([x.currentPath, x.originalLine])),
      ).size !== chosen.length
    )
      return deny();
    return input.prisma.$transaction(
      async (tx) => {
        // Hold the existing repository writer fence before checkout SHARE, under
        // the same global scope and authorization advisory lock order.
        await acquireCurrentScopeGuards(tx, [
          {
            scope: "repository",
            mode: "shared",
            workspaceId: scope.workspaceId,
            repositoryId: scope.repositoryConnectionId,
          },
        ]);
        await input.principalReader.lockCommandAdvisory(tx, principal);
        const resolution = await lockResolutionConnection(tx, scope);
        if (
          resolution.scmRepositoryIdentityId !== scope.scmRepositoryIdentityId
        )
          return deny();
        const locked = await input.authority.lockV4CommandAuthority(
          tx,
          principal,
          auth,
          { gitlab: target },
        );
        if (!locked) return deny();
        try {
          const current = await inspect(tx);
          if (
            current.planHash !== before.planHash ||
            current.assignmentHash !== before.assignmentHash ||
            canonicalJson(current.paths) !== canonicalJson(before.paths)
          )
            return deny();
          const histories = await readResolutionHistoryWithinTransaction(
            tx,
            scope,
            chosen.map((x) => x.threadId),
          );
          if (histories.length !== chosen.length) return deny();
          const witnesses: ReviewLifecycleTargetWitness[] = [];
          const targets: {
            targetId: string;
            path: string;
            line: number;
            title: string;
            message: string;
            fingerprint: string;
            threadStateHash: string;
            parentUpdatedAt: string;
          }[] = [];
          for (const state of chosen) {
            const thread = byId.get(state.targetId);
            const history = histories.find(
              (x) => x.threadId === state.threadId,
            );
            if (
              !thread ||
              !history ||
              state.disposition !== "active" ||
              thread.parentUpdatedAt !== thread.parentCreatedAt ||
              !thread.position ||
              state.currentLine !== undefined ||
              !state.currentPath ||
              !state.originalLine ||
              !history.historyCut ||
              !Number.isSafeInteger(history.version) ||
              history.version < 0 ||
              !/^[a-f0-9]{64}$/.test(history.historyCut.writerDigest)
            )
              return deny();
            const decision = evaluateResolutionHistory({
              history,
              parentCreatedAt: thread.parentCreatedAt,
              isResolved: false,
            });
            if (decision.status !== "eligible") return deny();
            const claim = extractReviewLifecycleClaimV1(thread.body, null);
            if (
              claim.title.length > 512 ||
              claim.message.length > 1200 ||
              [state.currentPath, claim.title, claim.message].some(
                (value) => redactSensitiveText(value) !== value,
              )
            )
              return deny();
            witnesses.push({
              targetId: thread.targetId,
              threadId: thread.threadId,
              fingerprint: thread.markerFingerprint,
              parentId: thread.parentCommentId,
              parentCreatedAt: thread.parentCreatedAt,
              parentUpdatedAt: thread.parentUpdatedAt,
              parentBodyHash: thread.parentBodyHash,
              claimHash: sha(
                lifecycleVerificationContract.executor +
                  ":claim\0" +
                  canonicalJson(claim),
              ),
              commentStateHash: thread.threadStateHash,
              ledgerWatermark: "0",
              originalPath: state.originalPath,
              currentPath: state.currentPath,
              originalLine: state.originalLine,
              currentLine: null,
              severity: state.severity,
              resolutionHistory: {
                historyCut: history.historyCut.activatedAt,
                guardVersion: String(history.version),
                state:
                  decision.historyStatus === "no_prior_rr_resolution"
                    ? "no_prior_since_creation"
                    : "before_cut_unobserved",
              },
            });
            targets.push({
              targetId: thread.targetId,
              path: state.currentPath,
              line: state.originalLine,
              title: claim.title,
              message: claim.message,
              fingerprint: thread.markerFingerprint,
              threadStateHash: thread.threadStateHash,
              parentUpdatedAt: thread.parentUpdatedAt,
            });
          }
          if (Buffer.byteLength(JSON.stringify(targets), "utf8") > 4000)
            return deny();
          const canonicalContext = canonicalJson({
            version: 1,
            reviewedHeadSha: auth.headSha,
            reviewRevisionHash: auth.reviewRevisionHash,
            lifecycleStateHash: inventory.lifecycleStateHash,
            targets: witnesses,
          });
          parseRelatedTargetContextV1(canonicalContext);
          const [sample] = await tx.$queryRaw<
            readonly { now: Date }[]
          >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
          if (!sample) return deny();
          const now = Math.max(
            sample.now.getTime(),
            input.clock.now().getTime(),
          );
          locked.assert(now);
          if (
            now >= locked.authorization.maxExpiresAtMs ||
            now >= current.execution.executionDeadlineAt.getTime() ||
            now >= observedAt + 30_000 ||
            request.signal.aborted
          )
            return deny();
          return Object.freeze({
            version: 1 as const,
            executionId: current.execution.executionId,
            workSlotId: request.workSlotId,
            reviewedHeadSha: auth.headSha,
            reviewRevisionHash: auth.reviewRevisionHash,
            assignmentHash: current.assignmentHash,
            canonicalContext,
            contextHash: relatedTargetContextHashV1(canonicalContext),
            targets: Object.freeze(
              targets.map((target) => Object.freeze(target)),
            ),
          });
        } finally {
          locked.close();
        }
      },
      { isolationLevel: "ReadCommitted" },
    );
  };
}
