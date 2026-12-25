import { dotComInstances } from "./test-support/gitlab-instances";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createPrismaClient } from "@reviewrouter/platform-db";
import {
  ManageReviewMutationAuthority,
  ManageReviewSafetyControls,
  ResolveReviewSafetyPolicy,
  ReviewMutationAuthorityInitializationMode,
  ReviewMutationAuthorityProofCollector,
  ReviewMutationLaneKind,
  ReviewMutationMode,
  ReviewSafetyCapability,
  ReviewSafetyPolicyScope,
  ReviewSafetyRolloutMode,
} from "@reviewrouter/features-review-run-control";
import {
  PrismaReviewMutationAuthorityRepository,
  PrismaReviewSafetyControlRepository,
  PrismaScmRepositoryIdentityRepository,
} from "@reviewrouter/features-review-run-control/composition";
import { GitLabDirectActivation } from "./gitlab-direct-activation";
import { GitLabDirectActivationFacts } from "./gitlab-direct-activation-facts";
import { GitLabDirectActivationSweep } from "./gitlab-direct-activation-sweep";
import { readGitLabReviewSetupStatus } from "../../web/src/features/source-connections/adapters/server/gitlab-review-setup-status";

const databaseUrl = process.env.GITLAB_ACTIVATION_TEST_DATABASE_URL;
if (databaseUrl) {
  const url = new URL(databaseUrl);
  if (
    process.env.CI !== "true" ||
    url.hostname !== "postgres" ||
    url.pathname !== "/review_router_dimy" ||
    url.username !== "reviewrouter_worker"
  )
    throw new Error("disposable_gitlab_activation_database_required");
}

describe.skipIf(!databaseUrl)("GitLab activation on PostgreSQL", () => {
  let prisma: ReturnType<typeof createPrismaClient>;
  beforeAll(() => {
    prisma = createPrismaClient({ databaseUrl: databaseUrl!, poolMax: 4 });
  });
  afterAll(() => prisma.$disconnect());
  it("enrolls safety and initializes the exact repository through the real worker role", async () => {
    const clock = { now: () => new Date() };
    const digest = {
      digestUtf8: async (value: string) =>
        createHash("sha256").update(value).digest("hex"),
    };
    const identifiers = {
      nextId: (prefix: string) => `${prefix}:${randomUUID()}`,
    };
    const safetyStore = new PrismaReviewSafetyControlRepository(prisma);
    const authorities = new PrismaReviewMutationAuthorityRepository(prisma);
    const identities = new PrismaScmRepositoryIdentityRepository(prisma);
    const safety = new ResolveReviewSafetyPolicy({
      clock,
      digest,
      policyQueries: safetyStore,
      emergencyQueries: safetyStore,
    });
    const safetyControls = new ManageReviewSafetyControls({
      clock,
      identifiers,
      inspections: safetyStore,
      policyCommands: safetyStore,
      emergencyCommands: safetyStore,
    });
    for (const capability of [
      ReviewSafetyCapability.MutationEpochV2,
      ReviewSafetyCapability.RunAuthorizationV2,
      ReviewSafetyCapability.EvidenceWritesV2,
      ReviewSafetyCapability.EvidenceReuseV2,
      ReviewSafetyCapability.PublicationOperationsV2,
    ])
      await safetyControls.updateReviewSafetyPolicy({
        expectedVersion: 0,
        scope: { scope: ReviewSafetyPolicyScope.Global },
        capability,
        rolloutMode: ReviewSafetyRolloutMode.Enabled,
        updatedBy: "fixture",
      });
    const globalScope = { scope: ReviewSafetyPolicyScope.Global } as const;
    const existingEmergency =
      await safetyStore.findReviewSafetyEmergencyControl(globalScope);
    await safetyControls.setReviewSafetyEmergencyStop({
      expectedVersion: existingEmergency?.version ?? 0,
      scope: globalScope,
      stopped: false,
      reason: "fixture",
      updatedBy: "fixture",
    });
    const inventory = {
      inspect: vi.fn().mockResolvedValue({
        inventoryHash: "a".repeat(64),
        workspaceId: "scope-workspace",
        repositoryConnectionId: "scope-repository",
        scmRepositoryIdentityId: "scope-identity",
        userId: "scope-user",
        assertCurrent: vi.fn(),
      }),
    };
    const release = {
      inspect: vi
        .fn()
        .mockResolvedValue({ producerReleaseId: "qualified-fixture" }),
    };
    const facts = new GitLabDirectActivationFacts({
      identities,
      authorities,
      prisma,
      inventory,
      release: release as never,
      safety,
      completionWorkerConfigured: true,
      directInitializationEnabled: true,
    });
    const unavailable = async (): Promise<never> => {
      throw new Error("unsupported");
    };
    const mutation = new ManageReviewMutationAuthority({
      clock,
      queries: authorities,
      commands: authorities,
      proofs: new ReviewMutationAuthorityProofCollector({
        digest,
        facts: {
          inspectDirectV2InitializationFacts: (query) =>
            facts.inspectDirectV2InitializationFacts(query),
          inspectAbortDrainFacts: unavailable,
          inspectActivationFacts: unavailable,
          inspectResumeFacts: unavailable,
        },
      }),
      initializationPolicy: {
        selectInitializationMode: async () =>
          ReviewMutationAuthorityInitializationMode.V1,
      },
    });
    const activation = new GitLabDirectActivation({
      inventory,
      release: release as never,
      facts,
      authorities,
      mutation,
      safetyQueries: safetyStore,
      safetyControls,
      clock,
      digest,
    });
    let failure: unknown;
    const sweep = new GitLabDirectActivationSweep(
      prisma,
      {
        async activate(input) {
          try {
            return await activation.activate(input);
          } catch (error) {
            failure = error;
            throw error;
          }
        },
      },
      clock.now,
      dotComInstances(),
    );
    const outcome = await sweep.run(10);
    if (failure) throw failure;
    if (outcome.created !== 1 || outcome.failed !== 0) {
      const target = {
        workspaceId: "scope-workspace",
        repositoryConnectionId: "scope-repository",
        scmRepositoryIdentityId: "scope-identity",
      };
      throw new Error(
        JSON.stringify({
          outcome,
          facts: await facts.inspectDirectV2InitializationFacts({
            scmRepositoryIdentityId: "scope-identity",
            laneKind: ReviewMutationLaneKind.HostedReviewRouterApp,
          }),
          policies: await safetyStore.findApplicableReviewSafetyPolicies({
            target,
            capabilities: [
              ReviewSafetyCapability.MutationEpochV2,
              ReviewSafetyCapability.RunAuthorizationV2,
              ReviewSafetyCapability.EvidenceWritesV2,
              ReviewSafetyCapability.EvidenceReuseV2,
              ReviewSafetyCapability.PublicationOperationsV2,
            ],
          }),
          controls:
            await safetyStore.findApplicableReviewSafetyEmergencyControls(
              target,
            ),
        }),
      );
    }
    const authority = await authorities.findReviewMutationAuthority({
      scmRepositoryIdentityId: "scope-identity",
      laneKind: ReviewMutationLaneKind.HostedReviewRouterApp,
    });
    expect(authority).toMatchObject({
      mode: ReviewMutationMode.V2Active,
      managedWorkflowInventoryHash: "a".repeat(64),
    });
    const webUrl = new URL(databaseUrl!);
    webUrl.username = "reviewrouter_web";
    const web = createPrismaClient({
      databaseUrl: webUrl.toString(),
      poolMax: 1,
    });
    try {
      const statusScope = {
        sourceBaseUrl: "https://gitlab.com",
        workspaceId: "scope-workspace",
        projectId: "7654321",
        userId: "scope-user",
        authorizationId: "scope-auth",
        webhookConfigDigest: "a".repeat(64),
        supportedRuntimeImages: null,
      };
      await expect(readGitLabReviewSetupStatus(web, statusScope)).resolves.toBe(
        "active",
      );
      await expect(
        readGitLabReviewSetupStatus(web, {
          ...statusScope,
          userId: "other-user",
        }),
      ).resolves.toBe("needs_attention");
      await expect(
        readGitLabReviewSetupStatus(web, {
          ...statusScope,
          webhookConfigDigest: "b".repeat(64),
        }),
      ).resolves.toBe("needs_attention");
    } finally {
      await web.$disconnect();
    }
  });
});
