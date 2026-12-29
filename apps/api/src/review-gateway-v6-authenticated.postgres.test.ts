import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { PrismaProviderAccountRepository } from "@reviewrouter/features-provider-accounts";
import {
  saveReviewConfiguration,
  parseReviewConfigurationStrict,
  providerProfileIdentityKey,
} from "@reviewrouter/features-review-config";
import { PrismaReviewConfigurationRepository } from "@reviewrouter/features-review-config/composition";
import {
  createPrismaReviewRunControlRepositories,
  PrismaLockedReviewRunPrincipalReader,
} from "@reviewrouter/features-review-run-control/composition";
import {
  createReviewRunControlTestKit,
  NodeSha256Digest,
} from "@reviewrouter/features-review-run-control/testing";
import {
  canonicalJson,
  canonicalReviewRunReviewerIdentity,
  canonicalReviewRunReviewerVoteIdentity,
  parseReviewRunRuntimeSnapshot,
  ReviewRunAuthorizationState,
} from "@reviewrouter/features-review-run-control";
import {
  findingPairPlanContract,
  findingPairPlanDescriptorDigest,
  reviewerPlanDescriptorDigest,
} from "@reviewrouter/shared";
import {
  systemPolicyWriteFixture,
  workspacePolicyFixture,
} from "../../../packages/features/review-config/src/tests/current-policy-fixture";
import { capabilityBearingV6 } from "./test-support/capability-bearing-v6";
import { createReviewDispatchDatabaseFixture } from "./test-support/review-dispatch-database-fixture";
import { createReviewRunGatewayAuthority } from "./review-run-gateway-authority";
import { createQualifiedGatewayCatalogReader } from "./review-run-gateway-model-settings";
import {
  ProductionReviewRunRuntimeSnapshot,
  reviewRunGatewayAllocationPreparationIdentity,
} from "./review-run-runtime-snapshot";

const url = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
describe.skipIf(!url)("staged authenticated gateway V6", () => {
  it("checks the signed principal before catalog, then uses current SCM, policy and allocation under locks", async () => {
    const prefix = `v6-auth-${randomUUID()}`;
    const githubRepositoryId = BigInt(
      `0x${randomUUID().replaceAll("-", "").slice(0, 12)}`,
    );
    const workspaceId = `${prefix}-workspace`,
      repositoryConnectionId = `${prefix}-repository`,
      scmRepositoryIdentityId = `${prefix}-scm`;
    const bindingId = `${prefix}-binding`,
      connectionId = `${prefix}-connection`,
      accountRef = `${prefix}-account`;
    const deadline = new Date(Math.floor((Date.now() + 600000) / 1000) * 1000);
    const nativeContext = {
      schemaVersion: 1 as const,
      profileId: "profile",
      providerId: "provider",
      productId: "product",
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
    const agentDigest = hash(canonicalJson(agent));
    const provider = {
      kind: "codex" as const,
      authMode: "codex_account_gateway" as const,
      model: "model-0",
      agenticContext: true,
      fastMode: false,
      requiredHealthy: true,
      gatewayBindingId: bindingId,
      gatewayProfileRef: "profile",
    };
    const config = parseReviewConfigurationStrict({
      ...workspacePolicyFixture,
      providers: [provider],
      updatePrDescription: false,
      execution: {
        ...workspacePolicyFixture.execution,
        providerLimit: 1,
        providerMaxParallel: 1,
      },
    });
    const allocationId = "allocation-0";
    const allocation = {
      allocationId,
      bindingId,
      connectionId,
      bindingRevision: 1,
      policySubject: bindingId,
      policyRevision: 1,
      permittedAccountRef: accountRef,
      profileRef: "profile",
      nativeContext,
      ...reviewRunGatewayAllocationPreparationIdentity(
        {
          workspaceId,
          repositoryConnectionId,
          scmRepositoryIdentityId,
          sourceRunId: `${prefix}-run`,
          sourceRunAttempt: "1",
        },
        allocationId,
      ),
      limits: {
        requests: 8,
        concurrency: 1,
        requestBytes: 16384,
        outputBytes: 16384,
        tokens: 1024,
      },
    };
    const profileKey = providerProfileIdentityKey(
      {
        kind: "gateway_binding",
        authMode: "codex_account_gateway",
        bindingId,
        gatewayProfileRef: "profile",
      },
      provider.model,
    );
    const reviewerId = `rr-reviewer-${hash(canonicalReviewRunReviewerIdentity({ providerProfileIdentityKey: profileKey, agentProfileRef: agent.profileRef, agentProfileDigest: agentDigest }))}`;
    const reviewer = {
      reviewerId,
      providerIndex: 0,
      providerVoteIdentityHash: hash(
        canonicalReviewRunReviewerVoteIdentity({
          providerVoteIdentityHash: hash(`${prefix}-vote`),
          reviewerId,
        }),
      ),
      required: true,
      transport: { kind: "account_gateway", allocationId },
      requestedModel: provider.model,
      agenticContext: true,
      fastMode: false,
      agentProfile: agent,
      agentProfileDigest: agentDigest,
      concurrencyGroupId: allocationId,
      investigationGrant: null,
    };
    const configJson = canonicalJson(config);
    const base = parseReviewRunRuntimeSnapshot(
      canonicalJson({
        snapshotVersion: 4,
        configurationSource: "workspace",
        configurationVersion: 1,
        workspaceConfigurationVersion: 1,
        repositoryConfigurationVersion: null,
        effectivePolicyDigest: `sha256:${hash(configJson)}`,
        producer: {
          producerReleaseId: `${prefix}-release`,
          actionCommitSha: "a".repeat(40),
          runtimeCommitSha: "b".repeat(40),
        },
        configurationCanonicalJson: configJson,
        deadline: deadline.toISOString(),
        primaryReviewerId: reviewerId,
        maxParallelReviewers: 1,
        inlineMinAgreement: 1,
        reviewers: [reviewer],
        allocations: [allocation],
      }),
    );
    if (!base || base.snapshotVersion !== 4)
      throw new Error("bad_test_snapshot");
    const fixture = await createReviewDispatchDatabaseFixture(url!, prefix, {
      skipInitialLease: true,
      deadlineAt: deadline,
      authorizationDeadlineAt: deadline,
      githubRepositoryId,
      runtimeSnapshotCanonicalJson: capabilityBearingV6(base),
      findingPairProfile: {
        extensionId: findingPairPlanContract.extensionId,
        descriptorDigest: findingPairPlanDescriptorDigest,
        policyDigest: "a".repeat(64),
        outputSchemaDigest: "b".repeat(64),
      },
      agentProfilesJson: JSON.stringify([agent]),
      reviewerPlanProfile: {
        planVersion: 2,
        descriptorDigest: reviewerPlanDescriptorDigest,
      },
    });
    const prisma = fixture.prisma;
    const policyId = `${prefix}-safety`;
    const emergency =
      await prisma.reviewSafetyEmergencyControl.findFirstOrThrow({
        where: { policyScope: "global" },
      });
    try {
      await prisma.gitHubInstallation.create({
        data: {
          id: `${prefix}-installation`,
          workspaceId,
          githubInstallationId: githubRepositoryId + 1n,
          accountLogin: "disposable",
          accountType: "Organization",
          repositorySelection: "all",
          status: "active",
        },
      });
      await prisma.repositoryConnection.update({
        where: { id: repositoryConnectionId },
        data: { installationId: `${prefix}-installation` },
      });
      await prisma.providerAccountConnection.create({
        data: {
          id: connectionId,
          ownerWorkspaceId: workspaceId,
          gatewayAccountRef: accountRef,
          profileRef: "profile",
          displayName: "Account",
          state: "active",
        },
      });
      await prisma.workspaceAccountBinding.create({
        data: { id: bindingId, workspaceId, connectionId, state: "active" },
      });
      const target = { scope: "workspace" as const, workspaceId };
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
      await prisma.reviewSafetyPolicy.create({
        data: {
          policyId,
          policyScope: "global",
          capability: "run_authorization_v2",
          rolloutMode: "enabled",
          updatedBy: "test",
          updatedAt: new Date(),
        },
      });
      await prisma.reviewSafetyEmergencyControl.update({
        where: { emergencyControlId: emergency.emergencyControlId },
        data: {
          version: { increment: 1 },
          stopped: false,
          updatedBy: "test",
          updatedAt: new Date(),
        },
      });
      await prisma.reviewRunGatewayAllocationExecution.create({
        data: {
          authorizationId: `${prefix}-auth`,
          allocationId,
          gatewayExecutionCanonicalJson: canonicalJson({
            bindingVersion: 1,
            operationId: allocation.operationId,
            executionRef: "private-execution",
            accountRef,
            authorizationEpoch: 1,
            deadline: deadline.toISOString(),
          }),
        },
      });
      const accounts = new PrismaProviderAccountRepository(prisma);
      const policy = {
        profiles: [
          {
            outputTokens: 1024,
            profile: {
              profileId: "profile",
              protocol: "openai-responses" as const,
              modelIds: [provider.model],
              authKinds: [],
              nativeContext,
              modelPolicy: {
                contract: "native-account-models/v2" as const,
                sourceId: "native-models",
                unavailableFallback: "deny" as const,
              },
            },
          },
        ],
        ingressBytes: 16384,
        requestTimeoutMs: 10000,
        waitBudgetMs: 0,
        maxWaits: 0,
        maxSessions: 4,
        maxInFlight: 2,
      };
      const native = {
        read: async () => ({ policy, expiresAt: Date.now() + 30000 }),
        isFresh: (value: { expiresAt: number }) => Date.now() < value.expiresAt,
      };
      const ownerRef = `rrw_${hash(`rr-workspace-owner-v1\0${workspaceId}`)}`;
      const get = vi.fn(async () => ({
        accountRef,
        ownerRef,
        profileId: "profile",
        displayName: "Account",
        state: "active" as const,
        metadataRevision: 1,
        authorizationEpoch: 1,
      }));
      const readAccountModelsV2 = vi.fn(async () => ({
        status: "snapshot" as const,
        sourceId: "native-models",
        profileId: "profile",
        physicalGeneration: "generation",
        principalVersion: "principal",
        fetchedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 30000).toISOString(),
        admission: { unavailableFallback: "deny" as const },
        models: [
          {
            modelId: provider.model,
            reasoning: null,
            fast: null,
            tools: {
              allowed: ["function" as const],
              default: "function" as const,
            },
          },
        ],
      }));
      const catalog = createQualifiedGatewayCatalogReader({
        accounts,
        control: { get, readAccountModels: vi.fn(), readAccountModelsV2 },
        profiles: [],
        nativePolicySource: native,
      });
      const kit = createReviewRunControlTestKit({ now: new Date() });
      const principalReader = new PrismaLockedReviewRunPrincipalReader(
        kit.tokens,
      );
      const repos = createPrismaReviewRunControlRepositories(prisma);
      await prisma.reviewRunAuthorization.update({
        where: { authorizationId: `${prefix}-auth` },
        data: { expiresAt: new Date(deadline.getTime() - 60000) },
      });
      let authorization =
        await repos.authorizations.findReviewRunAuthorizationById(
          `${prefix}-auth`,
        );
      if (!authorization) throw new Error("missing_test_auth");
      let bearer = (await kit.tokens.issue(authorization)).token;
      const runtimeSnapshots = new ProductionReviewRunRuntimeSnapshot(prisma);
      const authority = createReviewRunGatewayAuthority({
        prisma,
        tokens: kit.tokens,
        clock: { now: () => new Date() },
        digest: new NodeSha256Digest(),
        runtimeSnapshots,
        env: {},
        staged: { principalReader, catalog },
        safetyTarget: (auth, providerTasks) => ({
          workspaceId: auth.workspaceId,
          repositoryConnectionId: auth.repositoryConnectionId,
          scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
          providerTasks,
        }),
      });
      const read = (token = bearer) =>
        authority.readStagedGatewayV6(token, new AbortController().signal);
      expect(await read()).toMatchObject({ protocolVersion: 2 });
      const wrongBearer = (
        await kit.tokens.issue({
          ...authorization,
          mutationEpoch: authorization.mutationEpoch + 1n,
        })
      ).token;
      get.mockClear();
      readAccountModelsV2.mockClear();
      expect(await read(wrongBearer)).toBeNull();
      expect(get).not.toHaveBeenCalled();
      expect(readAccountModelsV2).not.toHaveBeenCalled();
      await prisma.reviewSafetyPolicy.update({
        where: { policyId },
        data: { rolloutMode: "disabled" },
      });
      expect(await read()).toBeNull();
      await prisma.reviewSafetyPolicy.update({
        where: { policyId },
        data: { rolloutMode: "enabled" },
      });
      await prisma.gitHubInstallation.update({
        where: { id: `${prefix}-installation` },
        data: { status: "suspended" },
      });
      expect(await read()).toBeNull();
      await prisma.gitHubInstallation.update({
        where: { id: `${prefix}-installation` },
        data: { status: "active" },
      });
      const previousBearer = bearer;
      const renewal = await repos.authorizations.renewReviewRunAuthorization({
        authorizationId: authorization.authorizationId,
        expectedVersion: authorization.version,
        renewalReplayKeyHash: hash(`${prefix}-renewal`),
        renewalProofHash: hash(`${prefix}-proof`),
        renewedAt: new Date(),
        expiresAt: deadline,
      });
      if (!("authorization" in renewal) || renewal.status !== "renewed")
        throw new Error("renewal_failed");
      authorization = renewal.authorization;
      bearer = (await kit.tokens.issue(authorization)).token;
      get.mockClear();
      readAccountModelsV2.mockClear();
      expect(await read(previousBearer)).toBeNull();
      expect(get).not.toHaveBeenCalled();
      expect(readAccountModelsV2).not.toHaveBeenCalled();
      expect(await read()).toMatchObject({ protocolVersion: 2 });
      const originalGet = get.getMockImplementation()!;
      get.mockImplementationOnce(async () => {
        await repos.authorizations.terminateReviewRunAuthorization({
          authorizationId: authorization.authorizationId,
          expectedVersion: authorization.version,
          state: ReviewRunAuthorizationState.Revoked,
          at: new Date(),
        });
        return originalGet();
      });
      // A revocation after preflight may race with the read-only catalog call,
      // but must be observed by the final locked principal check.
      expect(await read()).toBeNull();
      get.mockClear();
      readAccountModelsV2.mockClear();
      expect(await read()).toBeNull();
      expect(get).not.toHaveBeenCalled();
      expect(readAccountModelsV2).not.toHaveBeenCalled();
    } finally {
      await prisma.reviewSafetyPolicy.deleteMany({ where: { policyId } });
      await prisma.reviewSafetyEmergencyControl.update({
        where: { emergencyControlId: emergency.emergencyControlId },
        data: {
          stopped: emergency.stopped,
          reason: emergency.reason,
          updatedBy: emergency.updatedBy,
          updatedAt: emergency.updatedAt,
          version: emergency.version,
        },
      });
      await prisma.reviewRunGatewayAllocationExecution.updateMany({
        where: { authorizationId: `${prefix}-auth` },
        data: { cleanupCompletedAt: new Date() },
      });
      await prisma.reviewConfiguration.deleteMany({ where: { workspaceId } });
      await prisma.reviewConfigurationVersion.deleteMany({
        where: { workspaceId },
      });
      await prisma.workspaceProviderProfile.deleteMany({
        where: { workspaceId },
      });
      await prisma.workspaceAccountBinding.deleteMany({
        where: { workspaceId },
      });
      await prisma.providerAccountConnection.deleteMany({
        where: { id: connectionId },
      });
      await prisma.reviewRunAuthorizationRenewalReceipt.deleteMany({
        where: { authorizationId: `${prefix}-auth` },
      });
      await fixture.dispose();
    }
  }, 30000);
});
