import { createHash } from "node:crypto";
import {
  buildProviderInvocationIdentity,
  normalizeProviderInvocationManifest,
  prepareReviewObservationPayload,
  ReviewTaskKind as EvidenceTaskKind,
  serializeProviderInvocationManifestCanonicalWireJson,
} from "@reviewrouter/features-review-evidence";
import type { PrismaReviewObservationStore } from "@reviewrouter/features-review-evidence/composition";
import {
  canonicalReviewAssignmentManifestHashPreimage,
  canonicalReviewAssignmentManifestJson,
  canonicalReviewExecutionPlanHashPreimage,
  ReviewObservationAttachmentKind,
  validateReviewAssignmentManifest,
  type ReviewExecutionQueryPort,
  type ReviewExecutionSnapshot,
} from "@reviewrouter/features-review-executions";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import {
  deriveRelatedTargetFindingDecisions,
  extractUniqueReviewFindingFingerprint,
  type RelatedTargetFindingComparison,
  type ReviewPublicationPermitIdentity,
} from "@reviewrouter/features-review-publishing/v2";
import {
  parseRelatedTargetContextV1,
  verifyRelatedTargetContextLive,
} from "@reviewrouter/features-review-publishing/v2/composition";
import type { createRelatedTargetVotePolicyReader } from "./review-related-target-vote-policy";

const hash = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex");
type LiveInput = Parameters<typeof verifyRelatedTargetContextLive>[0];
type Dependencies = Readonly<{
  observations: Pick<
    PrismaReviewObservationStore,
    "findRelatedTargetForVerification" | "findById"
  >;
  executions: Pick<ReviewExecutionQueryPort, "findLease">;
  sourceForProvider: (
    provider: "github" | "gitlab",
  ) => LiveInput["source"] | null;
  history: LiveInput["history"];
  readVotePolicy: ReturnType<typeof createRelatedTargetVotePolicyReader>;
}>;

type LedgerRow = Readonly<{
  observationId: string;
  findingIndex: number;
  sourceFindingId: string;
  status: "same" | "new" | "uncertain" | "ambiguous" | "filtered";
  targetId?: string;
  lineageId?: string;
}>;

/** Staged read-only check. This result alone never grants publication authority. */
export function createRelatedTargetPublicationVerifier(
  dependencies: Dependencies,
) {
  return async (
    input: Readonly<{
      provider: "github" | "gitlab";
      permit: ReviewPublicationPermitIdentity;
      snapshot: ReviewExecutionSnapshot;
    }>,
  ): Promise<boolean> => {
    try {
      const { permit, snapshot } = input;
      const execution = snapshot.execution,
        artifact = snapshot.artifact;
      if (
        !artifact ||
        artifact.projectionHash !== permit.projectionHash ||
        execution.executionId !== permit.executionId ||
        execution.generation !== permit.generation ||
        execution.authorizationId !== permit.authorizationId ||
        execution.producerReleaseId !== permit.producerReleaseId ||
        execution.workspaceId !== permit.workspaceId ||
        execution.repositoryConnectionId !== permit.repositoryConnectionId ||
        execution.scmRepositoryIdentityId !== permit.scmRepositoryIdentityId ||
        execution.pullRequestNumber !== permit.pullRequestNumber ||
        execution.revision.headSha !== permit.reviewedHeadSha ||
        execution.revision.reviewRevisionHash !== permit.reviewRevisionHash ||
        !execution.assignmentManifestCanonicalJson ||
        !execution.assignmentManifestHash
      )
        return false;
      const assignmentJson = execution.assignmentManifestCanonicalJson;
      const assignment = validateReviewAssignmentManifest(
        JSON.parse(assignmentJson),
        execution.workSlots.map((slot) => slot.workSlotId),
      );
      if (
        canonicalReviewAssignmentManifestJson(assignment) !== assignmentJson ||
        hash(canonicalReviewAssignmentManifestHashPreimage(assignmentJson)) !==
          execution.assignmentManifestHash ||
        hash(
          canonicalReviewExecutionPlanHashPreimage({
            assignmentManifestHash: execution.assignmentManifestHash,
            compatibilityKey: execution.compatibilityKey,
            reviewRevisionHash: execution.revision.reviewRevisionHash,
            workSlots: execution.workSlots,
          }),
        ) !== execution.planHash
      )
        return false;
      const projection: unknown = JSON.parse(artifact.projectionEnvelopeJson);
      if (
        !projection ||
        typeof projection !== "object" ||
        Array.isArray(projection)
      )
        return false;
      const root = projection as Record<string, unknown>;
      if (
        canonicalJson(root as never) !== artifact.projectionEnvelopeJson ||
        hash(artifact.projectionEnvelopeJson) !== permit.projectionHash
      )
        return false;
      if (
        !Array.isArray(root.authoritativeObservationIds) ||
        !Array.isArray(root.relatedTargetSourceLedger) ||
        !Array.isArray(root.occurrences)
      )
        return false;
      const authoritative = new Set(root.authoritativeObservationIds);
      if (
        authoritative.size !== root.authoritativeObservationIds.length ||
        root.authoritativeObservationIds.some(
          (id) => typeof id !== "string" || !id,
        )
      )
        return false;
      const source = dependencies.sourceForProvider(input.provider);
      if (!source || source.provider !== input.provider) return false;
      const scope = {
        workspaceId: permit.workspaceId,
        repositoryConnectionId: permit.repositoryConnectionId,
        scmRepositoryIdentityId: permit.scmRepositoryIdentityId,
        pullRequestNumber: permit.pullRequestNumber,
      };
      const findings: RelatedTargetFindingComparison[] = [];
      const acceptedVotes = new Set<string>();
      const targets = new Map<string, string>();
      const v2Ids = new Set<string>();
      for (const ref of snapshot.observationRefs) {
        const observation =
          await dependencies.observations.findRelatedTargetForVerification(
            ref.observationId,
          );
        if (!observation) {
          const legacy = await dependencies.observations.findById(
            ref.observationId,
          );
          // A required-context release cannot mix in an unchecked discovery
          // lane; lifecycle-only evidence still follows its existing gate.
          if (
            !legacy ||
            legacy.taskKindSet.includes(EvidenceTaskKind.FindingDiscovery)
          )
            return false;
          continue;
        }
        if (
          !(
            (observation.manifestVersion === 2 &&
              observation.providerKind === "ocr") ||
            (observation.manifestVersion === 3 &&
              observation.providerKind === "codex")
          ) ||
          observation.observationId !== ref.observationId ||
          v2Ids.has(ref.observationId) ||
          !authoritative.has(ref.observationId) ||
          ref.attachmentKind !== ReviewObservationAttachmentKind.FreshLease ||
          ref.sourceLeaseId !== observation.sourceLeaseId ||
          ref.sourceFencingToken?.toString() !==
            observation.sourceFencingToken ||
          ref.executionId !== execution.executionId ||
          ref.sourceExecutionId !== execution.executionId ||
          ref.workSlotId !== observation.sourceWorkSlotId ||
          ref.providerInvocationKey !== observation.providerInvocationKey ||
          ref.providerVoteIdentityHash !==
            observation.providerVoteIdentityHash ||
          ref.payloadHash !== observation.payloadHash ||
          ref.findingCount !== observation.findingCount ||
          ref.byteCount !== observation.byteCount ||
          observation.sourceExecutionId !== execution.executionId ||
          observation.sourceAuthorizationId !== permit.authorizationId ||
          observation.producerReleaseId !== permit.producerReleaseId ||
          observation.sourceRevision.baseSha !== execution.revision.baseSha ||
          observation.sourceRevision.mergeBaseSha !==
            execution.revision.mergeBaseSha ||
          observation.sourceRevision.headSha !== permit.reviewedHeadSha ||
          observation.sourceRevision.reviewRevisionHash !==
            permit.reviewRevisionHash ||
          observation.sourcePlanHash !== execution.planHash ||
          observation.scope.workspaceId !== scope.workspaceId ||
          observation.scope.repositoryConnectionId !==
            scope.repositoryConnectionId ||
          observation.scope.scmRepositoryIdentityId !==
            scope.scmRepositoryIdentityId ||
          observation.scope.pullRequestNumber !== scope.pullRequestNumber
        )
          return false;
        v2Ids.add(ref.observationId);
        acceptedVotes.add(observation.providerVoteIdentityHash);
        const payload = prepareReviewObservationPayload(observation.payload);
        if (
          hash(payload.canonicalBytes) !== observation.payloadHash ||
          payload.byteCount !== observation.byteCount ||
          payload.findingCount !== observation.findingCount
        )
          return false;
        const lease = await dependencies.executions.findLease(
          observation.sourceLeaseId,
        );
        const slot = execution.workSlots.find(
          (slot) => slot.workSlotId === ref.workSlotId,
        );
        const assigned = assignment.assignments.find(
          (row) => row.workSlotId === ref.workSlotId,
        );
        if (
          !lease ||
          !slot ||
          !assigned ||
          slot.taskKind !== "finding_discovery" ||
          !(
            (slot.providerKind === "ocr" &&
              observation.providerKind === "ocr") ||
            (slot.providerKind === "codex" &&
              observation.providerKind === "codex")
          ) ||
          slot.providerVoteIdentityHash !==
            observation.providerVoteIdentityHash ||
          !lease.preparedManifestCanonicalJson ||
          lease.executionId !== execution.executionId ||
          lease.workSlotId !== slot.workSlotId ||
          lease.authorizationId !== permit.authorizationId ||
          lease.producerReleaseId !== permit.producerReleaseId ||
          lease.executionGeneration !== execution.generation ||
          lease.mutationEpoch !== execution.mutationEpoch ||
          lease.reviewRevisionHash !== execution.revision.reviewRevisionHash ||
          lease.purpose !== "provider_execution" ||
          lease.providerInvocationKey !== observation.providerInvocationKey ||
          lease.providerVoteIdentityHash !==
            observation.providerVoteIdentityHash ||
          lease.attemptId !== observation.attemptId ||
          lease.fencingToken.toString() !== observation.sourceFencingToken ||
          slot.acceptedObservationRefId !== ref.observationRefId
        )
          return false;
        const manifest = normalizeProviderInvocationManifest(
          JSON.parse(lease.preparedManifestCanonicalJson),
        );
        if (
          manifest.manifestVersion !== observation.manifestVersion ||
          !manifest.relatedTargetContextCanonicalJson ||
          serializeProviderInvocationManifestCanonicalWireJson(manifest) !==
            lease.preparedManifestCanonicalJson ||
          manifest.producerReleaseId !== permit.producerReleaseId ||
          manifest.scopeHash !== observation.scope.authorizationScopeHash ||
          manifest.selectedProtocolVersion !==
            observation.selectedProtocolVersion ||
          manifest.requestedModel !== observation.requestedModel ||
          manifest.providerKind !== observation.providerKind ||
          manifest.executionProfile !== observation.executionProfile
        )
          return false;
        const identity = await buildProviderInvocationIdentity(
          { digest: async (bytes) => hash(bytes) },
          {
            manifest,
            providerVoteIdentityHash: observation.providerVoteIdentityHash,
          },
        );
        if (
          identity.manifestKey !== observation.manifestKey ||
          identity.manifestKey !== lease.preparedManifestKey ||
          identity.providerInvocationKey !== observation.providerInvocationKey
        )
          return false;
        const context = parseRelatedTargetContextV1(
          manifest.relatedTargetContextCanonicalJson,
          canonicalJson,
        );
        if (
          manifest.lifecycleTargetSetHash !==
            hash(canonicalJson(context.targets)) ||
          manifest.liveLifecycleStateHash !== context.lifecycleStateHash ||
          !(await verifyRelatedTargetContextLive(
            {
              canonicalContext: manifest.relatedTargetContextCanonicalJson,
              expectedExecutionId: execution.executionId,
              expectedWorkSlotId: slot.workSlotId,
              expectedHeadSha: permit.reviewedHeadSha,
              expectedReviewRevisionHash: permit.reviewRevisionHash,
              assignedPaths: assigned.paths,
              source,
              history: dependencies.history,
              scope,
            },
            canonicalJson,
          ))
        )
          return false;
        for (const target of context.targets) {
          const old = targets.get(target.targetId);
          if (old !== undefined && old !== target.fingerprint) return false;
          targets.set(target.targetId, target.fingerprint);
        }
        for (const [
          findingIndex,
          finding,
        ] of observation.payload.normalizedFindings.entries()) {
          if (!finding.relatedTargetComparisons) return false;
          findings.push({
            observationId: observation.observationId,
            findingIndex,
            providerVoteIdentityHash: observation.providerVoteIdentityHash,
            targetIds: context.targets.map((target) => target.targetId),
            comparisons: finding.relatedTargetComparisons,
          });
        }
      }
      if (!v2Ids.size) return false;
      const votePolicy = await dependencies.readVotePolicy(permit);
      if (
        !votePolicy ||
        !Array.isArray(votePolicy.voteIds) ||
        new Set(votePolicy.voteIds).size !== votePolicy.voteIds.length ||
        !Number.isSafeInteger(votePolicy.inlineMinAgreement) ||
        votePolicy.inlineMinAgreement < 1 ||
        votePolicy.inlineMinAgreement > votePolicy.voteIds.length ||
        [...acceptedVotes].some((vote) => !votePolicy.voteIds.includes(vote))
      )
        return false;
      const decisions = deriveRelatedTargetFindingDecisions({ findings });
      if (
        !decisions ||
        decisions.some(
          (row) => row.kind === "uncertain" || row.kind === "ambiguous",
        )
      )
        return false;
      const voteBySource = new Map(
        findings.map((finding) => [
          JSON.stringify([finding.observationId, finding.findingIndex]),
          finding.providerVoteIdentityHash,
        ]),
      );
      const votesByTarget = new Map<string, Set<string>>();
      for (const decision of decisions)
        if (decision.kind === "same") {
          const vote = voteBySource.get(
            JSON.stringify([decision.observationId, decision.findingIndex]),
          );
          if (!vote) return false;
          const votes =
            votesByTarget.get(decision.targetId) ?? new Set<string>();
          votes.add(vote);
          votesByTarget.set(decision.targetId, votes);
        }
      if (
        [...votesByTarget.values()].some(
          (votes) => votes.size < votePolicy.inlineMinAgreement,
        )
      )
        return false;
      const ledger = root.relatedTargetSourceLedger as LedgerRow[];
      if (ledger.length !== decisions.length) return false;
      const publishing = root.publishing as Record<string, unknown> | undefined;
      if (
        !publishing ||
        !Array.isArray(publishing.inlineReviewChunks) ||
        !Array.isArray(publishing.lifecycle)
      )
        return false;
      const inlineFingerprints = new Set<string>();
      for (const rawChunk of publishing.inlineReviewChunks) {
        if (
          !rawChunk ||
          typeof rawChunk !== "object" ||
          Array.isArray(rawChunk)
        )
          return false;
        const chunk = rawChunk as Record<string, unknown>;
        if (!Array.isArray(chunk.comments)) return false;
        for (const rawComment of chunk.comments) {
          if (
            !rawComment ||
            typeof rawComment !== "object" ||
            Array.isArray(rawComment)
          )
            return false;
          const marker = (rawComment as Record<string, unknown>).marker;
          const fingerprint =
            typeof marker === "string"
              ? extractUniqueReviewFindingFingerprint(marker)
              : null;
          if (!fingerprint || inlineFingerprints.has(fingerprint)) return false;
          inlineFingerprints.add(fingerprint);
          const matches = root.occurrences.filter((value) => {
            if (!value || typeof value !== "object" || Array.isArray(value))
              return false;
            const occurrence = value as Record<string, unknown>;
            return (
              occurrence.lineageId === fingerprint &&
              Array.isArray(occurrence.sourceFindingIds) &&
              occurrence.sourceFindingIds.some((id) =>
                ledger.some(
                  (row) => row?.sourceFindingId === id && row.status === "new",
                ),
              )
            );
          });
          if (matches.length !== 1) return false;
          const matched = matches[0] as Record<string, unknown>;
          const sourceIds = matched.sourceFindingIds as unknown[];
          const votes = new Set<string>();
          for (const row of ledger) {
            if (
              row &&
              sourceIds.includes(row.sourceFindingId) &&
              row.status === "new"
            ) {
              const vote = voteBySource.get(
                JSON.stringify([row.observationId, row.findingIndex]),
              );
              if (!vote || votes.has(vote)) return false;
              votes.add(vote);
            }
          }
          if (votes.size < votePolicy.inlineMinAgreement) return false;
        }
      }
      const sorted = [...decisions].sort((a, b) =>
        a.observationId < b.observationId
          ? -1
          : a.observationId > b.observationId
            ? 1
            : a.findingIndex - b.findingIndex,
      );
      const matchedTargets = new Map<string, unknown>();
      for (const [index, decision] of sorted.entries()) {
        const row = ledger[index];
        if (
          !row ||
          row.observationId !== decision.observationId ||
          row.findingIndex !== decision.findingIndex ||
          row.sourceFindingId !==
            `rr:finding:${hash(`${row.observationId}\0${row.findingIndex}`).slice(0, 40)}`
        )
          return false;
        if (decision.kind !== "same" && decision.kind !== "different")
          return false;
        const allowedKeys =
          decision.kind === "same"
            ? "findingIndex,lineageId,observationId,sourceFindingId,status,targetId"
            : "findingIndex,observationId,sourceFindingId,status";
        if (
          Object.keys(row).sort().join(",") !== allowedKeys ||
          row.status !== (decision.kind === "same" ? "same" : "new")
        )
          return false;
        const matches = root.occurrences.filter((value) => {
          if (!value || typeof value !== "object" || Array.isArray(value))
            return false;
          const occurrence = value as Record<string, unknown>;
          return (
            Array.isArray(occurrence.sourceFindingIds) &&
            occurrence.sourceFindingIds.includes(row.sourceFindingId) &&
            Array.isArray(occurrence.observationIds) &&
            occurrence.observationIds.includes(row.observationId)
          );
        });
        if (matches.length !== 1) return false;
        const occurrence = matches[0] as Record<string, unknown>;
        if (decision.kind === "same") {
          const previous = matchedTargets.get(decision.targetId);
          if (previous && previous !== occurrence) return false;
          matchedTargets.set(decision.targetId, occurrence);
          const fingerprint = targets.get(decision.targetId);
          if (
            !fingerprint ||
            row.targetId !== decision.targetId ||
            row.lineageId !== fingerprint ||
            occurrence.lineageId !== fingerprint ||
            (occurrence.state !== "reconfirmed" &&
              occurrence.state !== "changed")
          )
            return false;
          if (inlineFingerprints.has(fingerprint)) return false;
          if (
            publishing.lifecycle.some(
              (item) =>
                item &&
                typeof item === "object" &&
                (item as Record<string, unknown>).targetId ===
                  decision.targetId &&
                (item as Record<string, unknown>).verdict === "resolved",
            )
          )
            return false;
        } else if (occurrence.state !== "new") return false;
      }
      return true;
    } catch {
      return false;
    }
  };
}
