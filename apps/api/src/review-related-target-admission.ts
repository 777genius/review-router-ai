import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { isRelatedTargetReleaseAttested } from "./review-related-target-release-proof";
import type { QualifiedRelatedTargetCapabilitiesV2 } from "./review-related-target-capability";
import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { PrismaReviewExecutionStore } from "@reviewrouter/features-review-executions/composition";
import {
  canonicalReviewAssignmentManifestHashPreimage,
  canonicalReviewAssignmentManifestJson,
  canonicalReviewExecutionPlanHashPreimage,
  validateReviewAssignmentManifest,
  type ReviewWorkSlotPlan,
} from "@reviewrouter/features-review-executions";
import {
  PrismaReviewRunAuthorizationRepository,
  PrismaReviewSafetyQueryRepository,
  type PrismaLockedReviewRunPrincipalReader,
} from "@reviewrouter/features-review-run-control/composition";
import {
  canonicalJson,
  parseReviewRunRuntimeSnapshot,
  ResolveReviewSafetyPolicy,
  ReviewSafetyDecisionKind,
  ReviewTaskKind,
  ReviewProviderKind,
  type ClockPort,
  type Sha256DigestPort,
} from "@reviewrouter/features-review-run-control";
import {
  normalizeProviderInvocationManifest,
  serializeProviderInvocationManifestCanonicalWireJson,
  buildProviderInvocationIdentity,
} from "@reviewrouter/features-review-evidence";
import {
  reviewActionV2PublishedSchemaDigest,
  ReviewActionV2ProtocolErrorCode,
} from "@reviewrouter/protocol-review-action-v2";
import { failure } from "./review-action-v2-execution-evidence-validation";
import type { ReviewActionV2ExecutionEvidenceCapabilityAdapter } from "./review-action-v2-execution-evidence-capabilities";
import type { createReviewRunGatewayAuthority } from "./review-run-gateway-authority";
import { readGitLabRuntimeTarget } from "./gitlab/gitlab-runtime-config-target";
import {
  parseRelatedTargetContextV1,
  relatedTargetContextHashV1,
  verifyRelatedTargetContextLive,
} from "./review-action-v2-related-target-context";
import { verifyCodexRelatedTargetInput } from "./review-related-target-codex-input";
import { validatePreparedManifest } from "./review-action-v2-execution-evidence-authority";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const denied = (): never => {
  throw failure(
    403,
    ReviewActionV2ProtocolErrorCode.Forbidden,
    "related_target_lease_denied",
  );
};
type Live = Parameters<typeof verifyRelatedTargetContextLive>[0];

/** Private staging; never mounted to public routes. SCM proof is transient,
 * so every later publication effect must recheck the live state independently. */
export function createRelatedTargetAdmission(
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
    sourceForProvider: (provider: "github" | "gitlab") => Live["source"] | null;
    history: Live["history"];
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
      manifestCanonicalJson: string;
      manifestKey: string;
      providerInvocationKey: string;
      providerVoteIdentityHash: string;
      requestId: string;
      ownerIdHash: string;
      semanticPreimage: string;
      ruleText: string;
      leaseSafetyDecisionHash: string;
    }>,
  ) => {
    if (!input.enabled) return denied();
    const request = Object.freeze({ ...raw });
    if (
      !/^[A-Za-z0-9._~-]{1,16384}$/.test(request.bearer) ||
      !/^[A-Za-z0-9._:-]{1,160}$/.test(request.requestId) ||
      !/^[a-f0-9]{64}$/.test(request.ownerIdHash) ||
      !/^[a-f0-9]{64}$/.test(request.providerVoteIdentityHash) ||
      typeof request.semanticPreimage !== "string" ||
      Buffer.byteLength(request.semanticPreimage, "utf8") > 65_536 ||
      typeof request.ruleText !== "string" ||
      Buffer.byteLength(request.ruleText, "utf8") > 262_144
    )
      return denied();
    let manifest: ReturnType<typeof normalizeProviderInvocationManifest>;
    let semantic: Record<string, unknown>;
    try {
      manifest = normalizeProviderInvocationManifest(
        JSON.parse(request.manifestCanonicalJson),
      );
      semantic = JSON.parse(request.semanticPreimage) as Record<
        string,
        unknown
      >;
    } catch {
      // Parser errors can include excerpts of the supplied request text.
      return denied();
    }
    if (
      (manifest.manifestVersion !== 2 && manifest.manifestVersion !== 3) ||
      !manifest.relatedTargetContextCanonicalJson ||
      serializeProviderInvocationManifestCanonicalWireJson(manifest) !==
        request.manifestCanonicalJson
    )
      return denied();
    if (
      !semantic ||
      typeof semantic !== "object" ||
      Array.isArray(semantic) ||
      canonicalJson(semantic as never) !== request.semanticPreimage ||
      hash(request.semanticPreimage) !== manifest.providerRequestEnvelopeHash ||
      semantic.contract !==
        (manifest.manifestVersion === 2
          ? "ocr-semantic-identity.v1"
          : "codex-semantic-identity.v1")
    )
      return denied();
    const rules = semantic.rules as Record<string, unknown> | null;
    const revision = semantic.revision as Record<string, unknown> | null;
    const nativeEngine = semantic.engine as Record<string, unknown> | null;
    const model = semantic.model as Record<string, unknown> | null;
    if (
      (manifest.manifestVersion === 2 &&
        (!rules ||
          typeof rules !== "object" ||
          Array.isArray(rules) ||
          rules.ruleTextHash !== hash(request.ruleText))) ||
      !revision ||
      typeof revision !== "object" ||
      Array.isArray(revision) ||
      !nativeEngine ||
      typeof nativeEngine !== "object" ||
      Array.isArray(nativeEngine) ||
      !model ||
      typeof model !== "object" ||
      Array.isArray(model) ||
      model.model !== manifest.requestedModel
    )
      return denied();
    const context = parseRelatedTargetContextV1(
      manifest.relatedTargetContextCanonicalJson,
    );
    const identity = await buildProviderInvocationIdentity(
      {
        digest: async (bytes) =>
          createHash("sha256").update(bytes).digest("hex"),
      },
      {
        manifest,
        providerVoteIdentityHash: request.providerVoteIdentityHash,
      },
    );
    if (
      identity.manifestKey !== request.manifestKey ||
      identity.providerInvocationKey !== request.providerInvocationKey ||
      manifest.lifecycleTargetSetHash !==
        hash(canonicalJson(context.targets)) ||
      manifest.liveLifecycleStateHash !== context.lifecycleStateHash
    )
      return denied();
    const principal = await input.principalReader.preflight(request.bearer);
    const authorization = await new PrismaReviewRunAuthorizationRepository(
      input.prisma,
    ).findReviewRunAuthorizationById(principal.token.authorizationId);
    if (
      !authorization ||
      authorization.schemaDigest !== reviewActionV2PublishedSchemaDigest ||
      manifest.producerReleaseId !== authorization.producerReleaseId ||
      manifest.scopeHash !== principal.token.scopeHash ||
      context.reviewedHeadSha !== authorization.headSha ||
      context.reviewRevisionHash !== authorization.reviewRevisionHash
    )
      return denied();
    const runtime = parseReviewRunRuntimeSnapshot(
      authorization.runtimeSnapshotCanonicalJson,
    );
    const reviewer =
      runtime?.snapshotVersion === 4
        ? runtime.reviewers.find(
            (row) =>
              row.providerVoteIdentityHash === request.providerVoteIdentityHash,
          )
        : undefined;
    if (
      !reviewer ||
      reviewer.agentProfile.agentKind !== manifest.providerKind ||
      revision.headSha !== authorization.headSha ||
      revision.baseSha !== authorization.baseSha ||
      revision.mergeBaseSha !== authorization.mergeBaseSha ||
      nativeEngine.profileRef !== reviewer.agentProfile.profileRef ||
      nativeEngine.binarySha256 !== reviewer.agentProfile.binarySha256 ||
      nativeEngine.packageVersion !== reviewer.agentProfile.packageVersion
    )
      return denied();
    const snapshot = await input.executionStore.findExecution(
      request.executionId,
    );
    if (
      !snapshot ||
      snapshot.execution.authorizationId !== authorization.authorizationId ||
      !snapshot.execution.assignmentManifestCanonicalJson
    )
      return denied();
    const snapshotSlot = snapshot.execution.workSlots.find(
      (slot) => slot.workSlotId === request.workSlotId,
    );
    if (!snapshotSlot) return denied();
    await validatePreparedManifest(
      request,
      authorization,
      snapshotSlot,
      {
        digest: {
          digest: async (bytes) =>
            createHash("sha256").update(bytes).digest("hex"),
          digestUtf8: async (text) => hash(text),
        },
      },
      snapshot.execution.assignmentManifestCanonicalJson,
      true,
    );
    const initialPlan = validateReviewAssignmentManifest(
      JSON.parse(snapshot.execution.assignmentManifestCanonicalJson),
      snapshot.execution.workSlots.map((slot) => slot.workSlotId),
    );
    const assignment = initialPlan.assignments.find(
      (item) => item.workSlotId === request.workSlotId,
    );
    if (
      !assignment ||
      assignment.paths.length === 0 ||
      canonicalJson(semantic.assignedPaths as never) !==
        canonicalJson([...assignment.paths].sort())
    )
      return denied();
    const promptText =
      manifest.manifestVersion === 3
        ? verifyCodexRelatedTargetInput({
            semanticPreimage: request.semanticPreimage,
            requestEnvelope: request.ruleText,
            providerRequestEnvelopeHash: manifest.providerRequestEnvelopeHash,
            outputSchemaHash: manifest.outputSchemaHash,
            contextHash: relatedTargetContextHashV1(
              manifest.relatedTargetContextCanonicalJson,
            ),
            targetIds: context.targets.map((target) => target.targetId),
            revision: {
              baseSha: authorization.baseSha,
              mergeBaseSha: authorization.mergeBaseSha,
              headSha: authorization.headSha,
            },
            assignedPaths: assignment.paths,
            agent: {
              profileRef: reviewer.agentProfile.profileRef,
              binarySha256: reviewer.agentProfile.binarySha256,
              packageVersion: reviewer.agentProfile.packageVersion,
            },
            requestedModel: manifest.requestedModel,
          })
        : undefined;
    if (manifest.manifestVersion === 3 && promptText === null) return denied();
    const scope = {
      workspaceId: authorization.workspaceId,
      repositoryConnectionId: authorization.repositoryConnectionId,
      scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
      pullRequestNumber: authorization.pullRequestNumber,
    };
    const scmIdentity = await input.prisma.scmRepositoryIdentity.findUnique({
      where: { scmRepositoryIdentityId: authorization.scmRepositoryIdentityId },
    });
    const github = scmProviderCapability(
      scmIdentity?.provider,
      "workflowProvisioning",
    )
      ? await input.authority.readCheckoutTarget(input.prisma, authorization)
      : null;
    const gitlab = scmProviderCapability(
      scmIdentity?.provider,
      "gatewayOnlyReview",
    )
      ? await readGitLabRuntimeTarget(input.prisma, authorization, input.env)
      : null;
    if (
      (!github && !gitlab) ||
      (github && gitlab) ||
      scmIdentity === null ||
      (!scmProviderCapability(scmIdentity.provider, "workflowProvisioning") &&
        !scmProviderCapability(scmIdentity.provider, "gatewayOnlyReview"))
    )
      return denied();
    const source = input.sourceForProvider(scmIdentity.provider);
    if (!source || source.provider !== scmIdentity.provider) return denied();
    if (
      !(await verifyRelatedTargetContextLive({
        canonicalContext: manifest.relatedTargetContextCanonicalJson,
        expectedExecutionId: request.executionId,
        expectedWorkSlotId: request.workSlotId,
        expectedHeadSha: authorization.headSha,
        expectedReviewRevisionHash: authorization.reviewRevisionHash,
        assignedPaths: assignment.paths,
        ...(manifest.manifestVersion === 3
          ? { promptText: promptText! }
          : { ruleText: request.ruleText }),
        source,
        history: input.history,
        scope,
      }))
    )
      return denied();
    // A request-local SCM proof cannot remain fresh while waiting indefinitely
    // for transaction locks; publication independently checks SCM again.
    const observedAt = input.clock.now().getTime();
    if (!Number.isFinite(observedAt)) return denied();
    return {
      guard: {
        lock: async (rawTx: unknown) => {
          if (
            !rawTx ||
            typeof rawTx !== "object" ||
            Reflect.get(rawTx, "$connect") !== undefined ||
            typeof Reflect.get(rawTx, "$queryRaw") !== "function"
          )
            return denied();
          const tx = rawTx as import("@prisma/client").Prisma.TransactionClient;
          const locked = await input.authority.lockV4CommandAuthority(
            tx,
            principal,
            authorization,
            github ? { github } : { gitlab: gitlab! },
          );
          if (!locked) return denied();
          try {
            await tx.$queryRaw`SELECT "activeExecutionId" FROM "ReviewExecutionStreamV2" WHERE "workspaceId"=${scope.workspaceId} AND "repositoryConnectionId"=${scope.repositoryConnectionId} AND "scmRepositoryIdentityId"=${scope.scmRepositoryIdentityId} AND "pullRequestNumber"=${scope.pullRequestNumber} FOR UPDATE`;
            await tx.$queryRaw`SELECT "executionId" FROM "ReviewExecutionV2" WHERE "executionId"=${request.executionId} FOR UPDATE`;
            await tx.$queryRaw`SELECT "workSlotId" FROM "ReviewExecutionWorkSlotV2" WHERE "executionId"=${request.executionId} AND "workSlotId"=${request.workSlotId} FOR UPDATE`;
            await tx.$queryRaw`SELECT "producerReleaseId" FROM "ProducerRelease" WHERE "producerReleaseId"=${authorization.producerReleaseId} FOR SHARE`;
            await assertNoUnknownRelatedTargetEffect(tx, {
              scope,
              providerInvocationKey: request.providerInvocationKey,
              providerVoteIdentityHash: request.providerVoteIdentityHash,
            });
            const execution = await tx.reviewExecutionV2.findUnique({
              where: { executionId: request.executionId },
            });
            const slots = await tx.reviewExecutionWorkSlotV2.findMany({
              where: { executionId: request.executionId },
              orderBy: { planOrdinal: "asc" },
            });
            const slot = slots.find(
              (row) => row.workSlotId === request.workSlotId,
            );
            const stream = await tx.reviewExecutionStreamV2.findUnique({
              where: {
                workspaceId_repositoryConnectionId_scmRepositoryIdentityId_pullRequestNumber:
                  scope,
              },
            });
            const release = await tx.producerRelease.findUnique({
              where: { producerReleaseId: authorization.producerReleaseId },
            });
            if (
              !execution ||
              !slot ||
              !stream ||
              !release ||
              release.state !== "registered" ||
              !isRelatedTargetReleaseAttested(
                release,
                authorization,
                request.providerVoteIdentityHash,
                qualifiedV2,
              ) ||
              release.schemaDigest !== authorization.schemaDigest ||
              release.producerReleaseId !== execution.producerReleaseId ||
              execution.authorizationId !== authorization.authorizationId ||
              execution.workspaceId !== scope.workspaceId ||
              execution.repositoryConnectionId !==
                scope.repositoryConnectionId ||
              execution.scmRepositoryIdentityId !==
                scope.scmRepositoryIdentityId ||
              execution.pullRequestNumber !== scope.pullRequestNumber ||
              execution.headSha !== authorization.headSha ||
              execution.reviewRevisionHash !==
                authorization.reviewRevisionHash ||
              execution.mutationEpoch !== authorization.mutationEpoch ||
              stream.activeExecutionId !== execution.executionId ||
              stream.lastAllocatedGeneration !== execution.generation ||
              stream.currentHeadSha !== execution.headSha ||
              stream.currentReviewRevisionHash !==
                execution.reviewRevisionHash ||
              !["planned", "running"].includes(execution.state) ||
              slot.taskKind !== "finding_discovery" ||
              slot.providerKind !== manifest.providerKind ||
              slot.providerVoteIdentityHash !==
                request.providerVoteIdentityHash ||
              !authorization.providerVoteLanes.some(
                (lane) =>
                  lane.providerVoteIdentityHash ===
                    slot.providerVoteIdentityHash &&
                  lane.providerKind === manifest.providerKind,
              ) ||
              !execution.assignmentManifestJson ||
              !execution.assignmentManifestHash ||
              slots.some((row, index) => row.planOrdinal !== index)
            )
              return denied();
            const plan = validateReviewAssignmentManifest(
              execution.assignmentManifestJson,
              slots.map((row) => row.workSlotId),
            );
            const canonical = canonicalReviewAssignmentManifestJson(plan);
            const planSlots = slots.map((row) => ({
              workSlotId: row.workSlotId,
              taskKind: row.taskKind,
              providerKind: row.providerKind,
              providerVoteIdentityHash: row.providerVoteIdentityHash,
              shardKey: row.shardKey,
              required: row.required,
              attemptBudget: row.attemptBudget,
              retryPolicyVersion: row.retryPolicyVersion,
            })) as unknown as readonly ReviewWorkSlotPlan[];
            const currentAssignment = plan.assignments.find(
              (item) => item.workSlotId === request.workSlotId,
            );
            if (
              !currentAssignment ||
              canonicalJson(currentAssignment.paths) !==
                canonicalJson(assignment.paths) ||
              hash(canonicalReviewAssignmentManifestHashPreimage(canonical)) !==
                execution.assignmentManifestHash ||
              hash(
                canonicalReviewExecutionPlanHashPreimage({
                  assignmentManifestHash: execution.assignmentManifestHash,
                  compatibilityKey: execution.compatibilityKey,
                  reviewRevisionHash: execution.reviewRevisionHash,
                  workSlots: planSlots,
                }),
              ) !== execution.planHash
            )
              return denied();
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
                    providerKind:
                      manifest.providerKind === "codex"
                        ? ReviewProviderKind.Codex
                        : ReviewProviderKind.Ocr,
                    taskKind: ReviewTaskKind.CodeReview,
                  },
                ],
              },
            });
            if (
              !safety.effectAllowed ||
              safety.safetyDecisionHash !== request.leaseSafetyDecisionHash
            )
              return denied();

            return {
              validate: async (
                inner: unknown,
                result: import("@reviewrouter/features-review-executions").ReviewInvocationLeaseAcquireResult,
              ) => {
                if (inner !== tx) return denied();
                const [sample] = await tx.$queryRaw<
                  readonly { now: Date }[]
                >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
                if (!sample) return denied();
                const now = Math.max(
                  sample.now.getTime(),
                  input.clock.now().getTime(),
                );
                locked.assert(now);
                if (
                  now >= locked.authorization.maxExpiresAtMs ||
                  now >= execution.executionDeadlineAt.getTime() ||
                  now >= observedAt + 30_000
                )
                  return denied();
                if (!result.lease) return;
                await tx.$queryRaw`SELECT "leaseId" FROM "ReviewInvocationLeaseV2" WHERE "leaseId" = ${result.lease.leaseId} FOR SHARE`;
                const persisted = await tx.reviewInvocationLeaseV2.findUnique({
                  where: { leaseId: result.lease.leaseId },
                });
                const current = await tx.reviewExecutionWorkSlotV2.findUnique({
                  where: {
                    executionId_workSlotId: {
                      executionId: request.executionId,
                      workSlotId: request.workSlotId,
                    },
                  },
                });
                if (
                  !persisted ||
                  persisted.state !== "active" ||
                  persisted.executionId !== request.executionId ||
                  persisted.executionGeneration !== execution.generation ||
                  persisted.workSlotId !== request.workSlotId ||
                  persisted.authorizationId !== authorization.authorizationId ||
                  persisted.producerReleaseId !==
                    authorization.producerReleaseId ||
                  persisted.mutationEpoch !== authorization.mutationEpoch ||
                  persisted.reviewRevisionHash !==
                    authorization.reviewRevisionHash ||
                  persisted.purpose !== "provider_execution" ||
                  persisted.providerInvocationKey !==
                    identity.providerInvocationKey ||
                  persisted.preparedManifestKey !== identity.manifestKey ||
                  persisted.preparedManifestCanonicalJson !==
                    request.manifestCanonicalJson ||
                  persisted.providerVoteIdentityHash !==
                    request.providerVoteIdentityHash ||
                  persisted.acquireRequestIdHash !== hash(request.requestId) ||
                  persisted.ownerIdHash !== request.ownerIdHash ||
                  persisted.fencingToken !== result.lease.fencingToken ||
                  persisted.leaseCapabilityId !==
                    result.lease.leaseCapabilityId ||
                  persisted.expiresAt.getTime() <= now ||
                  current?.state !== "leased" ||
                  current.activeLeaseId !== result.lease.leaseId
                )
                  return denied();
              },
              close: () => locked.close(),
            };
          } catch (error) {
            locked.close();
            throw error;
          }
        },
      },
    };
  };
}

/** Same scope advisory lock as lease acquisition must be held by the caller.
 * Any previous lease or tombstone is unknown until a durable effect receipt exists. */
export async function assertNoUnknownRelatedTargetEffect(
  tx: import("@prisma/client").Prisma.TransactionClient,
  input: Readonly<{
    scope: {
      workspaceId: string;
      repositoryConnectionId: string;
      scmRepositoryIdentityId: string;
      pullRequestNumber: number;
    };
    providerInvocationKey: string;
    providerVoteIdentityHash: string;
  }>,
): Promise<void> {
  const { scope } = input;
  const prior = await tx.$queryRaw<readonly { leaseId: string }[]>`
    SELECT "leaseId"
    FROM "ReviewInvocationLeaseV2" WHERE "workspaceId"=${scope.workspaceId}
      AND "repositoryConnectionId"=${scope.repositoryConnectionId}
      AND "scmRepositoryIdentityId"=${scope.scmRepositoryIdentityId} AND "pullRequestNumber"=${scope.pullRequestNumber}
      AND "providerInvocationKey"=${input.providerInvocationKey} AND "providerVoteIdentityHash"=${input.providerVoteIdentityHash}
    FOR SHARE`;
  const tombstoneKey = createHash("sha256")
    .update("rr.review-invocation-lease-tombstone.v1\0")
    .update(input.providerInvocationKey)
    .digest("hex");
  const tombstone = await tx.reviewInvocationLeaseTombstoneV2.findFirst({
    where: { providerInvocationKeyHash: tombstoneKey },
    select: { leaseId: true },
  });
  if (tombstone || prior.length > 0)
    throw failure(
      409,
      ReviewActionV2ProtocolErrorCode.AmbiguousOutcome,
      "related_target_effect_unknown",
    );
}
