import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { findingPairCanonicalJson } from "../domain/review-finding-pair-commitment";
import {
  findingPairFindingHash,
  findingPairTargetHash,
} from "../infrastructure/finding-pair-digest";
import { PrismaReviewFindingPairCommitmentRepository } from "../infrastructure/prisma/prisma-review-finding-pair-commitment-repository";

vi.mock("../infrastructure/prisma/prisma-review-run-control-mappers", () => ({
  reviewRunAuthorizationToDomain: (value: unknown) => value,
}));
const guard = vi.hoisted(() =>
  vi.fn<(transaction: unknown, scopes: unknown) => Promise<void>>(
    async () => {},
  ),
);
vi.mock("@reviewrouter/platform-db", () => ({
  acquireCurrentScopeGuards: guard,
}));
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
function fixture() {
  const now = Date.now();
  const future = new Date(now + 60_000);
  const target = {
    targetId: "target:1",
    fingerprint: "marker:1",
    originalLine: 1,
  };
  const finding = { message: "one exact finding", placementConfidence: 0.75 };
  const payload = {
    payloadVersion: 2,
    normalizedFindings: [finding],
    normalizedLifecycleRevalidations: [],
    safeUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
  };
  const payloadHash = hash(findingPairCanonicalJson(payload));
  const byteCount = new TextEncoder().encode(
    findingPairCanonicalJson(payload),
  ).byteLength;
  const commitment = {
    version: 1,
    executionId: "exec:1",
    workSlotId: "pair:1",
    reviewRevisionHash: hash("revision"),
    headSha: "a".repeat(40),
    staticPlanHash: hash("plan"),
    inventoryHash: hash("inventory"),
    pairs: [
      {
        observationId: "observation:1",
        payloadHash,
        findingIndex: 0,
        findingHash: findingPairFindingHash(finding),
        targetId: target.targetId,
        fingerprint: target.fingerprint,
        targetStateHash: findingPairTargetHash(target),
      },
    ],
  };
  const scope = {
    workspaceId: "workspace:1",
    repositoryConnectionId: "connection:1",
    scmRepositoryIdentityId: "repo:1",
    pullRequestNumber: 1,
  };
  const auth = {
    ...scope,
    authorizationId: "auth:1",
    producerReleaseId: "release:1",
    mutationEpoch: 1n,
    state: "active",
    expiresAt: future,
    maxExpiresAt: future,
    headSha: commitment.headSha,
    reviewRevisionHash: commitment.reviewRevisionHash,
  };
  const execution = {
    ...scope,
    executionId: commitment.executionId,
    authorizationId: auth.authorizationId,
    producerReleaseId: auth.producerReleaseId,
    mutationEpoch: 1n,
    generation: 1n,
    executionDeadlineAt: future,
    retainUntil: future,
    state: "running",
    headSha: auth.headSha,
    reviewRevisionHash: auth.reviewRevisionHash,
    planHash: commitment.staticPlanHash,
    assignmentManifestJson: {
      lifecyclePlan: {
        inventoryHash: commitment.inventoryHash,
        targets: [target],
      },
      pairPlan: {
        inventoryHash: commitment.inventoryHash,
        assignment: { workSlotId: commitment.workSlotId },
        targets: [target],
      },
      assignments: [{ workSlotId: commitment.workSlotId, paths: [] }],
    },
  };
  const slot = {
    executionId: commitment.executionId,
    workSlotId: commitment.workSlotId,
    providerVoteIdentityHash: hash("vote"),
    taskKind: "finding_pair_verification",
    required: false,
    attemptBudget: 1,
    state: "leased",
    activeLeaseId: "lease:1",
  };
  const lease = {
    ...scope,
    leaseId: "lease:1",
    leaseCapabilityId: "cap:1",
    ownerIdHash: hash("owner"),
    fencingToken: 7n,
    executionId: execution.executionId,
    executionGeneration: 1n,
    authorizationId: auth.authorizationId,
    producerReleaseId: auth.producerReleaseId,
    reviewRevisionHash: auth.reviewRevisionHash,
    mutationEpoch: 1n,
    workSlotId: slot.workSlotId,
    providerVoteIdentityHash: slot.providerVoteIdentityHash,
    purpose: "provider_execution",
    sourceObservationId: null,
    attemptOrdinal: 1,
    state: "active",
    expiresAt: future,
  };
  const discoverySlot = {
    executionId: execution.executionId,
    workSlotId: "review:1",
    taskKind: "finding_discovery",
    providerKind: "ocr",
    providerVoteIdentityHash: hash("vote"),
    state: "satisfied",
    acceptedObservationRefId: "ref:1",
  };
  const ref = {
    executionId: execution.executionId,
    workSlotId: discoverySlot.workSlotId,
    observationRefId: "ref:1",
    observationId: "observation:1",
    providerVoteIdentityHash: hash("vote"),
    providerInvocationKey: hash("source-invocation"),
    attachmentKind: "fresh_lease",
    sourceExecutionId: execution.executionId,
    sourceLeaseId: "source-lease:1",
    sourceFencingToken: 9n,
    byteCount,
    findingCount: 1,
    payloadHash,
  };
  const observation = {
    ...scope,
    observationId: ref.observationId,
    providerKind: "ocr",
    providerVoteIdentityHash: hash("vote"),
    providerInvocationKey: hash("source-invocation"),
    sourceExecutionId: execution.executionId,
    sourceWorkSlotId: ref.workSlotId,
    sourceAuthorizationId: auth.authorizationId,
    sourceHeadSha: auth.headSha,
    sourceReviewRevisionHash: auth.reviewRevisionHash,
    sourcePlanHash: execution.planHash,
    sourceLeaseId: "source-lease:1",
    sourceFencingToken: 9n,
    producerReleaseId: auth.producerReleaseId,
    attemptId: "attempt:1",
    manifestKey: hash("source-manifest"),
    byteCount,
    findingCount: 1,
    taskKindSet: ["finding_discovery"],
    payloadHash,
    payloadJson: payload,
  };
  const sourceLease = {
    ...scope,
    leaseId: "source-lease:1",
    executionId: execution.executionId,
    executionGeneration: execution.generation,
    workSlotId: discoverySlot.workSlotId,
    authorizationId: auth.authorizationId,
    producerReleaseId: auth.producerReleaseId,
    reviewRevisionHash: auth.reviewRevisionHash,
    mutationEpoch: 1n,
    providerVoteIdentityHash: hash("vote"),
    providerInvocationKey: hash("source-invocation"),
    fencingToken: 9n,
    attemptId: "attempt:1",
    preparedManifestKey: hash("source-manifest"),
    state: "released",
    purpose: "provider_execution",
  };
  let saved: Record<string, unknown> | null = null;
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) =>
      strings.join("").includes("clock_timestamp") ? [{ now: new Date() }] : [],
    reviewRunAuthorization: { findUnique: async () => auth },
    reviewExecutionV2: { findUnique: async () => execution },
    reviewExecutionStreamV2: {
      findUnique: async () => ({
        activeExecutionId: execution.executionId,
        lastAllocatedGeneration: 1n,
        currentHeadSha: auth.headSha,
        currentReviewRevisionHash: auth.reviewRevisionHash,
      }),
    },
    reviewInvocationLeaseV2: {
      findUnique: async ({ where }: { where: { leaseId: string } }) =>
        where.leaseId === sourceLease.leaseId ? sourceLease : lease,
    },
    reviewExecutionWorkSlotV2: {
      findUnique: async () => slot,
      findMany: async () => [discoverySlot],
    },
    producerRelease: { findUnique: async () => ({ state: "registered" }) },
    reviewMutationAuthority: {
      findUnique: async () => ({ mode: "v2_active", epoch: 1n }),
    },
    reviewExecutionObservationRefV2: { findMany: async () => [ref] },
    reviewEvidenceObservation: { findMany: async () => [observation] },
    reviewFindingPairCommitmentV1: {
      findUnique: async () => saved,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        saved = data;
        return data;
      },
    },
  };
  const prisma = {
    ...tx,
    $transaction: async (fn: (arg: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaClient;
  const repository = new PrismaReviewFindingPairCommitmentRepository(prisma, {
    lockSelection: async () => true,
    validateFrozenPlan: () => true,
    validateFrozenCapability: () => true,
  });
  const authority = {
    authorizationId: auth.authorizationId,
    workspaceId: auth.workspaceId,
    repositoryConnectionId: auth.repositoryConnectionId,
    leaseId: lease.leaseId,
    leaseCapabilityId: lease.leaseCapabilityId,
    ownerIdHash: lease.ownerIdHash,
    fencingToken: lease.fencingToken,
  };
  return {
    repository,
    authority,
    commitment,
    auth,
    execution,
    slot,
    lease,
    discoverySlot,
    observation,
    target,
  };
}

describe("pair commitment repository gates (transaction adapter)", () => {
  it("snapshots authority before guard await and uses the same scope throughout", async () => {
    const f = fixture();
    let lockedScope: unknown;
    guard.mockImplementationOnce(async (_tx, scopes) => {
      lockedScope = scopes;
      Object.assign(f.authority, {
        workspaceId: "other-workspace",
        repositoryConnectionId: "other-repository",
        authorizationId: "other-auth",
        leaseId: "other-lease",
      });
    });
    expect((await f.repository.commit(f.authority, f.commitment)).status).toBe(
      "created",
    );
    expect(lockedScope).toEqual([
      {
        scope: "repository",
        mode: "shared",
        workspaceId: "workspace:1",
        repositoryId: "connection:1",
      },
    ]);
  });

  it("creates once, restores the same binding, and refuses changed content", async () => {
    const { repository, authority, commitment } = fixture();
    const first = await repository.commit(authority, commitment);
    expect(first.status).toBe("created");
    expect((await repository.commit(authority, commitment)).status).toBe(
      "restored",
    );
    expect(
      await repository.read(
        authority.authorizationId,
        commitment.executionId,
        commitment.workSlotId,
      ),
    ).toMatchObject({ commitmentHash: first.commitmentHash });
    expect(
      await repository.read(
        "other",
        commitment.executionId,
        commitment.workSlotId,
      ),
    ).toBeNull();
    await expect(
      repository.commit(authority, {
        ...commitment,
        pairs: [{ ...commitment.pairs[0]!, findingHash: hash("other") }],
      }),
    ).rejects.toThrow("finding_pair_commitment_invalid");
  });
  it("rejects stale lease, revoked authorization, pending discovery and changed head", async () => {
    for (const mutate of [
      (f: ReturnType<typeof fixture>) => {
        f.lease.fencingToken = 8n;
      },
      (f: ReturnType<typeof fixture>) => {
        f.auth.state = "revoked";
      },
      (f: ReturnType<typeof fixture>) => {
        f.discoverySlot.state = "pending";
      },
      (f: ReturnType<typeof fixture>) => {
        f.execution.headSha = "b".repeat(40);
      },
      (f: ReturnType<typeof fixture>) => {
        f.observation.workspaceId = "other";
      },
    ]) {
      const f = fixture();
      mutate(f);
      await expect(
        f.repository.commit(f.authority, f.commitment),
      ).rejects.toThrow();
    }
  });
  it("rejects a target outside the pair plan even when it exists in lifecycle inventory", async () => {
    const f = fixture();
    f.execution.assignmentManifestJson.pairPlan.targets = [];
    await expect(
      f.repository.commit(f.authority, f.commitment),
    ).rejects.toThrow();
  });
});
