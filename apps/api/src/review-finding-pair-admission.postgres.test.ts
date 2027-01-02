import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  findingPairPlanContract,
  findingPairPlanDescriptorDigest,
  reviewerPlanDescriptorDigest,
} from "@reviewrouter/shared";
import { PrismaActionControlPlaneRepository } from "@reviewrouter/features-action-control-plane";
import {
  PrismaProviderAccountRepository,
  selectBinding,
} from "@reviewrouter/features-provider-accounts";
import {
  parseReviewConfigurationStrict,
  saveReviewConfiguration,
} from "@reviewrouter/features-review-config";
import { PrismaReviewConfigurationRepository } from "@reviewrouter/features-review-config/composition";
import {
  canonicalJson,
  createReviewRunRuntimeSnapshotV6,
  parseReviewRunRuntimeSnapshot,
  type ReviewRunAuthorizationCandidate,
} from "@reviewrouter/features-review-run-control";
import {
  workspacePolicyFixture,
  systemPolicyWriteFixture,
} from "../../../packages/features/review-config/src/tests/current-policy-fixture";
import { createReviewDispatchDatabaseFixture } from "./test-support/review-dispatch-database-fixture";
import { findingPairRequestedRouteHash } from "./review-finding-pair-capability";
import {
  ProductionReviewRunRuntimeSnapshot,
  reviewRunGatewayAllocationPreparationIdentity,
} from "./review-run-runtime-snapshot";

const url = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const pg = url ? describe : describe.skip;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

pg("V6 admission profile on PostgreSQL", () => {
  it("admits the locked attested policy and rejects an altered capability", async () => {
    const prefix = `pair-admission-${randomUUID()}`;
    const profile = {
      extensionId: findingPairPlanContract.extensionId,
      descriptorDigest:
        findingPairPlanDescriptorDigest as typeof findingPairPlanDescriptorDigest,
      policyDigest: hash("policy"),
      outputSchemaDigest: hash("schema"),
    };
    const agent = {
      profileRef: "codex-approved",
      agentKind: "codex",
      binarySha256: "a".repeat(64),
      packageVersion: "1.2.3",
      modelTransports: ["account_gateway"],
      contextGateway: true,
      cancellation: true,
    };
    const fixture = await createReviewDispatchDatabaseFixture(url!, prefix, {
      skipInitialLease: true,
      findingPairProfile: profile,
      agentProfilesJson: JSON.stringify([agent]),
      reviewerPlanProfile: {
        planVersion: 2,
        descriptorDigest: reviewerPlanDescriptorDigest,
      },
    });
    const { prisma, scope } = fixture;
    try {
      const connection = await prisma.providerAccountConnection.create({
        data: {
          ownerWorkspaceId: scope.workspaceId,
          gatewayAccountRef: `${prefix}-account`,
          profileRef: "mimo-responses-v1",
          displayName: "Test",
          state: "active",
          authorizationEpochMirror: 1n,
        },
      });
      const binding = await prisma.workspaceAccountBinding.create({
        data: {
          workspaceId: scope.workspaceId,
          connectionId: connection.id,
          state: "active",
        },
      });
      const config = parseReviewConfigurationStrict({
        ...workspacePolicyFixture,
        providers: [
          {
            kind: "codex",
            authMode: "codex_account_gateway",
            model: "mimo-v2-pro",
            reasoningEffort: "high",
            fastMode: false,
            agenticContext: true,
            gatewayBindingId: binding.id,
            gatewayProfileRef: connection.profileRef,
          },
        ],
      });
      const target = {
        scope: "workspace" as const,
        workspaceId: scope.workspaceId,
      };
      await saveReviewConfiguration(
        {
          target,
          expectedVersion: null,
          ...systemPolicyWriteFixture(config, target),
        },
        {
          configurations: new PrismaReviewConfigurationRepository(
            prisma,
            undefined,
            false,
            undefined,
          ),
        },
      );
      const current = await new PrismaActionControlPlaneRepository(
        prisma,
      ).findRuntimeReviewConfiguration({
        workspaceId: scope.workspaceId,
        repositoryId: scope.repositoryConnectionId,
      });
      if (!current) throw new Error("configuration_missing");
      const auth = await prisma.reviewRunAuthorization.findUniqueOrThrow({
        where: { authorizationId: `${prefix}-auth` },
      });
      const identity = auth as unknown as ReviewRunAuthorizationCandidate;
      const live = selectBinding(
        scope.workspaceId,
        binding.id,
        await new PrismaProviderAccountRepository(prisma).findBinding({
          workspaceId: scope.workspaceId,
          bindingId: binding.id,
        }),
      );
      const allocationId = "allocation";
      const limits = {
        requests: 8,
        concurrency: 1,
        requestBytes: 16384,
        outputBytes: 16384,
        tokens: 1024,
      };
      const allocation = {
        allocationId,
        bindingId: binding.id,
        connectionId: live.connectionId,
        bindingRevision: live.bindingRevision,
        policySubject: live.policySubject,
        policyRevision: live.policyRevision,
        permittedAccountRef: live.gatewayAccountRef,
        profileRef: live.profileRef,
        expectedAuthorizationEpoch: live.expectedAuthorizationEpoch,
        ...reviewRunGatewayAllocationPreparationIdentity(
          identity,
          allocationId,
        ),
        limits,
      };
      const raw = {
        snapshotVersion: 4,
        configurationSource: current.source,
        configurationVersion: current.version,
        workspaceConfigurationVersion: current.workspaceVersion,
        repositoryConfigurationVersion: current.repositoryVersion,
        effectivePolicyDigest: current.effectivePolicyDigest,
        producer: {
          producerReleaseId: auth.producerReleaseId,
          actionCommitSha: "a".repeat(40),
          runtimeCommitSha: "b".repeat(40),
        },
        configurationCanonicalJson: canonicalJson(current.config),
        deadline: auth.maxExpiresAt.toISOString(),
        primaryReviewerId: "reviewer",
        maxParallelReviewers: 1,
        inlineMinAgreement: 1,
        reviewers: [
          {
            reviewerId: "reviewer",
            providerIndex: 0,
            providerVoteIdentityHash: hash("vote"),
            required: true,
            transport: { kind: "account_gateway", allocationId },
            requestedModel: "mimo-v2-pro",
            reasoningEffort: "high",
            agenticContext: true,
            fastMode: false,
            agentProfile: agent,
            agentProfileDigest: hash(canonicalJson(agent)),
            concurrencyGroupId: allocationId,
            investigationGrant: null,
          },
        ],
        allocations: [allocation],
      };
      const base = parseReviewRunRuntimeSnapshot(canonicalJson(raw));
      if (!base || base.snapshotVersion !== 4) throw new Error("v4_required");
      const capability = {
        ...profile,
        version: 1,
        executor: findingPairPlanContract.executor,
        providerIndex: 0,
        providerKind: "codex",
        providerVoteIdentityHash: hash("vote"),
        model: "mimo-v2-pro",
        modelTransport: "account_gateway",
        protocol: "openai-responses",
        routeIdentityHash: findingPairRequestedRouteHash(canonicalJson(base)),
        maxDispatches: 1,
        attemptBudget: 1,
        maxPairs: 2,
        maxPromptBytes: 8192,
        maxResponseBytes: 8192,
        maxOutputTokens: 1024,
        deadlineMs: 10000,
        promptVersion: findingPairPlanContract.promptVersion,
      };
      const snapshots = new ProductionReviewRunRuntimeSnapshot(prisma, {
        profiles: [{ profileRef: connection.profileRef!, limits }],
      });
      const matches = (policyDigest: string) =>
        prisma.$transaction(
          (tx) =>
            snapshots.matchesAdmission(tx, {
              ...identity,
              runtimeSnapshotCanonicalJson: canonicalJson(
                createReviewRunRuntimeSnapshotV6(base, {
                  ...capability,
                  policyDigest,
                }),
              ),
            }),
          { isolationLevel: "Serializable" },
        );
      expect(await matches(profile.policyDigest)).toBe(true);
      expect(await matches(hash("altered-policy"))).toBe(false);
      let entered!: () => void;
      let release!: () => void;
      const enteredGate = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const releaseGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const pending = prisma.$transaction(
        async (tx) => {
          try {
            const result = await snapshots.matchesAdmission(tx, {
              ...identity,
              runtimeSnapshotCanonicalJson: canonicalJson(
                createReviewRunRuntimeSnapshotV6(base, capability),
              ),
            });
            entered();
            await releaseGate;
            return result;
          } catch (error) {
            entered();
            throw error;
          }
        },
        { isolationLevel: "Serializable" },
      );
      try {
        await enteredGate;
        await expect(
          prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT "producerReleaseId" FROM "ProducerRelease" WHERE "producerReleaseId" = ${auth.producerReleaseId} FOR UPDATE NOWAIT`;
          }),
        ).rejects.toThrow();
      } finally {
        release();
      }
      expect(await pending).toBe(true);
      const unlockedRows = await prisma.$transaction(
        (tx) =>
          tx.$queryRaw<
            readonly { producerReleaseId: string }[]
          >`SELECT "producerReleaseId" FROM "ProducerRelease" WHERE "producerReleaseId" = ${auth.producerReleaseId} FOR UPDATE NOWAIT`,
      );
      expect(unlockedRows).toEqual([
        { producerReleaseId: auth.producerReleaseId },
      ]);
      await expect(
        prisma.producerRelease.update({
          where: { producerReleaseId: auth.producerReleaseId },
          data: {
            findingPairProfile: { ...profile, policyDigest: hash("changed") },
          },
        }),
      ).rejects.toThrow();
    } finally {
      await prisma.reviewConfiguration.deleteMany({
        where: { workspaceId: scope.workspaceId },
      });
      await prisma.workspaceProviderProfile.deleteMany({
        where: { workspaceId: scope.workspaceId },
      });
      await prisma.workspaceAccountBinding.deleteMany({
        where: { workspaceId: scope.workspaceId },
      });
      await prisma.providerAccountConnection.deleteMany({
        where: { ownerWorkspaceId: scope.workspaceId },
      });
      await fixture.dispose();
    }
  });
});
