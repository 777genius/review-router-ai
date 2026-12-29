import { createHash, randomUUID } from "node:crypto";
import * as c from "@agent-teams/account-gateway/contracts";
import { createNativeGatewayRelayPolicySource } from "./native-gateway-relay-policy";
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
  createReviewRunRuntimeSnapshotV6,
  createReviewRunRuntimeSnapshotV7,
  parseReviewRunRuntimeSnapshotV6,
} from "@reviewrouter/features-review-run-control";
import {
  findingPairPlanContract,
  findingPairPlanDescriptorDigest,
  reviewerPlanDescriptorDigest,
  findingPairRequestPolicyDigestV1,
  findingPairResponseSchemaDigestV1,
  findingPairRoutePolicyDigestV1,
  lifecycleVerificationContract,
  lifecycleVerificationDescriptorDigest,
} from "@reviewrouter/shared";
import {
  systemPolicyWriteFixture,
  workspacePolicyFixture,
} from "../../../packages/features/review-config/src/tests/current-policy-fixture";
import { capabilityBearingV6 } from "./test-support/capability-bearing-v6";
import { createReviewDispatchDatabaseFixture } from "./test-support/review-dispatch-database-fixture";
import { createReviewRunGatewayAuthority } from "./review-run-gateway-authority";
import { createStagedFindingPairLease } from "./review-finding-pair-staged-lease";
import {
  stagePairPlanFixture,
  stageAcceptedDiscoveryFixture,
} from "./test-support/staged-pair-plan-fixture";
import { ReviewActionV2ExecutionEvidenceCapabilityAdapter } from "./review-action-v2-execution-evidence-capabilities";
import {
  ConfiguredCapabilityKeyRing,
  JoseRotatingCapabilityCodec,
} from "@reviewrouter/platform-signed-capabilities";
import { createQualifiedGatewayCatalogReader } from "./review-run-gateway-model-settings";
import {
  ProductionReviewRunRuntimeSnapshot,
  reviewRunGatewayAllocationPreparationIdentity,
} from "./review-run-runtime-snapshot";

const url = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
describe.skipIf(!url)("staged authenticated gateway V6", () => {
  it.each(["github", "gitlab", "binding", "pair"] as const)(
    "checks %s signed principal and current SCM, policy and allocation under locks",
    async (providerKind) => {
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
      const deadline = new Date(
        Math.floor((Date.now() + 600000) / 1000) * 1000,
      );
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
      const isPair = providerKind === "pair";
      const lifecycleCapability = {
        extensionId: lifecycleVerificationContract.extensionId,
        descriptorDigest: lifecycleVerificationDescriptorDigest,
        executor: lifecycleVerificationContract.executor,
        modelTransport: "account_gateway" as const,
        providerIndex: 0,
        providerKind: "codex",
        model: "model-0",
        maxDispatches: 2,
        maxPromptBytes: 8192,
        maxResponseBytes: 8192,
        maxOutputTokens: 1024,
        deadlineMs: 10000,
        attemptBudget: 1,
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
          ...(isPair
            ? { lifecycleVerificationCapability: lifecycleCapability }
            : {}),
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
      const pairProfile = {
        extensionId: findingPairPlanContract.extensionId,
        descriptorDigest: findingPairPlanDescriptorDigest,
        policyDigest: findingPairRequestPolicyDigestV1,
        outputSchemaDigest: findingPairResponseSchemaDigestV1,
        routePolicyVersion: 1 as const,
        routePolicyDigest: findingPairRoutePolicyDigestV1,
      } as const;
      const initialV6 = parseReviewRunRuntimeSnapshotV6(
        capabilityBearingV6(base),
      );
      const pairV6 = isPair
        ? canonicalJson(
            createReviewRunRuntimeSnapshotV6(base, {
              ...initialV6.pairCapability!,
              policyDigest: pairProfile.policyDigest,
              outputSchemaDigest: pairProfile.outputSchemaDigest,
            }),
          )
        : null;
      const fixture = await createReviewDispatchDatabaseFixture(url!, prefix, {
        skipInitialLease: true,
        deadlineAt: deadline,
        authorizationDeadlineAt: deadline,
        ...(providerKind !== "gitlab"
          ? { githubRepositoryId }
          : { gitlabProjectId: githubRepositoryId.toString() }),
        runtimeSnapshotCanonicalJson: pairV6
          ? canonicalJson(createReviewRunRuntimeSnapshotV7(pairV6, pairProfile))
          : capabilityBearingV6(base),
        ...(isPair
          ? {
              lifecycleVerificationProfile: {
                extensionId: lifecycleVerificationContract.extensionId,
                descriptorDigest: lifecycleVerificationDescriptorDigest,
              },
            }
          : {}),
        findingPairProfile: isPair
          ? pairProfile
          : {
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
      let stagedEvidence:
        | { observationId: string; observationRefId: string }
        | undefined;
      const emergency =
        await prisma.reviewSafetyEmergencyControl.findFirstOrThrow({
          where: { policyScope: "global" },
        });
      try {
        if (providerKind !== "gitlab") {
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
        } else {
          await prisma.user.create({ data: { id: `${prefix}-user` } });
          await prisma.gitLabInstallation.create({
            data: {
              id: `${prefix}-installation`,
              workspaceId,
              namespacePath: "disposable",
              sourceKind: "project",
              status: "active",
            },
          });
          await prisma.repositoryConnection.update({
            where: { id: repositoryConnectionId },
            data: { gitlabInstallationId: `${prefix}-installation` },
          });
          await prisma.gitLabUserAuthorization.create({
            data: {
              id: `${prefix}-gitlab-auth`,
              userId: `${prefix}-user`,
              sourceBaseUrl: "https://gitlab.com",
              clientId: "fixture",
              externalUserId: githubRepositoryId.toString(),
              login: "fixture",
              scope: "api",
              status: "active",
              revision: 1,
              encryptedAccessToken: "fixture",
              encryptedRefreshToken: "fixture",
              accessTokenExpiresAt: new Date(Date.now() + 3600000),
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          });
          const provisioningId = randomUUID();
          await prisma.gitLabProjectProvisioning.create({
            data: {
              id: provisioningId,
              userId: `${prefix}-user`,
              workspaceId,
              authorizationId: `${prefix}-gitlab-auth`,
              authorizationRevision: 1,
              projectId: githubRepositoryId.toString(),
              sourceBaseUrl: "https://gitlab.com",
              username: `reviewrouter_${provisioningId.replaceAll("-", "")}`,
              phase: "completed",
              accountId: "57",
              tokenId: "88",
            },
          });
        }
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
        let clockOffset = 0;
        let nativeClockOffset = 0;
        const nativeEnv = {
          REVIEW_ROUTER_ACCOUNT_GATEWAY_RELAY_ENABLED: "1",
          REVIEW_ROUTER_ACCOUNT_GATEWAY_RELAY_POLICY: JSON.stringify({
            contract: "native-profiles/v1",
            profiles: [{ profileId: "profile", outputTokens: 1024 }],
            ingressBytes: 16384,
            requestTimeoutMs: 10000,
            waitBudgetMs: 0,
            maxWaits: 0,
            maxSessions: 4,
            maxInFlight: 2,
          }),
          REVIEW_ROUTER_ACCOUNT_GATEWAY_PERSONAL_CONTROL_ORIGIN:
            "https://gateway.invalid",
          REVIEW_ROUTER_ACCOUNT_GATEWAY_PERSONAL_CONTROL_TOKEN: "test-only",
          REVIEW_ROUTER_ACCOUNT_GATEWAY_ORIGIN: "https://gateway.invalid",
        };
        const nativeCatalog = c.providerConnectionCapabilitiesV3.parse({
          contract: "provider-connections/v3",
          capabilities: [
            {
              profileId: "profile",
              provider: { id: "provider", label: "Provider" },
              product: { id: "product", label: "Product" },
              region: { id: "global", label: "Global" },
              protocol: "openai-responses",
              models: [
                {
                  modelId: provider.model,
                  reasoning: null,
                  fast: null,
                  tools: { allowed: ["function"], default: "function" },
                },
              ],
              modelPolicy: {
                sourceId: "native-models",
                contract: "native-account-models/v2",
                unavailableFallback: "deny",
              },
              methods: [
                {
                  methodId: "key",
                  revision: 1,
                  configurationGeneration: "generation",
                  label: "API key",
                  create: true,
                  reconnect: true,
                  allowedCredentialPolicies: ["delegated_identity"],
                  requirements: [
                    "native_dispatch/v1",
                    "effect_fence/v1",
                    "owner_scoped_custody/v1",
                  ],
                  availability: "enabled",
                  interaction: {
                    kind: "credential_form",
                    inputFields: [
                      {
                        fieldId: "api_key",
                        label: "API key",
                        kind: "secret",
                        required: true,
                        maxBytes: 16384,
                      },
                    ],
                  },
                },
              ],
              accountInfo: true,
              limitsContract: "account-limits/v3",
              availability: "enabled",
            },
          ],
        });
        const nativeLoad = vi.fn(async () => nativeCatalog);
        const native = createNativeGatewayRelayPolicySource(nativeEnv, {
          load: nativeLoad,
          now: () => Date.now() + clockOffset + nativeClockOffset,
        })!;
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
        const runtimeSnapshots = new ProductionReviewRunRuntimeSnapshot(
          prisma,
          undefined,
          undefined,
          false,
          undefined,
          false,
          undefined,
          native,
        );
        const authority = createReviewRunGatewayAuthority({
          prisma,
          tokens: kit.tokens,
          clock: { now: () => new Date(Date.now() + clockOffset) },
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
        if (isPair) {
          const discoveryClaim = await fixture.acquireClaim(0);
          await fixture.releaseClaim(discoveryClaim);
          const pairManifest = await stagePairPlanFixture(
            prisma,
            authorization.authorizationId,
            fixture.executionId,
          );
          const keyRing = new ConfiguredCapabilityKeyRing({
            activeKeyId: "test-key",
            keys: [
              {
                keyId: "test-key",
                secret: new TextEncoder().encode(
                  "0123456789abcdef0123456789abcdef",
                ),
                verifyUntil: null,
              },
            ],
          });
          const capabilities =
            new ReviewActionV2ExecutionEvidenceCapabilityAdapter(
              new JoseRotatingCapabilityCodec(keyRing, 0),
              keyRing,
              "reviewrouter-review-action-v2",
              () => `cap-${randomUUID()}`,
            );
          const stage = createStagedFindingPairLease({
            enabled: true,
            prisma,
            principalReader,
            authority,
            executionStore: fixture.executions,
            capabilities,
            clock: { now: () => new Date() },
            digest: new NodeSha256Digest(),
            env: {},
          });
          const request = {
            bearer,
            manifest: pairManifest,
            requestId: "pair-attempt-1",
            ownerIdHash: hash("owner"),
          };
          expect(
            await prisma.reviewInvocationLeaseV2.count({
              where: {
                executionId: fixture.executionId,
                workSlotId: "lifecycle-1",
              },
            }),
          ).toBe(0);
          await expect(stage(request)).rejects.toThrow(
            "staged_pair_discovery_incomplete",
          );
          // The pair phase is closed until discovery has a persisted accepted
          // ref. The fixture inserts evidence directly; it does not test ingestion.
          stagedEvidence = await stageAcceptedDiscoveryFixture(
            prisma,
            discoveryClaim,
          );
          await expect(stage(request)).rejects.toThrow(
            "staged_pair_lease_denied",
          );
          await prisma.reviewSafetyPolicySelector.createMany({
            data: [
              {
                policyId,
                selectorOrdinal: 0,
                providerKind: "codex",
                taskKind: "code_review",
              },
              {
                policyId,
                selectorOrdinal: 1,
                providerKind: "codex",
                taskKind: "finding_pair_verification",
              },
            ],
          });
          await prisma.reviewExecutionWorkSlotV2.update({
            where: {
              executionId_workSlotId: {
                executionId: fixture.executionId,
                workSlotId: "discovery",
              },
            },
            data: { state: "pending" },
          });
          await expect(stage(request)).rejects.toThrow(
            "staged_pair_discovery_incomplete",
          );
          await prisma.reviewExecutionWorkSlotV2.update({
            where: {
              executionId_workSlotId: {
                executionId: fixture.executionId,
                workSlotId: "discovery",
              },
            },
            data: { state: "exhausted" },
          });
          await expect(stage(request)).rejects.toThrow(
            "staged_pair_discovery_incomplete",
          );
          await prisma.reviewExecutionWorkSlotV2.update({
            where: {
              executionId_workSlotId: {
                executionId: fixture.executionId,
                workSlotId: "discovery",
              },
            },
            data: {
              state: "satisfied",
              acceptedObservationRefId: "missing-ref",
            },
          });
          await expect(stage(request)).rejects.toThrow(
            "staged_pair_discovery_incomplete",
          );
          await prisma.reviewExecutionWorkSlotV2.update({
            where: {
              executionId_workSlotId: {
                executionId: fixture.executionId,
                workSlotId: "discovery",
              },
            },
            data: {
              acceptedObservationRefId: stagedEvidence!.observationRefId,
            },
          });
          await prisma.reviewEvidenceObservation.update({
            where: { observationId: stagedEvidence!.observationId },
            data: { pullRequestNumber: 2 },
          });
          await expect(stage(request)).rejects.toThrow(
            "staged_pair_discovery_incomplete",
          );
          await prisma.reviewEvidenceObservation.update({
            where: { observationId: stagedEvidence!.observationId },
            data: { pullRequestNumber: 1 },
          });
          const mismatchedBearer = (
            await kit.tokens.issue({
              ...authorization,
              mutationEpoch: authorization.mutationEpoch + 1n,
            })
          ).token;
          await expect(
            stage({ ...request, bearer: mismatchedBearer }),
          ).rejects.toThrow();
          await expect(
            stage({
              ...request,
              manifest: { ...pairManifest, snapshotHash: "0".repeat(64) },
            }),
          ).rejects.toThrow();
          const [first, second] = await Promise.all([
            stage(request),
            stage(request),
          ]);
          expect([first.status, second.status].sort()).toEqual([
            "acquired",
            "restored",
          ]);
          expect(first.lease.leaseId).toBe(second.lease.leaseId);
          expect(
            await capabilities.verifyLease(first.leaseCapability, new Date()),
          ).toMatchObject({
            authorizationId: authorization.authorizationId,
            leaseId: first.lease.leaseId,
          });
          expect(
            await prisma.reviewInvocationLeaseV2.count({
              where: {
                executionId: fixture.executionId,
                workSlotId: "lifecycle-1",
              },
            }),
          ).toBe(1);
          await expect(
            stage({ ...request, ownerIdHash: hash("other") }),
          ).rejects.toThrow("staged_pair_lease_denied");
          await expect(
            stage({ ...request, requestId: "another-attempt" }),
          ).rejects.toThrow("staged_pair_lease_denied");
          await prisma.reviewSafetyPolicySelector.deleteMany({
            where: { policyId, taskKind: "finding_pair_verification" },
          });
          await expect(stage(request)).rejects.toThrow(
            "staged_pair_lease_denied",
          );
          await prisma.reviewSafetyPolicySelector.create({
            data: {
              policyId,
              selectorOrdinal: 1,
              providerKind: "codex",
              taskKind: "finding_pair_verification",
            },
          });
          const old = new Date(Date.now() - 120000);
          await prisma.reviewInvocationLeaseV2.update({
            where: { leaseId: first.lease.leaseId },
            data: {
              acquiredAt: old,
              renewedAt: old,
              expiresAt: new Date(Date.now() - 60000),
            },
          });
          await expect(stage(request)).rejects.toThrow(
            "staged_pair_lease_denied",
          );
          await prisma.reviewInvocationLeaseV2.update({
            where: { leaseId: first.lease.leaseId },
            data: {
              state: "released",
              expiresAt: new Date(Date.now() + 30000),
            },
          });
          await expect(stage(request)).rejects.toThrow(
            "staged_pair_lease_denied",
          );
          return;
        }
        const read = (token = bearer) =>
          authority.readStagedGatewayV6(token, new AbortController().signal);
        expect(await read()).toMatchObject({ protocolVersion: 2 });
        get.mockRejectedValueOnce(new Error("test gateway offline"));
        expect(await read()).toBeNull();
        readAccountModelsV2.mockRejectedValueOnce(
          new Error("test model catalog offline"),
        );
        expect(await read()).toBeNull();
        expect(await read()).toMatchObject({ protocolVersion: 2 });

        async function whileSelectionLocked(
          change: "expiry" | "binding" | "safety",
        ) {
          let release!: () => void;
          let started!: (pid: number) => void;
          const held = new Promise<void>((resolve) => {
            release = resolve;
          });
          const ready = new Promise<number>((resolve) => {
            started = resolve;
          });
          const holder = prisma.$transaction(
            async (tx) => {
              const [backend] = await tx.$queryRaw<
                readonly { pid: number }[]
              >`SELECT pg_backend_pid() AS pid`;
              await tx.$queryRaw`SELECT "id" FROM "ProviderAccountConnection" WHERE "id" = ${connectionId} FOR UPDATE`;
              started(backend!.pid);
              await held;
              if (change === "binding")
                await tx.workspaceAccountBinding.update({
                  where: { id: bindingId },
                  data: {
                    revision: { increment: 1 },
                    policyRevision: { increment: 1 },
                  },
                });
              if (change === "safety")
                await tx.reviewSafetyPolicy.update({
                  where: { policyId },
                  data: { rolloutMode: "disabled" },
                });
            },
            { timeout: 15000 },
          );
          const holderPid = await ready;
          const pending = read();
          let blocked = false;
          try {
            for (let attempt = 0; attempt < 100; attempt++) {
              const [state] = await prisma.$queryRaw<
                readonly { blocked: boolean }[]
              >`SELECT EXISTS (
              SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
              AND ${holderPid} = ANY(pg_blocking_pids(pid))
              AND query LIKE '%ProviderAccountConnection%FOR UPDATE%'
            ) AS blocked`;
              if (state?.blocked) {
                blocked = true;
                break;
              }
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
            if (change === "expiry") clockOffset += 31000;
          } finally {
            release();
          }
          await holder;
          const result = await pending;
          expect(blocked).toBe(true);
          expect(result).toBeNull();
          if (change === "expiry") clockOffset = 0;
          if (change === "safety")
            await prisma.reviewSafetyPolicy.update({
              where: { policyId },
              data: { rolloutMode: "enabled" },
            });
          if (change !== "binding")
            expect(await read()).toMatchObject({ protocolVersion: 2 });
        }
        await whileSelectionLocked("expiry");
        await whileSelectionLocked("safety");
        nativeClockOffset = 31000;
        nativeLoad.mockRejectedValueOnce(
          new Error("native discovery unavailable"),
        );
        expect(await read()).toBeNull();
        nativeClockOffset += 1100;
        expect(await read()).toMatchObject({ protocolVersion: 2 });
        nativeClockOffset = 0;
        if (providerKind === "binding") {
          await whileSelectionLocked("binding");
          return;
        }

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
        if (providerKind === "github") {
          await prisma.gitHubInstallation.update({
            where: { id: `${prefix}-installation` },
            data: { status: "suspended" },
          });
          expect(await read()).toBeNull();
          await prisma.gitHubInstallation.update({
            where: { id: `${prefix}-installation` },
            data: { status: "active" },
          });
        } else {
          await prisma.gitLabUserAuthorization.update({
            where: { id: `${prefix}-gitlab-auth` },
            data: {
              status: "revoked",
              encryptedAccessToken: null,
              encryptedRefreshToken: null,
              revision: { increment: 1 },
            },
          });
          expect(await read()).toBeNull();
          await prisma.gitLabUserAuthorization.update({
            where: { id: `${prefix}-gitlab-auth` },
            data: {
              status: "active",
              encryptedAccessToken: "fixture",
              encryptedRefreshToken: "fixture",
              revision: { increment: 1 },
            },
          });
        }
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
        if (stagedEvidence) {
          await prisma.reviewExecutionObservationRefV2.deleteMany({
            where: { observationRefId: stagedEvidence.observationRefId },
          });
          await prisma.reviewEvidenceObservation.deleteMany({
            where: { observationId: stagedEvidence.observationId },
          });
        }
        await prisma.reviewSafetyPolicySelector.deleteMany({
          where: { policyId },
        });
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
        if (providerKind === "gitlab") {
          await prisma.gitLabProjectProvisioning.deleteMany({
            where: { workspaceId },
          });
          await prisma.gitLabUserAuthorization.deleteMany({
            where: { id: `${prefix}-gitlab-auth` },
          });
          await prisma.user.deleteMany({ where: { id: `${prefix}-user` } });
        }
        await fixture.dispose();
      }
    },
    30000,
  );
});
