import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPrismaClient,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import { PrismaLockedReviewRunPrincipalReader } from "../infrastructure/prisma/prisma-locked-review-run-principal-reader";
import { createReviewRunControlTestKit } from "../testing/review-run-control-test-kit";
import { createPrismaReviewRunControlRepositories } from "../composition/prisma-review-run-control";
import { canonicalJson } from "../domain/review-run-control-types";
import { parseReviewRunRuntimeSnapshot } from "../domain/review-run-runtime-snapshot";
import {
  createReviewRunRuntimeSnapshotV6,
  parseReviewRunAdmissionSnapshot,
} from "../domain/review-run-runtime-snapshot-v6";
import { ResolveReviewSafetyPolicy } from "../application/use-cases/resolve-review-safety-policy";
import { reviewRunAuthorizedEvent } from "../application/integration-events/review-run-authorized-event";
import {
  createReviewRunAuthorization,
  type ReviewRunAuthorizationCandidate,
} from "../domain/review-run-authorization";
import {
  ProducerDistributionKind,
  ProducerReleaseState,
  ReviewCapabilityProfile,
  ReviewProtocolVersion,
  ReviewProviderKind,
  ReviewRunAuthorizationTokenAudience,
  ReviewRunAuthorizationState,
  ReviewSafetyDecisionKind,
  ReviewTaskKind,
  ReviewTrustDomain,
  ScmProvider,
} from "../domain/review-run-control-types";
import { ReviewRunAuthorizationCreateStatus } from "../application/ports/review-run-authorization-ports";
import { NodeSha256Digest } from "../infrastructure/node-sha256-digest";
import { reviewRunControlRepositoryContract } from "./support/review-run-control-repository-contract";
import { createProducerRelease } from "../domain/producer-release";
import { releaseCandidate, limits, sloThresholds } from "./fixtures";

const databaseUrl = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase("review-run-control Prisma adapters", () => {
  const prefix = `review-run-control-test-${randomUUID()}`;
  let prisma: PrismaClient;
  let repositories: ReturnType<typeof createPrismaReviewRunControlRepositories>;

  beforeAll(async () => {
    assertDisposableDatabaseUrl(databaseUrl!);
    prisma = createPrismaClient({ databaseUrl: databaseUrl!, poolMax: 10 });
    repositories = createPrismaReviewRunControlRepositories(prisma);
  });

  afterAll(async () => {
    if (!prisma) return;
    await cleanup();
    await prisma.$disconnect();
  });

  it("persists the related-target attestation and rejects immutable drift", async () => {
    const relatedTargetProfile = {
      extensionId: "related-target-context.v1",
      canonicalizerDigest: "a".repeat(64),
      binarySha256: "c".repeat(64),
    } as const;
    const limitsId = `${prefix}-related-limits`;
    const sloId = `${prefix}-related-slo`;
    const now = new Date();
    await prisma.reviewProtocolLimitsV2.create({
      data: {
        ...limits,
        protocolLimitsProfileId: limitsId,
        limitsDigest: fixtureDigest(prefix, "related-limits"),
        registeredAt: now,
      },
    });
    await prisma.reviewOperationalSloProfileV2.create({
      data: {
        ...sloThresholds,
        operationalSloProfileId: sloId,
        sloDigest: fixtureDigest(prefix, "related-slo"),
        ownerRefs: ["test-owner"],
        runbookRefs: ["test-runbook"],
        registeredAt: now,
      },
    });
    const release = createProducerRelease(
      {
        ...releaseCandidate,
        agentProfiles: [
          {
            profileRef: "ocr-related-test",
            agentKind: "ocr",
            binarySha256: "c".repeat(64),
            packageVersion: "1.0.0",
            modelTransports: ["account_gateway"],
            contextGateway: false,
            cancellation: true,
          },
        ],
        protocolLimitsProfileId: limitsId,
        operationalSloProfileId: sloId,
        producerReleaseId: `${prefix}-related-profile`,
        actionCommitSha: createHash("sha256")
          .update(prefix)
          .digest("hex")
          .slice(0, 40),
        relatedTargetProfile,
      },
      new Date(),
    );
    await expect(
      repositories.producerReleases.registerProducerRelease(release),
    ).resolves.toMatchObject({ status: "created" });
    await expect(
      repositories.producerReleases.findProducerReleaseById(
        release.producerReleaseId,
      ),
    ).resolves.toMatchObject({ relatedTargetProfile });
    await expect(
      repositories.producerReleases.registerProducerRelease(release),
    ).resolves.toMatchObject({ status: "restored" });
    await expect(
      repositories.producerReleases.registerProducerRelease({
        ...release,
        relatedTargetProfile: {
          ...relatedTargetProfile,
          canonicalizerDigest: "b".repeat(64),
        },
      }),
    ).resolves.toMatchObject({ status: "conflict" });

    const codex = {
      profileRef: "codex-v2",
      agentKind: "codex",
      binarySha256: "d".repeat(64),
      packageVersion: "0.147.0",
      modelTransports: ["account_gateway"],
      contextGateway: true,
      cancellation: true,
    } as const;
    const ocr = {
      profileRef: "ocr-v2",
      agentKind: "ocr",
      binarySha256: "e".repeat(64),
      packageVersion: "1.13.1-rr.7",
      modelTransports: ["account_gateway"],
      contextGateway: false,
      cancellation: true,
    } as const;
    const v2Profile = {
      version: 2,
      agents: [
        {
          agentKind: "codex",
          profileRef: codex.profileRef,
          binarySha256: codex.binarySha256,
          packageVersion: codex.packageVersion,
          capabilityContract: "codex-related-target.v1",
          capabilityDigest: "f".repeat(64),
          manifestVersion: 3,
          manifestExtensionId: "related-target-codex-context.v1",
          manifestCanonicalizerDigest: "a".repeat(64),
        },
        {
          agentKind: "ocr",
          profileRef: ocr.profileRef,
          binarySha256: ocr.binarySha256,
          packageVersion: ocr.packageVersion,
          capabilityContract: "ocr-related-target.v1",
          capabilityDigest: "9".repeat(64),
          manifestVersion: 2,
          manifestExtensionId: "related-target-context.v1",
          manifestCanonicalizerDigest: "b".repeat(64),
        },
      ],
    } as const;
    const v2Release = createProducerRelease(
      {
        ...releaseCandidate,
        agentProfiles: [codex, ocr],
        protocolLimitsProfileId: limitsId,
        operationalSloProfileId: sloId,
        producerReleaseId: `${prefix}-related-profile-v2`,
        actionCommitSha: createHash("sha256")
          .update(`${prefix}-v2`)
          .digest("hex")
          .slice(0, 40),
        relatedTargetProfile: v2Profile,
      },
      now,
    );
    await expect(
      repositories.producerReleases.registerProducerRelease(v2Release),
    ).resolves.toMatchObject({ status: "created" });
    await expect(
      repositories.producerReleases.findProducerReleaseById(
        v2Release.producerReleaseId,
      ),
    ).resolves.toMatchObject({ relatedTargetProfile: v2Profile });
    await expect(
      repositories.producerReleases.registerProducerRelease(v2Release),
    ).resolves.toMatchObject({ status: "restored" });
    await expect(
      repositories.producerReleases.registerProducerRelease({
        ...v2Release,
        relatedTargetProfile: {
          ...v2Profile,
          agents: [
            v2Profile.agents[0],
            { ...v2Profile.agents[1], capabilityDigest: "8".repeat(64) },
          ],
        },
      }),
    ).resolves.toMatchObject({ status: "conflict" });
  });

  it("rolls replay consumption, authorization, and outbox back as one transaction", async () => {
    const seeded = await seedAtomicAdmissionContext(`${prefix}-atomic`);
    try {
      const authorization = createReviewRunAuthorization(seeded.candidate);
      const event = reviewRunAuthorizedEvent(authorization);
      await prisma.outboxEvent.create({
        data: {
          type: event.type,
          version: event.version,
          idempotencyKey: event.idempotencyKey,
          workspaceId: event.workspaceId,
          repositoryId: event.repositoryId,
          aggregateId: event.aggregateId,
          payload: { conflicting: true },
          occurredAt: event.occurredAt,
        },
      });

      await expect(
        repositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
          seeded,
        ),
      ).rejects.toMatchObject({ code: "P2002" });
      await expect(
        prisma.reviewRunAuthorization.findUnique({
          where: { authorizationId: seeded.candidate.authorizationId },
        }),
      ).resolves.toBeNull();

      await prisma.outboxEvent.delete({
        where: { idempotencyKey: event.idempotencyKey },
      });
      const created =
        await repositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
          seeded,
        );
      expect(created.status).toBe(ReviewRunAuthorizationCreateStatus.Created);
      await expect(
        repositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
          seeded,
        ),
      ).resolves.toMatchObject({
        status: ReviewRunAuthorizationCreateStatus.Restored,
        authorization: {
          authorizationId: seeded.candidate.authorizationId,
          reviewInvestigationAuthorizationDescriptorCanonicalJson:
            '{"authorizationDescriptorVersion":2}',
        },
      });
      await expect(
        repositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
          {
            ...seeded,
            candidate: {
              ...seeded.candidate,
              headSha: "f".repeat(40),
            },
          },
        ),
      ).resolves.toEqual({
        status: ReviewRunAuthorizationCreateStatus.ReplayConflict,
      });
    } finally {
      await seeded.restoreGlobalEmergencyControl();
      await cleanup();
    }
  });

  it.each(["workspace", "repository"] as const)(
    "%s pause blocks only new authorization, preserving replay",
    async (scope) => {
      const seeded = await seedAtomicAdmissionContext(
        `${prefix}-pause-${scope}`,
      );
      const pause = async (paused: boolean) => {
        const workspaceId = seeded.candidate.workspaceId;
        const repositoryConnectionId =
          scope === "workspace"
            ? null
            : seeded.candidate.repositoryConnectionId;
        const scopeKey = repositoryConnectionId
          ? `repo:${repositoryConnectionId}`
          : "workspace";
        await prisma.reviewSchedulingPause.upsert({
          where: { workspaceId_scopeKey: { workspaceId, scopeKey } },
          create: { workspaceId, scopeKey, repositoryConnectionId, paused },
          update: { paused },
        });
      };
      try {
        await pause(true);
        await expect(
          repositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
            seeded,
          ),
        ).resolves.toEqual({
          status: ReviewRunAuthorizationCreateStatus.EligibilityChanged,
        });
        expect(
          await prisma.reviewRunAuthorization.count({
            where: { authorizationId: seeded.candidate.authorizationId },
          }),
        ).toBe(0);
        await pause(false);
        expect(
          (
            await repositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
              seeded,
            )
          ).status,
        ).toBe(ReviewRunAuthorizationCreateStatus.Created);
        await pause(true);
        expect(
          (
            await repositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
              seeded,
            )
          ).status,
        ).toBe(ReviewRunAuthorizationCreateStatus.Restored);
        expect(
          await prisma.reviewRunAuthorization.count({
            where: { authorizationId: seeded.candidate.authorizationId },
          }),
        ).toBe(1);
      } finally {
        await seeded.restoreGlobalEmergencyControl();
        await cleanup();
      }
    },
  );

  it("keeps one allowance owner when concurrent admissions change the protocol offer", async () => {
    const seeded = await seedAtomicAdmissionContext(`${prefix}-offer-owner`);
    try {
      const changed = {
        ...seeded,
        candidate: {
          ...seeded.candidate,
          authorizationId: `${prefix}-changed-offer-authorization`,
          protocolOfferHash: fixtureDigest(prefix, "changed-offer"),
          oidcReplayKeyHash: fixtureDigest(prefix, "changed-offer-replay"),
        },
      };
      const results = await Promise.all([
        repositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
          seeded,
        ),
        repositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
          changed,
        ),
      ]);
      const ownerIndex = results.findIndex(
        (result) =>
          result.status === ReviewRunAuthorizationCreateStatus.Created,
      );
      expect(ownerIndex).not.toBe(-1);
      const competingIndex = ownerIndex === 0 ? 1 : 0;
      expect([
        ReviewRunAuthorizationCreateStatus.RunAttemptConflict,
        ReviewRunAuthorizationCreateStatus.EligibilityChanged,
      ]).toContain(results[competingIndex]!.status);
      // PostgreSQL can abort the concurrent serializable transaction. A fresh
      // admission still observes the original owner across changed offers.
      await expect(
        repositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
          competingIndex === 0 ? seeded : changed,
        ),
      ).resolves.toEqual({
        status: ReviewRunAuthorizationCreateStatus.RunAttemptConflict,
      });
      expect(
        await prisma.reviewRunAuthorization.count({
          where: {
            workspaceId: seeded.candidate.workspaceId,
            sourceRunId: seeded.candidate.sourceRunId,
            sourceRunAttempt: seeded.candidate.sourceRunAttempt,
          },
        }),
      ).toBe(1);
    } finally {
      await seeded.restoreGlobalEmergencyControl();
      await cleanup();
    }
  });

  it("holds checkout row evidence against the actual revocation writer", async () => {
    const seeded = await seedAtomicAdmissionContext(`${prefix}-checkout-read`);
    const revokeUrl = new URL(databaseUrl!);
    const revokeApplication = `rr-revoke-${randomUUID()}`;
    revokeUrl.searchParams.set("application_name", revokeApplication);
    const revokePrisma = createPrismaClient({
      databaseUrl: revokeUrl.toString(),
      poolMax: 1,
    });
    const revokeRepository =
      createPrismaReviewRunControlRepositories(revokePrisma).authorizations;
    try {
      const created =
        await repositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
          seeded,
        );
      if (!("authorization" in created)) throw new Error("test_auth_missing");
      const kit = createReviewRunControlTestKit({ now: new Date() });
      const reader = new PrismaLockedReviewRunPrincipalReader(kit.tokens);
      const bearer = (await kit.tokens.issue(created.authorization)).token;
      const principal = await reader.preflight(bearer);
      let release!: () => void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      let lockedReady!: () => void;
      const ready = new Promise<void>((resolve) => {
        lockedReady = resolve;
      });
      let checkoutPid = 0;
      const checkout = prisma.$transaction(
        async (tx) => {
          const [backend] = await tx.$queryRaw<
            readonly { pid: number }[]
          >`SELECT pg_backend_pid() AS pid`;
          checkoutPid = backend!.pid;
          const locked = await reader.lockForCheckoutRead(tx, principal);
          locked.assert(Date.now());
          lockedReady();
          try {
            await released;
            locked.assert(Date.now());
          } finally {
            locked.close();
          }
        },
        { timeout: 15000 },
      );
      await ready;
      const revoke = revokeRepository.terminateReviewRunAuthorization({
        authorizationId: seeded.candidate.authorizationId,
        expectedVersion: 1,
        state: ReviewRunAuthorizationState.Revoked,
        at: new Date(),
      });
      let blocked = false;
      try {
        for (let attempt = 0; attempt < 100; attempt++) {
          const rows = await prisma.$queryRaw<
            readonly { blocked: boolean }[]
          >`SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
              AND application_name = ${revokeApplication} AND wait_event_type = 'Lock'
              AND query LIKE '%UPDATE%ReviewRunAuthorization%' AND ${checkoutPid} = ANY(pg_blocking_pids(pid))
          ) AS blocked`;
          if (rows[0]?.blocked) {
            blocked = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      } finally {
        release();
      }
      await checkout;
      expect(blocked).toBe(true);
      expect((await revoke).status).toBe("terminated");
      await expect(
        prisma.$transaction((tx) => reader.lockForCheckoutRead(tx, principal)),
      ).rejects.toThrow("not_current");
    } finally {
      await revokePrisma.$disconnect();
      await seeded.restoreGlobalEmergencyControl();
      await cleanup();
    }
  });

  it("retains the run owner after revocation and refuses snapshot replacement", async () => {
    const seeded = await seedAtomicAdmissionContext(`${prefix}-terminal-owner`);
    try {
      const created =
        await repositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
          seeded,
        );
      expect(created.status).toBe(ReviewRunAuthorizationCreateStatus.Created);
      await expect(
        prisma.$executeRaw`UPDATE "ReviewRunAuthorization" SET "runtimeSnapshotCanonicalJson" = '{"snapshotVersion":1}' WHERE "authorizationId" = ${seeded.candidate.authorizationId}`,
      ).rejects.toThrow("review_run_runtime_snapshot_immutable");
      const terminated =
        await repositories.authorizations.terminateReviewRunAuthorization({
          authorizationId: seeded.candidate.authorizationId,
          expectedVersion: 1,
          state: ReviewRunAuthorizationState.Revoked,
          at: new Date(),
        });
      expect(terminated.status).toBe("terminated");
      await repositories.authorizations.pruneRenewalReceipts({
        retentionMs: 1,
        batchSize: 10,
      });
      const competing = {
        ...seeded,
        candidate: {
          ...seeded.candidate,
          authorizationId: `${prefix}-terminal-new-owner`,
          protocolOfferHash: fixtureDigest(prefix, "terminal-new-offer"),
          oidcReplayKeyHash: fixtureDigest(prefix, "terminal-new-replay"),
        },
      };
      await expect(
        repositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
          competing,
        ),
      ).resolves.toEqual({
        status: ReviewRunAuthorizationCreateStatus.RunAttemptConflict,
      });
      const saved = await prisma.reviewRunAuthorization.findUniqueOrThrow({
        where: { authorizationId: seeded.candidate.authorizationId },
      });
      expect(saved.state).toBe("revoked");
      expect(saved.runtimeSnapshotCanonicalJson).toBeNull();
    } finally {
      await seeded.restoreGlobalEmergencyControl();
      await cleanup();
    }
  });

  it("creates and restores an immutable V6 owner through the atomic repository", async () => {
    const seeded = await seedAtomicAdmissionContext(`${prefix}-v6-owner`);
    try {
      const c = seeded.candidate;
      const allocation = {
        allocationId: "allocation",
        bindingId: "binding",
        connectionId: "connection",
        bindingRevision: 1,
        policySubject: "binding",
        policyRevision: 1,
        permittedAccountRef: "account",
        profileRef: "profile",
        invocationId: "invocation",
        attemptId: "attempt",
        operationId: "operation",
        limits: {
          requests: 4,
          concurrency: 1,
          requestBytes: 16384,
          outputBytes: 16384,
          tokens: 1024,
        },
      };
      const agentProfile = {
        profileRef: "codex-approved",
        agentKind: "codex",
        binarySha256: "a".repeat(64),
        packageVersion: "1.2.3",
        modelTransports: ["account_gateway"],
        contextGateway: true,
        cancellation: true,
      };
      const base = parseReviewRunRuntimeSnapshot(
        canonicalJson({
          snapshotVersion: 4,
          configurationSource: "workspace",
          configurationVersion: 1,
          workspaceConfigurationVersion: 1,
          repositoryConfigurationVersion: null,
          effectivePolicyDigest: `sha256:${"c".repeat(64)}`,
          producer: {
            producerReleaseId: c.producerReleaseId,
            actionCommitSha: "a".repeat(40),
            runtimeCommitSha: "b".repeat(40),
          },
          configurationCanonicalJson: canonicalJson({
            schemaVersion: 3,
            providers: [
              {
                authMode: "codex_account_gateway",
                gatewayBindingId: "binding",
                gatewayProfileRef: "profile",
                model: "model",
                reasoningEffort: "high",
                agenticContext: true,
                fastMode: false,
              },
            ],
          }),
          deadline: c.maxExpiresAt.toISOString(),
          primaryReviewerId: "reviewer",
          maxParallelReviewers: 1,
          inlineMinAgreement: 1,
          reviewers: [
            {
              reviewerId: "reviewer",
              providerIndex: 0,
              providerVoteIdentityHash:
                c.providerVoteLanes[0]!.providerVoteIdentityHash,
              required: true,
              transport: {
                kind: "account_gateway",
                allocationId: "allocation",
              },
              requestedModel: "model",
              reasoningEffort: "high",
              agenticContext: true,
              fastMode: false,
              agentProfile,
              agentProfileDigest: "b".repeat(64),
              concurrencyGroupId: "allocation",
              investigationGrant: null,
            },
          ],
          allocations: [allocation],
        }),
      );
      if (!base || base.snapshotVersion !== 4)
        throw new Error("fixture_v4_invalid");
      const canonical = canonicalJson(createReviewRunRuntimeSnapshotV6(base));
      const fixtureRepositories = createPrismaReviewRunControlRepositories(
        prisma,
        async (_tx, candidate) =>
          !!parseReviewRunAdmissionSnapshot(
            candidate.runtimeSnapshotCanonicalJson,
          ),
      );
      const input = {
        ...seeded,
        candidate: { ...c, runtimeSnapshotCanonicalJson: canonical },
      };
      const first =
        await fixtureRepositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
          input,
        );
      expect(first.status).toBe(ReviewRunAuthorizationCreateStatus.Created);
      const second =
        await fixtureRepositories.authorizations.createOrRestoreReviewRunAuthorizationAtomically(
          input,
        );
      expect(second.status).toBe(ReviewRunAuthorizationCreateStatus.Restored);
      const saved = await prisma.reviewRunAuthorization.findUniqueOrThrow({
        where: { authorizationId: c.authorizationId },
      });
      expect(saved.runtimeSnapshotCanonicalJson).toBe(canonical);
      expect(() => parseReviewRunRuntimeSnapshot(canonical)).toThrow();
      await expect(
        prisma.$executeRaw`UPDATE "ReviewRunAuthorization" SET "runtimeSnapshotCanonicalJson" = NULL WHERE "authorizationId" = ${c.authorizationId}`,
      ).rejects.toThrow("review_run_runtime_snapshot_immutable");
    } finally {
      await seeded.restoreGlobalEmergencyControl();
      await cleanup();
    }
  });

  reviewRunControlRepositoryContract("Prisma", prefix, async () => ({
    releases: repositories.producerReleases,
    identities: repositories.repositoryIdentities,
    authorities: repositories.mutationAuthorities,
    safety: repositories.safetyControls,
    authorizations: repositories.authorizations,
    prepareRepository,
    async readRepositoryBinding(repositoryConnectionId) {
      const repository = await prisma.repositoryConnection.findUnique({
        where: { id: repositoryConnectionId },
        select: { scmRepositoryIdentityId: true },
      });
      return repository?.scmRepositoryIdentityId;
    },
  }));

  it("expires authorizations and prunes only terminal renewal receipts using database time", async () => {
    const maintenanceId = `${prefix}-maintenance`;
    const authorizationId = `${maintenanceId}-authorization`;
    const renewalReplayKeyHash = fixtureDigest(maintenanceId, "renewal-replay");
    const now = new Date();
    await seedMaintenanceAuthorization({
      maintenanceId,
      authorizationId,
      renewalReplayKeyHash,
      now,
    });

    await expect(
      repositories.authorizations.expireDueReviewRunAuthorizations(10),
    ).resolves.toBeGreaterThanOrEqual(1);
    await prisma.reviewRunAuthorizationRenewalReceipt.update({
      where: { renewalReplayKeyHash },
      data: { createdAt: new Date(now.getTime() - 120_000) },
    });
    await expect(
      repositories.authorizations.pruneRenewalReceipts({
        retentionMs: 60_000,
        batchSize: 10,
      }),
    ).resolves.toBe(1);
    await expect(
      prisma.reviewRunAuthorizationRenewalReceipt.findUnique({
        where: { renewalReplayKeyHash },
      }),
    ).resolves.toBeNull();
    await expect(
      prisma.reviewRunAuthorization.findUnique({
        where: { authorizationId },
        select: { authorizationId: true },
      }),
    ).resolves.toEqual({ authorizationId });
  });

  async function prepareRepository(input: {
    readonly workspaceId: string;
    readonly repositoryConnectionId: string;
    readonly provider: ScmProvider;
    readonly sourceBaseUrl: string;
    readonly externalRepositoryId: string;
  }): Promise<void> {
    await prisma.workspace.upsert({
      where: { id: input.workspaceId },
      create: {
        id: input.workspaceId,
        slug: input.workspaceId,
        name: "Disposable review-run-control contract",
      },
      update: {},
    });
    await prisma.repositoryConnection.create({
      data: {
        id: input.repositoryConnectionId,
        workspaceId: input.workspaceId,
        provider: input.provider,
        sourceBaseUrl: input.sourceBaseUrl,
        externalRepositoryId: input.externalRepositoryId,
        owner: "reviewrouter-test",
        name: input.repositoryConnectionId,
        fullName: `reviewrouter-test/${input.repositoryConnectionId}`,
        defaultBranch: "main",
        visibility: "private",
      },
    });
  }

  async function seedMaintenanceAuthorization(input: {
    readonly maintenanceId: string;
    readonly authorizationId: string;
    readonly renewalReplayKeyHash: string;
    readonly now: Date;
  }): Promise<void> {
    const workspaceId = `${input.maintenanceId}-workspace`;
    const repositoryConnectionId = `${input.maintenanceId}-repository`;
    const scmRepositoryIdentityId = `${input.maintenanceId}-scm`;
    const limitsId = `${input.maintenanceId}-limits`;
    const sloId = `${input.maintenanceId}-slo`;
    const releaseId = `${input.maintenanceId}-release`;
    const limitsDigest = fixtureDigest(limitsId, "profile");
    const sloDigest = fixtureDigest(sloId, "profile");
    const runtimeEntrypointDigest = fixtureDigest(
      releaseId,
      "runtime-entrypoint",
    );
    const schemaDigest = fixtureDigest(releaseId, "schema");
    await prisma.reviewProtocolLimitsV2.create({
      data: {
        protocolLimitsProfileId: limitsId,
        limitsDigest,
        maxWorkSlots: 1,
        maxAttemptsPerSlot: 1,
        maxObservationBytes: 1,
        maxObservationFindings: 1,
        maxProjectionBytes: 1,
        maxProjectionFindings: 1,
        maxPublicationOperations: 1,
        maxPublicationChunks: 1,
        maxPublicationBodyBytes: 1,
        maxRequestBatchSize: 1,
        maxLeaseDurationMs: 1,
        maxResultReportDurationMs: 1,
        maxReconciliationDurationMs: 1,
        registeredAt: input.now,
      },
    });
    await prisma.reviewOperationalSloProfileV2.create({
      data: {
        operationalSloProfileId: sloId,
        sloDigest,
        integrationEventDeliveryMs: 1,
        outboxClaimAgeMs: 1,
        missingCompletionProcessMs: 1,
        dueCompletionProcessMs: 1,
        publicationReconciliationMs: 1,
        v1DrainMs: 1,
        admissionMs: 1,
        pruningBacklogAgeMs: 1,
        ownerRefs: ["test-owner"],
        runbookRefs: ["test-runbook"],
        registeredAt: input.now,
      },
    });
    await prisma.producerRelease.create({
      data: {
        producerReleaseId: releaseId,
        distributionKind: "public_reusable",
        actionCommitSha: "1".repeat(40),
        runtimeCommitSha: "2".repeat(40),
        wrapperEntrypointDigest: null,
        runtimeEntrypointDigest,
        schemaDigest,
        capabilityProfile: "exact_revision_v2",
        protocolLimitsProfileId: limitsId,
        operationalSloProfileId: sloId,
        registeredAt: input.now,
      },
    });
    await prisma.workspace.create({
      data: {
        id: workspaceId,
        slug: workspaceId,
        name: "Disposable review-run-control maintenance",
      },
    });
    await prisma.$transaction(async (transaction) => {
      await transaction.scmRepositoryIdentity.create({
        data: {
          scmRepositoryIdentityId,
          provider: "github",
          normalizedSourceBaseUrl: "https://github.com",
          externalRepositoryId: `${input.maintenanceId}-external`,
          currentWorkspaceId: workspaceId,
          currentRepositoryConnectionId: repositoryConnectionId,
          createdAt: input.now,
          boundAt: input.now,
        },
      });
      await transaction.repositoryConnection.create({
        data: {
          id: repositoryConnectionId,
          workspaceId,
          provider: "github",
          sourceBaseUrl: "https://github.com",
          externalRepositoryId: `${input.maintenanceId}-external`,
          scmRepositoryIdentityId,
          owner: "reviewrouter-test",
          name: input.maintenanceId,
          fullName: `reviewrouter-test/${input.maintenanceId}`,
          defaultBranch: "main",
          visibility: "private",
        },
      });
    });
    await prisma.reviewRunAuthorization.create({
      data: {
        authorizationId: input.authorizationId,
        workspaceId,
        repositoryConnectionId,
        scmRepositoryIdentityId,
        pullRequestNumber: 1,
        sourceRunId: `${input.maintenanceId}-run`,
        sourceRunAttempt: "1",
        workflowIdentityHash: fixtureDigest(input.authorizationId, "workflow"),
        baseSha: "a".repeat(40),
        mergeBaseSha: "b".repeat(40),
        headSha: "c".repeat(40),
        reviewRevisionHash: fixtureDigest(input.authorizationId, "revision"),
        trustDomain: "trusted_managed",
        producerReleaseId: releaseId,
        selectedProtocolVersion: "review_action_v2",
        schemaDigest,
        protocolLimitsProfileId: limitsId,
        operationalSloProfileId: sloId,
        mutationEpoch: 1n,
        providerVoteLanes: [
          {
            providerKind: "codex",
            providerVoteIdentityHash: fixtureDigest(
              input.authorizationId,
              "provider-vote",
            ),
          },
        ],
        authorizationSafetyDecisionHash: fixtureDigest(
          input.authorizationId,
          "authorization-safety",
        ),
        protocolOfferHash: fixtureDigest(
          input.authorizationId,
          "protocol-offer",
        ),
        oidcReplayKeyHash: fixtureDigest(input.authorizationId, "oidc-replay"),
        tokenSigningKeyId: "test-key",
        tokenIssuer: "reviewrouter-review-run-control",
        tokenAudience: "review_run",
        expiresAt: new Date(input.now.getTime() - 180_000),
        maxExpiresAt: new Date(input.now.getTime() - 120_000),
        createdAt: new Date(input.now.getTime() - 240_000),
      },
    });
    await prisma.reviewRunAuthorizationRenewalReceipt.create({
      data: {
        renewalReplayKeyHash: input.renewalReplayKeyHash,
        authorizationId: input.authorizationId,
        renewalProofHash: fixtureDigest(input.authorizationId, "renewal-proof"),
        authorizationVersion: 1,
        renewedExpiresAt: new Date(input.now.getTime() - 180_000),
      },
    });
  }

  async function seedAtomicAdmissionContext(id: string) {
    const now = new Date();
    const workspaceId = `${id}-workspace`;
    const repositoryConnectionId = `${id}-repository`;
    const scmRepositoryIdentityId = `${id}-scm`;
    const limitsId = `${id}-limits`;
    const sloId = `${id}-slo`;
    const releaseId = `${id}-release`;
    const policyId = `${id}-policy`;
    const limitsDigest = fixtureDigest(limitsId, "profile");
    const sloDigest = fixtureDigest(sloId, "profile");
    const runtimeEntrypointDigest = fixtureDigest(
      releaseId,
      "runtime-entrypoint",
    );
    const schemaDigest = fixtureDigest(releaseId, "schema");
    await prisma.workspace.create({
      data: { id: workspaceId, slug: workspaceId, name: "Atomic test" },
    });
    await prisma.reviewProtocolLimitsV2.create({
      data: {
        protocolLimitsProfileId: limitsId,
        limitsDigest,
        maxWorkSlots: 1,
        maxAttemptsPerSlot: 1,
        maxObservationBytes: 1,
        maxObservationFindings: 1,
        maxProjectionBytes: 1,
        maxProjectionFindings: 1,
        maxPublicationOperations: 1,
        maxPublicationChunks: 1,
        maxPublicationBodyBytes: 1,
        maxRequestBatchSize: 1,
        maxLeaseDurationMs: 1,
        maxResultReportDurationMs: 1,
        maxReconciliationDurationMs: 1,
        registeredAt: now,
      },
    });
    await prisma.reviewOperationalSloProfileV2.create({
      data: {
        operationalSloProfileId: sloId,
        sloDigest,
        integrationEventDeliveryMs: 1,
        outboxClaimAgeMs: 1,
        missingCompletionProcessMs: 1,
        dueCompletionProcessMs: 1,
        publicationReconciliationMs: 1,
        v1DrainMs: 1,
        admissionMs: 1,
        pruningBacklogAgeMs: 1,
        ownerRefs: ["test"],
        runbookRefs: ["test"],
        registeredAt: now,
      },
    });
    await prisma.producerRelease.create({
      data: {
        producerReleaseId: releaseId,
        distributionKind: "public_reusable",
        actionCommitSha: "a".repeat(40),
        runtimeCommitSha: "b".repeat(40),
        wrapperEntrypointDigest: null,
        runtimeEntrypointDigest,
        schemaDigest,
        capabilityProfile: "exact_revision_v2",
        protocolLimitsProfileId: limitsId,
        operationalSloProfileId: sloId,
        registeredAt: now,
      },
    });
    await prisma.$transaction(async (transaction) => {
      await transaction.scmRepositoryIdentity.create({
        data: {
          scmRepositoryIdentityId,
          provider: "github",
          normalizedSourceBaseUrl: "https://github.com",
          externalRepositoryId: `${id}-external`,
          currentWorkspaceId: workspaceId,
          currentRepositoryConnectionId: repositoryConnectionId,
          createdAt: now,
          boundAt: now,
        },
      });
      await transaction.repositoryConnection.create({
        data: {
          id: repositoryConnectionId,
          workspaceId,
          provider: "github",
          sourceBaseUrl: "https://github.com",
          externalRepositoryId: `${id}-external`,
          scmRepositoryIdentityId,
          owner: "reviewrouter-test",
          name: id,
          fullName: `reviewrouter-test/${id}`,
          defaultBranch: "main",
          visibility: "private",
        },
      });
    });
    await prisma.reviewMutationAuthority.create({
      data: {
        scmRepositoryIdentityId,
        laneKind: "hosted_reviewrouter_app",
        epoch: 1n,
        mode: "v2_active",
        initializedAt: now,
        activatedAt: now,
      },
    });
    await prisma.reviewSafetyPolicy.create({
      data: {
        policyId,
        policyScope: "global",
        capability: "run_authorization_v2",
        workspaceId: null,
        repositoryConnectionId: null,
        scmRepositoryIdentityId: null,
        rolloutMode: "enabled",
        updatedBy: "test",
        updatedAt: now,
      },
    });
    const globalEmergencyControl =
      await prisma.reviewSafetyEmergencyControl.findFirst({
        where: { policyScope: "global" },
      });
    if (!globalEmergencyControl) {
      throw new Error("migration_global_emergency_control_missing");
    }
    const openedEmergencyVersion = globalEmergencyControl.version + 1;
    const opened = await prisma.reviewSafetyEmergencyControl.updateMany({
      where: {
        emergencyControlId: globalEmergencyControl.emergencyControlId,
        version: globalEmergencyControl.version,
      },
      data: {
        version: openedEmergencyVersion,
        stopped: false,
        reason: "atomic-admission-test",
        updatedBy: "review-run-control-real-test",
        updatedAt: now,
      },
    });
    if (opened.count !== 1) {
      throw new Error("migration_global_emergency_control_open_conflict");
    }
    const safetyTarget = {
      workspaceId,
      repositoryConnectionId,
      scmRepositoryIdentityId,
      providerTasks: [
        {
          providerKind: ReviewProviderKind.Codex,
          taskKind: ReviewTaskKind.CodeReview,
        },
      ],
    } as const;
    const safetySnapshot = await new ResolveReviewSafetyPolicy({
      clock: { now: () => now },
      digest: new NodeSha256Digest(),
      policyQueries: repositories.safetyControls,
      emergencyQueries: repositories.safetyControls,
    }).resolveReviewSafetyPolicy({
      decisionKind: ReviewSafetyDecisionKind.RunAuthorization,
      target: safetyTarget,
    });
    const candidate: ReviewRunAuthorizationCandidate = {
      authorizationId: `${id}-authorization`,
      workspaceId,
      repositoryConnectionId,
      scmRepositoryIdentityId,
      pullRequestNumber: 42,
      sourceRunId: `${id}-run`,
      sourceRunAttempt: "1",
      workflowIdentityHash: fixtureDigest(id, "workflow"),
      baseSha: "c".repeat(40),
      mergeBaseSha: "d".repeat(40),
      headSha: "e".repeat(40),
      reviewRevisionHash: fixtureDigest(id, "revision"),
      trustDomain: ReviewTrustDomain.TrustedManaged,
      producerReleaseId: releaseId,
      selectedProtocolVersion: ReviewProtocolVersion.V2,
      schemaDigest,
      protocolLimitsProfileId: limitsId,
      operationalSloProfileId: sloId,
      mutationEpoch: 1n,
      providerVoteLanes: [
        {
          providerKind: ReviewProviderKind.Codex,
          providerVoteIdentityHash: fixtureDigest(id, "provider-vote"),
        },
      ],
      reviewInvestigationAuthorizationDescriptorCanonicalJson:
        '{"authorizationDescriptorVersion":2}',
      authorizationSafetyDecisionHash: safetySnapshot.safetyDecisionHash,
      protocolOfferHash: fixtureDigest(id, "protocol-offer"),
      oidcReplayKeyHash: fixtureDigest(id, "oidc-replay"),
      tokenSigningKeyId: "test-key",
      tokenIssuer: "reviewrouter-review-run-control",
      tokenAudience: ReviewRunAuthorizationTokenAudience.ReviewRun,
      expiresAt: new Date(now.getTime() + 60_000),
      maxExpiresAt: new Date(now.getTime() + 120_000),
      createdAt: now,
    };
    return {
      candidate,
      fence: {
        repositoryIdentityVersion: 1,
        mutationAuthorityVersion: 1,
        producerRelease: {
          producerReleaseId: releaseId,
          distributionKind: ProducerDistributionKind.PublicReusable,
          actionCommitSha: "a".repeat(40),
          runtimeCommitSha: "b".repeat(40),
          wrapperEntrypointDigest: null,
          runtimeEntrypointDigest,
          contextGatewayPolicyVersion: null,
          contextGatewayEntrypointDigest: null,
          reviewInvestigationProfile: null,
          agentProfiles: null,
          schemaDigest,
          capabilityProfile: ReviewCapabilityProfile.ExactRevisionV2,
          protocolLimitsProfileId: limitsId,
          operationalSloProfileId: sloId,
          state: ProducerReleaseState.Registered,
          registeredAt: now,
          revokedAt: null,
        },
        protocolLimitsDigest: limitsDigest,
        operationalSloDigest: sloDigest,
        safetySnapshot,
        safetyTarget,
      },
      async restoreGlobalEmergencyControl() {
        const restored = await prisma.reviewSafetyEmergencyControl.updateMany({
          where: {
            emergencyControlId: globalEmergencyControl.emergencyControlId,
            version: openedEmergencyVersion,
          },
          data: {
            version: globalEmergencyControl.version,
            stopped: globalEmergencyControl.stopped,
            reason: globalEmergencyControl.reason,
            updatedBy: globalEmergencyControl.updatedBy,
            updatedAt: globalEmergencyControl.updatedAt,
          },
        });
        if (restored.count !== 1) {
          throw new Error(
            "migration_global_emergency_control_restore_conflict",
          );
        }
      },
    };
  }

  async function cleanup(): Promise<void> {
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { startsWith: prefix } },
    });
    await prisma.reviewRunAuthorizationRenewalReceipt.deleteMany({
      where: { authorizationId: { startsWith: prefix } },
    });
    await prisma.reviewRunAuthorization.deleteMany({
      where: { authorizationId: { startsWith: prefix } },
    });
    await prisma.reviewSafetyPolicySelector.deleteMany({
      where: { policyId: { startsWith: prefix } },
    });
    await prisma.reviewSafetyPolicy.deleteMany({
      where: { policyId: { startsWith: prefix } },
    });
    await prisma.reviewSafetyEmergencyControl.deleteMany({
      where: { emergencyControlId: { startsWith: prefix } },
    });
    await prisma.reviewMutationAuthority.deleteMany({
      where: { scmRepositoryIdentityId: { startsWith: prefix } },
    });
    await prisma.$transaction(async (transaction) => {
      await transaction.scmRepositoryIdentity.updateMany({
        where: { scmRepositoryIdentityId: { startsWith: prefix } },
        data: {
          currentWorkspaceId: null,
          currentRepositoryConnectionId: null,
        },
      });
      await transaction.repositoryConnection.updateMany({
        where: { id: { startsWith: prefix } },
        data: { scmRepositoryIdentityId: null },
      });
    });
    await prisma.repositoryConnection.deleteMany({
      where: { id: { startsWith: prefix } },
    });
    await prisma.scmRepositoryIdentity.deleteMany({
      where: { scmRepositoryIdentityId: { startsWith: prefix } },
    });
    await prisma.workspace.deleteMany({
      where: { id: { startsWith: prefix } },
    });
    await prisma.producerRelease.deleteMany({
      where: { producerReleaseId: { startsWith: prefix } },
    });
    await prisma.reviewOperationalSloProfileV2.deleteMany({
      where: { operationalSloProfileId: { startsWith: prefix } },
    });
    await prisma.reviewProtocolLimitsV2.deleteMany({
      where: { protocolLimitsProfileId: { startsWith: prefix } },
    });
  }
});

function assertDisposableDatabaseUrl(value: string): void {
  const databaseName = decodeURIComponent(new URL(value).pathname.slice(1));
  if (!databaseName || !databaseName.toLowerCase().includes("test")) {
    throw new Error("review_run_control_real_test_requires_disposable_test_db");
  }
}

function fixtureDigest(scope: string, field: string): string {
  return createHash("sha256")
    .update("review-run-control-prisma-fixture\0")
    .update(scope)
    .update("\0")
    .update(field)
    .digest("hex");
}
