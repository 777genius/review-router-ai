import { createHash } from "node:crypto";
import {
  buildFindingPairRequestV1,
  type ReviewLifecycleTargetWitness,
} from "@reviewrouter/shared";
import {
  canonicalJson,
  parseFindingPairCommitment,
} from "@reviewrouter/features-review-run-control";
import type {
  FindingPairCommitmentAuthority,
  PrismaReviewFindingPairCommitmentRepository,
} from "@reviewrouter/features-review-run-control/composition";
import { readVerifiedFindingPairLiveSource } from "./review-finding-pair-live-source";

type LiveInput = Parameters<typeof readVerifiedFindingPairLiveSource>[0];

/** Server-internal preparation only. Caller must verify bearer and signed lease,
 * and supply actual SCM/history adapters. A returned result is transient: the
 * transaction has ended and SCM may change. It conveys no reservation or right
 * to dispatch. Byte arrays remain mutable: verify their hashes and recheck
 * authority, SCM and history at the actual effect boundary. */
export async function prepareFindingPairRequest(
  input: Readonly<{
    repository: PrismaReviewFindingPairCommitmentRepository;
    authority: FindingPairCommitmentAuthority;
    commitment: unknown;
    source: LiveInput["source"];
    history: LiveInput["history"];
  }>,
): Promise<Readonly<{
  commitmentHash: string;
  engineWireBytes: Uint8Array;
  upstreamWireBytes: Uint8Array;
  engineWireHash: string;
  upstreamWireHash: string;
  outputTokenCap: number;
}> | null> {
  try {
    // Capture caller-controlled objects before the first await. The repository
    // independently validates each authority field and the commitment.
    const a = input.authority;
    const authority = Object.freeze({
      authorizationId: a.authorizationId,
      workspaceId: a.workspaceId,
      repositoryConnectionId: a.repositoryConnectionId,
      leaseId: a.leaseId,
      leaseCapabilityId: a.leaseCapabilityId,
      ownerIdHash: a.ownerIdHash,
      fencingToken: a.fencingToken,
    });
    const commitment = parseFindingPairCommitment(input.commitment);
    const repository = input.repository,
      source = input.source,
      history = input.history;
    const before = await repository.readForRequestV7(authority, commitment);
    // The wire builder supports at most eight pairs. Reject before SCM I/O.
    if (before.pairs.length < 1 || before.pairs.length > 8) return null;
    const claims: NonNullable<
      Awaited<ReturnType<typeof readVerifiedFindingPairLiveSource>>
    >[] = [];
    for (const pair of before.pairs) {
      const claim = await readVerifiedFindingPairLiveSource({
        source,
        history,
        scope: before.route.scope,
        expectedHead: commitment.headSha,
        witness: pair.target as ReviewLifecycleTargetWitness,
        maxPromptBytes: before.route.maxPromptBytes,
      });
      if (!claim) return null;
      claims.push(claim);
    }
    const after = await repository.readForRequestV7(authority, commitment);
    if (canonicalJson(before) !== canonicalJson(after)) return null;
    const request = buildFindingPairRequestV1({
      version: 1,
      normalization: after.route.normalization,
      model: after.route.model,
      maxPromptBytes: after.route.maxPromptBytes,
      maxOutputTokens: after.route.maxOutputTokens,
      pairs: after.pairs.map((pair, index) => ({
        targetId: after.commitment.pairs[index]!.targetId,
        observationId: after.commitment.pairs[index]!.observationId,
        findingIndex: after.commitment.pairs[index]!.findingIndex,
        oldClaim: claims[index],
        finding: pair.finding,
      })),
    });
    const engineWireBytes = new Uint8Array(request.engineWireBytes);
    const upstreamWireBytes = new Uint8Array(request.upstreamWireBytes);
    const digest = (bytes: Uint8Array) =>
      createHash("sha256").update(bytes).digest("hex");
    return Object.freeze({
      commitmentHash: after.commitmentHash,
      engineWireBytes,
      upstreamWireBytes,
      engineWireHash: digest(engineWireBytes),
      upstreamWireHash: digest(upstreamWireBytes),
      outputTokenCap: request.outputTokenCap,
    });
  } catch {
    return null;
  }
}
