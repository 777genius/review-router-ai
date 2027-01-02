import pg from "pg";
import { createRelatedTargetCapabilityReader } from "./review-related-target-capability";
import { createGitLabReviewLifecycleAccess } from "./gitlab/gitlab-review-lifecycle-access";
import { createGitLabRelatedTargetContextIssuer } from "./gitlab/gitlab-related-target-context-issuer";
import { readGitLabRuntimeTarget } from "./gitlab/gitlab-runtime-config-target";
import { loadAcceptedReviewInvocationManifests } from "./review-execution-publication-restore";
import { createRelatedTargetAdmission } from "./review-related-target-admission";
import { AcquireOrJoinInvocationFlight } from "@reviewrouter/features-review-executions";
import { PrismaReviewSafetyQueryRepository } from "@reviewrouter/features-review-run-control/composition";
import {
  ResolveReviewSafetyPolicy,
  ReviewSafetyDecisionKind,
  ReviewProviderKind as SafetyProvider,
  ReviewTaskKind as SafetyTask,
} from "@reviewrouter/features-review-run-control";
import { appendOcrRelatedTargetContext } from "@reviewrouter/shared";
import {
  createRelatedTargetGitLabComposition,
  ProductionReviewExecutionAttemptFactsAdapter,
} from "./review-action-v2-production-composition";
import {
  AcceptReviewObservation,
  ProviderResultCompletionStatus,
} from "@reviewrouter/features-review-evidence";
import { SystemClock } from "@reviewrouter/shared";
import { LiveReviewPublicationLifecycleStatus } from "@reviewrouter/features-review-publishing/v2";
import {
  createRelatedTargetFreshAttachment,
  createRelatedTargetAcceptedReadback,
} from "./review-related-target-fresh-attachment";
import { PrismaReviewObservationStore } from "@reviewrouter/features-review-evidence/composition";
import { observation as evidenceObservation } from "../../../packages/features/review-evidence/src/tests/fixtures";
import { createRelatedTargetEvidenceGuard } from "./review-related-target-evidence-guard";
import { relatedTargetContextHashV1 } from "./review-action-v2-related-target-context";
import {
  reviewActionV2PublishedSchemaDigest,
  reviewActionV2LegacySlot,
  relatedTargetContextExtensionV1,
  relatedTargetCodexContextExtensionV1,
  relatedTargetAgentCapabilityDigestsV1,
} from "@reviewrouter/protocol-review-action-v2";
import {
  ReviewProviderKind as EvidenceProviderKind,
  ReviewTaskKind as EvidenceTaskKind,
  normalizeProviderInvocationManifest,
  serializeProviderInvocationManifestCanonicalWireJson,
  buildProviderInvocationIdentity,
} from "@reviewrouter/features-review-evidence";
import { manifest as evidenceManifest } from "../../../packages/features/review-evidence/src/tests/fixtures";
import {
  validateReviewAssignmentManifest,
  canonicalReviewAssignmentManifestJson,
  canonicalReviewAssignmentManifestHashPreimage,
  canonicalReviewExecutionPlanHashPreimage,
  ReviewInvocationLeasePurpose,
  type ReviewWorkSlotPlan,
} from "@reviewrouter/features-review-executions";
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
  extractReviewLifecycleClaimV1,
  findingPairPlanDescriptorDigest,
  reviewerPlanDescriptorDigest,
  findingPairRequestPolicyDigestV1,
  findingPairResponseSchemaDigestV1,
  findingPairRoutePolicyDigestV1,
  lifecycleVerificationContract,
  lifecycleVerificationDescriptorDigest,
  reviewModelDispatchContract,
  reviewModelDispatchDescriptorDigest,
  type ReviewModelDispatchProfileV2,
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
  buildV4ModelDispatchCapabilities,
  reviewRunGatewayAllocationPreparationIdentity,
} from "./review-run-runtime-snapshot";

const url = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const hash = (s: string | Uint8Array) =>
  createHash("sha256").update(s).digest("hex");
describe.skipIf(!url)("staged authenticated gateway V6", () => {
  it.each([
    "github",
    "gitlab",
    "binding",
    "pair",
    "r01",
    "r01-gitlab",
    "r01-gitlab-multi",
    "r01-gitlab-mixed",
    "r01-gitlab-http",
  ] as const)(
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
      const isHttp = providerKind === "r01-gitlab-http";
      const isMixed = providerKind === "r01-gitlab-mixed";
      const isMulti = providerKind === "r01-gitlab-multi" || isMixed;
      const isR01 =
        providerKind === "r01" ||
        providerKind === "r01-gitlab" ||
        isMulti ||
        isHttp;
      const isGitlab =
        providerKind === "gitlab" ||
        providerKind === "r01-gitlab" ||
        isMulti ||
        isHttp;
      const agent = {
        profileRef: isR01 ? "ocr-approved" : "codex-approved",
        agentKind: isR01 ? "ocr" : "codex",
        binarySha256: "a".repeat(64),
        packageVersion: "1.2.3",
        modelTransports: ["account_gateway"],
        contextGateway: !isR01,
        cancellation: true,
      };
      const agent2 = isMixed
        ? {
            ...agent,
            agentKind: "codex",
            profileRef: "codex-approved",
            binarySha256: "c".repeat(64),
            contextGateway: true,
          }
        : agent;
      const agentDigest2 = hash(canonicalJson(agent2));
      const qualifiedV2 = {
        ocrCapabilityDigest: relatedTargetAgentCapabilityDigestsV1.ocr,
        codexCapabilityDigest: relatedTargetAgentCapabilityDigestsV1.codex,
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
      const provider2 = {
        ...provider,
        model: "model-1",
        ...(isMixed ? { agentProfileRef: agent2.profileRef } : {}),
      };
      const config = parseReviewConfigurationStrict({
        ...workspacePolicyFixture,
        providers: isMulti ? [provider, provider2] : [provider],
        updatePrDescription: false,
        execution: {
          ...workspacePolicyFixture.execution,
          providerLimit: isMulti ? 2 : 1,
          providerMaxParallel: 1,
          inlineMinAgreement: isMixed ? 2 : 1,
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
            sourceRunId: isHttp
              ? githubRepositoryId.toString()
              : `${prefix}-run`,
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
      const profileKey2 = providerProfileIdentityKey(
        {
          kind: "gateway_binding",
          authMode: "codex_account_gateway",
          bindingId,
          gatewayProfileRef: "profile",
        },
        provider2.model,
      );
      const reviewerId2 = `rr-reviewer-${hash(canonicalReviewRunReviewerIdentity({ providerProfileIdentityKey: profileKey2, agentProfileRef: agent2.profileRef, agentProfileDigest: agentDigest2 }))}`;
      const reviewer2 = {
        ...reviewer,
        reviewerId: reviewerId2,
        providerIndex: 1,
        requestedModel: provider2.model,
        agentProfile: agent2,
        agentProfileDigest: agentDigest2,
        providerVoteIdentityHash: hash(
          canonicalReviewRunReviewerVoteIdentity({
            providerVoteIdentityHash: hash(`${prefix}-vote`),
            reviewerId: reviewerId2,
          }),
        ),
      };
      const configJson = canonicalJson(config);
      const baseWithoutDispatch = parseReviewRunRuntimeSnapshot(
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
          inlineMinAgreement: isMixed ? 2 : 1,
          reviewers: isMulti ? [reviewer, reviewer2] : [reviewer],
          allocations: [allocation],
        }),
      );
      if (!baseWithoutDispatch || baseWithoutDispatch.snapshotVersion !== 4)
        throw new Error("bad_test_snapshot");
      const modelDispatchProfile: ReviewModelDispatchProfileV2 = {
        extensionId: reviewModelDispatchContract.extensionId,
        descriptorDigest: reviewModelDispatchDescriptorDigest,
        policyVersion: reviewModelDispatchContract.policyVersion,
        transports: ["account_gateway"],
        wireProtocols: ["openai-responses"],
        defaultAgentProfileRefs: { account_gateway: agent.profileRef },
        limits: {
          maxRequests: 32,
          maxConcurrentRequests: 1,
          maxRequestBytes: 16_777_216,
          maxResponseBytes: 8_388_608,
          maxOutputTokens: 32_768,
        },
      };
      const modelDispatchCapabilities = isR01
        ? buildV4ModelDispatchCapabilities({
            producer: baseWithoutDispatch.producer,
            effectivePolicyDigest: baseWithoutDispatch.effectivePolicyDigest,
            deadline: baseWithoutDispatch.deadline,
            configuration: config,
            reviewers: baseWithoutDispatch.reviewers,
            allocations: baseWithoutDispatch.allocations,
            profile: modelDispatchProfile,
          })
        : undefined;
      if (isR01 && !modelDispatchCapabilities)
        throw new Error("missing_test_dispatch_capabilities");
      const base = modelDispatchCapabilities
        ? parseReviewRunRuntimeSnapshot(
            canonicalJson({
              ...baseWithoutDispatch,
              modelDispatchCapabilities,
            }),
          )
        : baseWithoutDispatch;
      if (!base || base.snapshotVersion !== 4)
        throw new Error("bad_test_snapshot_with_dispatch");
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
        ...(isHttp ? { sourceRunId: githubRepositoryId.toString() } : {}),
        deadlineAt: deadline,
        authorizationDeadlineAt: deadline,
        ...(!isGitlab
          ? { githubRepositoryId }
          : { gitlabProjectId: githubRepositoryId.toString() }),
        runtimeSnapshotCanonicalJson: isR01
          ? canonicalJson(base)
          : pairV6
            ? canonicalJson(
                createReviewRunRuntimeSnapshotV7(pairV6, pairProfile),
              )
            : capabilityBearingV6(base),
        ...(isR01
          ? {
              schemaDigest: reviewActionV2PublishedSchemaDigest,
              providerVoteIdentityHash: reviewer.providerVoteIdentityHash,
              discoveryProviderKind: "ocr" as const,
              modelDispatchProfile,
            }
          : {}),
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
        ...(isR01
          ? {
              relatedTargetProfile: isMixed
                ? {
                    version: 2 as const,
                    agents: [
                      {
                        agentKind: "codex" as const,
                        profileRef: agent2.profileRef,
                        binarySha256: agent2.binarySha256,
                        packageVersion: agent2.packageVersion,
                        capabilityContract: "codex-related-target.v1" as const,
                        capabilityDigest: qualifiedV2.codexCapabilityDigest,
                        manifestVersion: 3 as const,
                        manifestExtensionId:
                          relatedTargetCodexContextExtensionV1.extensionId,
                        manifestCanonicalizerDigest:
                          relatedTargetCodexContextExtensionV1.canonicalizerDigest,
                      },
                      {
                        agentKind: "ocr" as const,
                        profileRef: agent.profileRef,
                        binarySha256: agent.binarySha256,
                        packageVersion: agent.packageVersion,
                        capabilityContract: "ocr-related-target.v1" as const,
                        capabilityDigest: qualifiedV2.ocrCapabilityDigest,
                        manifestVersion: 2 as const,
                        manifestExtensionId:
                          relatedTargetContextExtensionV1.extensionId,
                        manifestCanonicalizerDigest:
                          relatedTargetContextExtensionV1.canonicalizerDigest,
                      },
                    ],
                  }
                : {
                    ...relatedTargetContextExtensionV1,
                    binarySha256: agent.binarySha256,
                  },
            }
          : {}),
        agentProfilesJson: JSON.stringify(isMixed ? [agent2, agent] : [agent]),
        reviewerPlanProfile: {
          planVersion: 2,
          descriptorDigest: reviewerPlanDescriptorDigest,
        },
      });
      const prisma = fixture.prisma;
      if (isMulti) {
        await prisma.reviewRunAuthorization.update({
          where: { authorizationId: `${prefix}-auth` },
          data: {
            providerVoteLanes: [reviewer, reviewer2].map((row) => ({
              providerKind: row.agentProfile.agentKind,
              providerVoteIdentityHash: row.providerVoteIdentityHash,
            })),
          },
        });
        await prisma.reviewExecutionWorkSlotV2.create({
          data: {
            executionId: fixture.executionId,
            workSlotId: "discovery-2",
            planOrdinal: 4,
            taskKind: "finding_discovery",
            providerKind: isMixed ? "codex" : "ocr",
            providerVoteIdentityHash: reviewer2.providerVoteIdentityHash,
            shardKey: "discovery-2",
            required: true,
            attemptBudget: 1,
            retryPolicyVersion: "test-v1",
            state: "pending",
          },
        });
      }
      const policyId = `${prefix}-safety`;
      const stagedMultiObservations: string[] = [];
      let stagedEvidence:
        | { observationId: string; observationRefId: string }
        | undefined;
      const emergency =
        await prisma.reviewSafetyEmergencyControl.findFirstOrThrow({
          where: { policyScope: "global" },
        });
      try {
        if (!isGitlab) {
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
                ...(isMulti
                  ? [
                      {
                        modelId: provider2.model,
                        reasoning: null,
                        fast: null,
                        tools: { allowed: ["function"], default: "function" },
                      },
                    ]
                  : []),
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
            ...(isMulti
              ? [
                  {
                    modelId: provider2.model,
                    reasoning: null,
                    fast: null,
                    tools: {
                      allowed: ["function" as const],
                      default: "function" as const,
                    },
                  },
                ]
              : []),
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
        if (isR01) {
          // V4 production authority does not open the staged V6/V7 path.
          const v4Authority = createReviewRunGatewayAuthority({
            prisma,
            tokens: kit.tokens,
            clock: { now: () => new Date(Date.now() + clockOffset) },
            digest: new NodeSha256Digest(),
            runtimeSnapshots,
            env: {},
            v4CommandPrincipalReader: principalReader,
            safetyTarget: (auth, providerTasks) => ({
              workspaceId: auth.workspaceId,
              repositoryConnectionId: auth.repositoryConnectionId,
              scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
              providerTasks,
            }),
          });
          const principal = await principalReader.preflight(bearer);
          const githubTarget = isGitlab
            ? null
            : await v4Authority.readCheckoutTarget(prisma, authorization);
          const gitlabTarget = isGitlab
            ? await readGitLabRuntimeTarget(prisma, authorization, {})
            : null;
          if (
            (!githubTarget && !gitlabTarget) ||
            (githubTarget && gitlabTarget)
          )
            throw new Error("missing_test_target");
          const currentTarget = githubTarget
            ? { github: githubTarget }
            : { gitlab: gitlabTarget! };
          const currentConfiguration = vi.spyOn(
            runtimeSnapshots,
            "matchesStagedCheckout",
          );
          const invokeV4 = (candidate = authorization!, who = principal) =>
            prisma.$transaction(async (tx) => {
              const locked = await v4Authority.lockV4CommandAuthority(
                tx,
                who,
                candidate,
                currentTarget,
              );
              if (!locked) return false;
              try {
                locked.assert(Date.now());
                expect(() => locked.assert(deadline.getTime())).toThrow();
                return true;
              } finally {
                locked.close();
              }
            });
          try {
            expect(await invokeV4()).toBe(true);
            expect(currentConfiguration).not.toHaveBeenCalled();
            const activeVersion =
              await prisma.reviewConfigurationVersion.findFirstOrThrow({
                where: { workspaceId },
                orderBy: { version: "desc" },
              });
            await prisma.reviewConfigurationVersion.update({
              where: { id: activeVersion.id },
              data: { version: activeVersion.version + 1 },
            });
            try {
              // A later settings edit cannot replace the admitted run snapshot.
              expect(await invokeV4()).toBe(true);
            } finally {
              await prisma.reviewConfigurationVersion.update({
                where: { id: activeVersion.id },
                data: { version: activeVersion.version },
              });
            }
            expect(
              await v4Authority.readStagedGatewayV6(
                bearer,
                new AbortController().signal,
              ),
            ).toBeNull();
            expect(
              await prisma.$transaction((tx) =>
                v4Authority.lockStagedV7CommandAuthority(
                  tx,
                  principal,
                  authorization!,
                  currentTarget,
                ),
              ),
            ).toBeNull();
            expect(
              await prisma.$transaction((tx) =>
                authority.lockV4CommandAuthority(
                  tx,
                  principal,
                  authorization!,
                  currentTarget,
                ),
              ),
            ).toBeNull();
            expect(
              await invokeV4({
                ...authorization,
                schemaDigest: "d".repeat(64),
              }),
            ).toBe(false);
            expect(
              await invokeV4({
                ...authorization,
                producerReleaseId: `${prefix}-other-release`,
              }),
            ).toBe(false);
            expect(
              await invokeV4({
                ...authorization,
                mutationEpoch: authorization.mutationEpoch + 1n,
              }),
            ).toBe(false);
            expect(
              await invokeV4({ ...authorization, providerVoteLanes: [] }),
            ).toBe(false);
            const otherReader = new PrismaLockedReviewRunPrincipalReader(
              kit.tokens,
            );
            const otherPrincipal = await otherReader.preflight(bearer);
            await expect(
              invokeV4(authorization, otherPrincipal),
            ).rejects.toThrow();
            const allocation = vi
              .spyOn(runtimeSnapshots, "isAllocationLive")
              .mockResolvedValueOnce(false);
            try {
              expect(await invokeV4()).toBe(false);
            } finally {
              allocation.mockRestore();
            }
          } finally {
            currentConfiguration.mockRestore();
          }
          const slots = await prisma.reviewExecutionWorkSlotV2.findMany({
            where: { executionId: fixture.executionId },
            orderBy: { planOrdinal: "asc" },
          });
          const plan = validateReviewAssignmentManifest(
            {
              manifestVersion: 1,
              assignments: slots
                .map((slot) => ({
                  workSlotId: slot.workSlotId,
                  paths:
                    slot.workSlotId === "discovery" ||
                    (isMulti && slot.workSlotId === "discovery-2")
                      ? ["src/a.ts"]
                      : [],
                }))
                .sort((a, b) =>
                  a.workSlotId < b.workSlotId
                    ? -1
                    : a.workSlotId > b.workSlotId
                      ? 1
                      : 0,
                ),
              eligiblePaths: ["src/a.ts"],
              uncoveredPaths: [],
              excludedPaths: [],
            },
            slots.map((slot) => slot.workSlotId),
          );
          const assignmentHash = hash(
            canonicalReviewAssignmentManifestHashPreimage(
              canonicalReviewAssignmentManifestJson(plan),
            ),
          );
          const execution = await prisma.reviewExecutionV2.findUniqueOrThrow({
            where: { executionId: fixture.executionId },
          });
          const workSlots = slots.map(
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
          const planHash = hash(
            canonicalReviewExecutionPlanHashPreimage({
              assignmentManifestHash: assignmentHash,
              compatibilityKey: execution.compatibilityKey,
              reviewRevisionHash: execution.reviewRevisionHash,
              workSlots,
            }),
          );
          await prisma.reviewExecutionV2.update({
            where: { executionId: fixture.executionId },
            data: {
              assignmentManifestVersion: 1,
              assignmentManifestHash: assignmentHash,
              assignmentManifestJson: plan,
              planHash,
            },
          });
          const threadBody =
            "**Major - Broken handling**\n\nThe error is ignored.\n\n<!-- review-router-finding:bbbbbbbbbbbbbbbbbbbbbbbb -->";
          const createdAt = "2026-10-20T00:00:00.000Z",
            historyCut = "2026-10-19T00:00:00.000Z";
          const claim = extractReviewLifecycleClaimV1(threadBody, null);
          const witness = {
            targetId: `rrt_${hash(`${"b".repeat(40)}\n101\n${"b".repeat(24)}`).slice(0, 16)}`,
            threadId: "b".repeat(40),
            fingerprint: "b".repeat(24),
            parentId: "101",
            parentCreatedAt: createdAt,
            parentUpdatedAt: createdAt,
            parentBodyHash: hash(threadBody),
            claimHash: hash(
              `${lifecycleVerificationContract.executor}:claim\0${canonicalJson(claim)}`,
            ),
            commentStateHash: hash("thread-state"),
            ledgerWatermark: "0",
            originalPath: "src/a.ts",
            currentPath: "src/a.ts",
            originalLine: 1,
            currentLine: null,
            severity: "major" as const,
            resolutionHistory: {
              historyCut,
              guardVersion: "1",
              state: "no_prior_since_creation" as const,
            },
          };
          let context = canonicalJson({
            version: 1,
            reviewedHeadSha: authorization.headSha,
            reviewRevisionHash: authorization.reviewRevisionHash,
            lifecycleStateHash: hash("live"),
            targets: [witness],
          });
          const liveTarget = {
            targetId: witness.targetId,
            threadId: witness.threadId,
            markerFingerprint: witness.fingerprint,
            threadStateHash: witness.commentStateHash,
            isResolved: false,
            parentOwnedByIntegration: true,
            hasRelevantInteractionAfterParent: false,
            parentCreatedAt: new Date(createdAt),
            parentCommentId: witness.parentId,
            parentBodyHash: witness.parentBodyHash,
            lastRelevantChangeAt: new Date(createdAt),
          };
          const liveObservation = {
            targetId: witness.targetId,
            body: threadBody,
            diffHunk: null,
            parentUpdatedAt: createdAt,
            parentPath: "src/a.ts",
            parentLine: null,
            parentOriginalLine: 1,
            threadPath: "src/a.ts",
            threadLine: null,
            threadOriginalLine: 1,
          };
          let humanEdit = false,
            freshClockOffset = 0,
            sourceCalls = 0,
            revokeDuringScm = false,
            revokeLeaseDuringScm = false;
          const beforeSource = async () => {
            sourceCalls++;
            if (revokeLeaseDuringScm) {
              revokeLeaseDuringScm = false;
              await prisma.reviewInvocationLeaseV2.update({
                where: { leaseId: `${prefix}-r01-lease` },
                data: { state: "revoked" },
              });
            }
            if (revokeDuringScm) {
              revokeDuringScm = false;
              await prisma.reviewRunAuthorization.update({
                where: { authorizationId: authorization!.authorizationId },
                data: { state: "revoked", revokedAt: new Date() },
              });
            }
          };
          // Adapter output is synthetic for both providers; this is not live SCM.
          const gitlabObservation = {
            targetId: witness.targetId,
            body: threadBody,
            parentUpdatedAt: createdAt,
            threadCommentCount: 1,
            hasHumanReply: false,
            resolvable: true,
            position: {
              newPath: "src/a.ts",
              oldPath: "src/a.ts",
              newLine: null,
              oldLine: 1,
              headSha: authorization!.headSha,
            },
          };
          const common = {
            status: LiveReviewPublicationLifecycleStatus.Available as const,
            reviewedHeadSha: authorization!.headSha,
            commandLedgerWatermark: 0n,
            targets: [liveTarget],
          };
          const source = isGitlab
            ? {
                provider: "gitlab" as const,
                resolveForReview: async () => {
                  await beforeSource();
                  return {
                    ...common,
                    targets: [
                      humanEdit
                        ? {
                            ...liveTarget,
                            hasRelevantInteractionAfterParent: true,
                          }
                        : liveTarget,
                    ],
                    observations: [
                      humanEdit
                        ? {
                            ...gitlabObservation,
                            hasHumanReply: true,
                            threadCommentCount: 2,
                          }
                        : gitlabObservation,
                    ],
                  };
                },
              }
            : {
                provider: "github" as const,
                resolveForReview: async () => {
                  await beforeSource();
                  return {
                    ...common,
                    targets: [
                      humanEdit
                        ? {
                            ...liveTarget,
                            hasRelevantInteractionAfterParent: true,
                          }
                        : liveTarget,
                    ],
                    observations: [liveObservation],
                  };
                },
              };
          const history = {
            read: async () => [
              {
                threadId: witness.threadId,
                version: 1,
                historyCut: {
                  activatedAt: historyCut,
                  activationVersion: 1,
                  writerDigest: hash("writer"),
                },
                confirmed: null,
                pending: [],
              },
            ],
          };
          let productionLifecycle:
            | ReturnType<typeof createGitLabReviewLifecycleAccess>
            | undefined;
          if (isGitlab) {
            await prisma.repositoryConnection.update({
              where: { id: repositoryConnectionId },
              data: {
                lifecycleResolutionMode: "guarded",
                lifecycleResolutionActivatedAt: new Date(historyCut),
                lifecycleResolutionActivationVersion: 1,
                lifecycleResolutionWriterDigest: hash("writer"),
              },
            });
            await prisma.reviewThreadResolutionGuardV1.create({
              data: {
                ...fixture.scope,
                threadId: witness.threadId,
                version: 1,
              },
            });
            const lifecycle = createGitLabReviewLifecycleAccess({
              authorizations: {
                resolveReviewRunAuthorizationToken: async ({
                  token,
                }: {
                  token: string;
                }) =>
                  token === bearer
                    ? { status: "valid", authorization }
                    : { status: "revoked" },
              } as never,
              readTarget: (auth) => readGitLabRuntimeTarget(prisma, auth, {}),
              confirmAuthority: (token, auth, target) =>
                authority.confirmAccountGatewayAuthority(
                  token,
                  auth,
                  undefined,
                  target,
                ),
              readInventory: async () => source.resolveForReview() as never,
              maxInFlight: 1,
              timeoutMs: 10_000,
            });
            productionLifecycle = lifecycle;
            let issuerClockOffset = 0;
            const opts = {
              enabled: true,
              prisma,
              principalReader,
              authority: v4Authority,
              lifecycle,
              clock: { now: () => new Date(Date.now() + issuerClockOffset) },
              env: {},
              ...(isMixed ? { qualifiedV2 } : {}),
            };
            const issuer = createGitLabRelatedTargetContextIssuer(opts);
            const args = {
              bearer,
              executionId: fixture.executionId,
              workSlotId: "discovery",
              signal: new AbortController().signal,
            };
            if (isMulti) {
              const reader = createRelatedTargetCapabilityReader({
                releases: repos.producerReleases,
                ...(isMixed ? { qualifiedV2 } : {}),
              });
              const capability = await reader(authorization, base);
              expect(capability).toMatchObject({
                version: isMixed ? 3 : 2,
                lanes: expect.arrayContaining([
                  expect.objectContaining({
                    providerVoteIdentityHash: reviewer.providerVoteIdentityHash,
                  }),
                  expect.objectContaining({
                    providerVoteIdentityHash:
                      reviewer2.providerVoteIdentityHash,
                  }),
                ]),
              });
              const first = await issuer(args);
              const second = await issuer({
                ...args,
                workSlotId: "discovery-2",
              });
              expect(first.workSlotId).toBe("discovery");
              expect(second.workSlotId).toBe("discovery-2");
              expect(first.contextHash).toBe(second.contextHash);
              const foreignVote = hash("foreign-lane");
              const foreignSlots = workSlots.map((slot) =>
                slot.workSlotId === "discovery-2"
                  ? { ...slot, providerVoteIdentityHash: foreignVote }
                  : slot,
              );
              const foreignPlanHash = hash(
                canonicalReviewExecutionPlanHashPreimage({
                  assignmentManifestHash: assignmentHash,
                  compatibilityKey: execution.compatibilityKey,
                  reviewRevisionHash: execution.reviewRevisionHash,
                  workSlots: foreignSlots,
                }),
              );
              await prisma.reviewExecutionWorkSlotV2.update({
                where: {
                  executionId_workSlotId: {
                    executionId: fixture.executionId,
                    workSlotId: "discovery-2",
                  },
                },
                data: { providerVoteIdentityHash: foreignVote },
              });
              await prisma.reviewExecutionV2.update({
                where: { executionId: fixture.executionId },
                data: { planHash: foreignPlanHash },
              });
              const sourceBeforeForeignVote = sourceCalls;
              try {
                await expect(
                  issuer({ ...args, workSlotId: "discovery-2" }),
                ).rejects.toThrow("gitlab_related_context_unavailable");
                expect(sourceCalls).toBe(sourceBeforeForeignVote);
              } finally {
                await prisma.reviewExecutionWorkSlotV2.update({
                  where: {
                    executionId_workSlotId: {
                      executionId: fixture.executionId,
                      workSlotId: "discovery-2",
                    },
                  },
                  data: {
                    providerVoteIdentityHash:
                      reviewer2.providerVoteIdentityHash,
                  },
                });
                await prisma.reviewExecutionV2.update({
                  where: { executionId: fixture.executionId },
                  data: { planHash },
                });
              }
              await expect(
                issuer({ ...args, workSlotId: "missing" }),
              ).rejects.toThrow("gitlab_related_context_unavailable");
              const context = first.canonicalContext;
              const scopeHash = hash(canonicalJson(fixture.scope));
              const ruleText = appendOcrRelatedTargetContext(
                JSON.stringify(
                  { rules: [{ rule: "review this path" }] },
                  null,
                  2,
                ) + "\n",
                first.targets,
                true,
              );
              const digest = {
                digest: async (bytes: Uint8Array) => hash(bytes),
                digestUtf8: async (value: string) => hash(value),
              };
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
              const safetyQueries = new PrismaReviewSafetyQueryRepository(
                prisma,
              );
              const safety = await new ResolveReviewSafetyPolicy({
                clock: { now: () => new Date() },
                digest: new NodeSha256Digest(),
                policyQueries: safetyQueries,
                emergencyQueries: safetyQueries,
              }).resolveReviewSafetyPolicy({
                decisionKind: ReviewSafetyDecisionKind.InvocationLeaseAdmission,
                target: {
                  ...fixture.scope,
                  providerTasks: [
                    {
                      providerKind: SafetyProvider.Ocr,
                      taskKind: SafetyTask.CodeReview,
                    },
                  ],
                },
              });
              expect(safety.effectAllowed).toBe(true);
              const admission = createRelatedTargetAdmission({
                enabled: true,
                prisma,
                principalReader,
                authority: v4Authority,
                executionStore: fixture.executions,
                capabilities,
                clock: { now: () => new Date() },
                digest: new NodeSha256Digest(),
                env: {},
                sourceForProvider: (kind: "github" | "gitlab") =>
                  kind === source.provider ? source : null,
                history,
                ...(isMixed ? { qualifiedV2 } : {}),
              });
              const evidenceGuard = createRelatedTargetEvidenceGuard({
                enabled: true,
                prisma,
                principalReader,
                authority: v4Authority,
                capabilities,
                clock: { now: () => new Date() },
                digest,
                executionStore: fixture.executions,
                env: {},
                ...(isMixed ? { qualifiedV2 } : {}),
              });
              const store = new PrismaReviewObservationStore(prisma);
              const attempts = new ProductionReviewExecutionAttemptFactsAdapter(
                {
                  executions: fixture.executions,
                  authorizations: repos.authorizations,
                  releases: repos.producerReleases,
                  digest,
                  clock: new SystemClock(),
                },
              );
              const flights = new AcquireOrJoinInvocationFlight(
                fixture.executions,
                fixture.executions,
                fixture.executions,
              );
              const {
                renderOcrRelatedTargetSuffix,
                buildCodexRelatedReviewOutputSchema,
              } = await import("@reviewrouter/shared");
              const refs = [] as string[];
              for (const [index, lane] of [
                { reviewer, provider, slot: "discovery" },
                {
                  reviewer: reviewer2,
                  provider: provider2,
                  slot: "discovery-2",
                },
              ].entries()) {
                const tag = `${prefix}-multi-${index}`;
                const codex = isMixed && index === 1,
                  laneAgent = codex ? agent2 : agent;
                const laneSafety = codex
                  ? await new ResolveReviewSafetyPolicy({
                      clock: { now: () => new Date() },
                      digest: new NodeSha256Digest(),
                      policyQueries: safetyQueries,
                      emergencyQueries: safetyQueries,
                    }).resolveReviewSafetyPolicy({
                      decisionKind:
                        ReviewSafetyDecisionKind.InvocationLeaseAdmission,
                      target: {
                        ...fixture.scope,
                        providerTasks: [
                          {
                            providerKind: SafetyProvider.Codex,
                            taskKind: SafetyTask.CodeReview,
                          },
                        ],
                      },
                    })
                  : safety;
                expect(laneSafety.effectAllowed).toBe(true);
                const prompt = codex
                  ? `Review this change.${renderOcrRelatedTargetSuffix(first.targets)}`
                  : undefined;
                const outputSchema = codex
                  ? buildCodexRelatedReviewOutputSchema([witness.targetId])
                  : undefined;
                const outputSchemaHash = codex
                  ? hash(canonicalJson(outputSchema))
                  : undefined;
                const laneRuleText = codex
                  ? canonicalJson({ prompt, outputSchema })
                  : ruleText;
                const baseSemantic = {
                  revision: {
                    headSha: authorization.headSha,
                    baseSha: authorization.baseSha,
                    mergeBaseSha: authorization.mergeBaseSha,
                  },
                  engine: {
                    profileRef: laneAgent.profileRef,
                    binarySha256: laneAgent.binarySha256,
                    packageVersion: laneAgent.packageVersion,
                  },
                  model: { model: lane.provider.model },
                  assignedPaths: ["src/a.ts"],
                };
                const semanticPreimage = canonicalJson(
                  codex
                    ? {
                        ...baseSemantic,
                        contract: "codex-semantic-identity.v1",
                        promptHash: hash(prompt!),
                        outputSchemaHash,
                        contextHash: relatedTargetContextHashV1(context),
                      }
                    : {
                        ...baseSemantic,
                        contract: "ocr-semantic-identity.v1",
                        rules: { ruleTextHash: hash(ruleText) },
                      },
                );
                const manifest = normalizeProviderInvocationManifest({
                  ...evidenceManifest({
                    providerKind: codex
                      ? EvidenceProviderKind.Codex
                      : EvidenceProviderKind.Ocr,
                    taskKindSet: [EvidenceTaskKind.FindingDiscovery],
                    scopeHash,
                    producerReleaseId: authorization.producerReleaseId,
                    requestedModel: lane.provider.model,
                    selectedProtocolVersion:
                      authorization.selectedProtocolVersion,
                    providerRequestEnvelopeHash: hash(semanticPreimage),
                    lifecycleTargetSetHash: hash(canonicalJson([witness])),
                    liveLifecycleStateHash:
                      JSON.parse(context).lifecycleStateHash,
                  }),
                  ...(outputSchemaHash ? { outputSchemaHash } : {}),
                  manifestVersion: codex ? 3 : 2,
                  relatedTargetContextCanonicalJson: context,
                });
                const identity = await buildProviderInvocationIdentity(digest, {
                  manifest,
                  providerVoteIdentityHash:
                    lane.reviewer.providerVoteIdentityHash,
                });
                const request = {
                  bearer,
                  executionId: fixture.executionId,
                  workSlotId: lane.slot,
                  manifestCanonicalJson:
                    serializeProviderInvocationManifestCanonicalWireJson(
                      manifest,
                    ),
                  manifestKey: identity.manifestKey,
                  providerInvocationKey: identity.providerInvocationKey,
                  providerVoteIdentityHash:
                    lane.reviewer.providerVoteIdentityHash,
                  requestId: `${tag}-request`,
                  ownerIdHash: hash(`${tag}-owner`),
                  semanticPreimage,
                  ruleText: laneRuleText,
                  leaseSafetyDecisionHash: laneSafety.safetyDecisionHash,
                };
                if (codex && prompt && outputSchema) {
                  await expect(
                    admission({
                      ...request,
                      semanticPreimage: '{"private-prompt-marker":',
                    }),
                  ).rejects.toMatchObject({
                    statusCode: 403,
                    issues: ["related_target_lease_denied"],
                  });
                  // Rehash the forged inputs too: rejection must come from the
                  // server's schema and live context checks, not a stale hash.
                  for (const forged of [
                    {
                      prompt,
                      outputSchema: {
                        ...outputSchema,
                        additionalProperties: true,
                      },
                    },
                    {
                      prompt:
                        "Review this change without the required context.",
                      outputSchema,
                    },
                  ]) {
                    const forgedSchemaHash = hash(
                      canonicalJson(forged.outputSchema),
                    );
                    const forgedSemantic = canonicalJson({
                      ...JSON.parse(semanticPreimage),
                      promptHash: hash(forged.prompt),
                      outputSchemaHash: forgedSchemaHash,
                    });
                    const forgedManifest = normalizeProviderInvocationManifest({
                      ...manifest,
                      outputSchemaHash: forgedSchemaHash,
                      providerRequestEnvelopeHash: hash(forgedSemantic),
                    });
                    const forgedIdentity =
                      await buildProviderInvocationIdentity(digest, {
                        manifest: forgedManifest,
                        providerVoteIdentityHash:
                          lane.reviewer.providerVoteIdentityHash,
                      });
                    await expect(
                      admission({
                        ...request,
                        semanticPreimage: forgedSemantic,
                        ruleText: canonicalJson(forged),
                        manifestCanonicalJson:
                          serializeProviderInvocationManifestCanonicalWireJson(
                            forgedManifest,
                          ),
                        manifestKey: forgedIdentity.manifestKey,
                        providerInvocationKey:
                          forgedIdentity.providerInvocationKey,
                      }),
                    ).rejects.toThrow();
                  }
                }
                const internal = await admission(request);
                const command = {
                  scope: fixture.scope,
                  executionId: fixture.executionId,
                  workSlotId: lane.slot,
                  purpose: ReviewInvocationLeasePurpose.ProviderExecution,
                  providerInvocationKey: identity.providerInvocationKey,
                  preparedManifestKey: identity.manifestKey,
                  preparedManifestCanonicalJson: request.manifestCanonicalJson,
                  providerVoteIdentityHash:
                    lane.reviewer.providerVoteIdentityHash,
                  leaseId: `${tag}-lease`,
                  attemptId: `${tag}-attempt`,
                  sourceObservationId: null,
                  acquireRequestIdHash: hash(`${tag}-request`),
                  acquireRequestHash: hash(`${tag}-body`),
                  ownerIdHash: request.ownerIdHash,
                  leaseCapabilityId: `${tag}-cap`,
                  capabilitySigningKeyId: "test-key",
                  leaseSafetyDecisionHash: laneSafety.safetyDecisionHash,
                  now: new Date(),
                  expiresAt: new Date(Date.now() + 60_000),
                  resultReportUntil: new Date(Date.now() + 120_000),
                  retainUntil: deadline,
                  notAfter: deadline,
                  limits: {
                    profileId: `${prefix}-limits`,
                    maxWorkSlots: 200,
                    maxAttemptBudget: 4,
                    maxProjectionBytes: 2_000_000,
                    maxFindingCount: 2000,
                    maxLeaseDurationMs: 600_000,
                    maxResultReportDurationMs: 1_200_000,
                  },
                };
                const acquired = await flights.execute(command, internal);
                expect(acquired.status).toBe("owner_acquired");
                const lease = await fixture.executions.findLease(
                  acquired.flight!.ownerLeaseId,
                );
                if (!lease) throw new Error("missing_multi_lease");
                const signedLease = await capabilities.issueLease(
                  lease,
                  scopeHash,
                  new Date(),
                );
                const base = evidenceObservation();
                const payload = {
                  ...base.payload,
                  normalizedFindings: base.payload.normalizedFindings.map(
                    (finding) => ({
                      ...finding,
                      relatedTargetComparisons: [
                        {
                          targetId: witness.targetId,
                          verdict: "same" as const,
                        },
                      ],
                    }),
                  ),
                };
                const accept = new AcceptReviewObservation({
                  attempts,
                  observations: store,
                  identities: { nextObservationId: () => `${tag}-observation` },
                  safety: {
                    resolveEvidenceWriteDecision: async () => ({
                      effectAllowed: true,
                      safetyDecisionHash: hash("safety"),
                    }),
                  },
                  contextAttestations: {
                    verifyAcceptedAttestation: async () => {
                      throw new Error("unexpected");
                    },
                  },
                  investigationCertificates: {
                    verifyAcceptedCertificate: async () => {
                      throw new Error("unexpected");
                    },
                  },
                  investigationCertificateAcceptanceEnabled: false,
                  digest,
                  clock: { nowMs: () => Date.now() },
                  reuseTtlMs: 60_000,
                  retainTtlMs: 600_000,
                });
                const accepted = await accept.execute(
                  {
                    attemptId: lease.attemptId!,
                    leaseCapabilityId: lease.leaseCapabilityId,
                    sourceLeaseId: lease.leaseId,
                    ownerIdHash: lease.ownerIdHash,
                    sourceFencingToken: lease.fencingToken.toString(),
                    completionStatus: ProviderResultCompletionStatus.Success,
                    schemaValidated: true,
                    fullyConsumed: true,
                    actualModel: lane.provider.model,
                    payload,
                    qualityFlags: [],
                    transportAttemptCount: 1,
                    contextDependencyAttestationId: null,
                    contextDependencyAttestationHash: null,
                    investigationCertificateId: null,
                    investigationCertificateHash: null,
                  },
                  {
                    verifyRelatedTargetEvidence: async (facts) =>
                      evidenceGuard({
                        bearer,
                        leaseCapability: signedLease,
                        contextHash: relatedTargetContextHashV1(context),
                        facts,
                      }),
                  },
                );
                expect(accepted.status).toBe("accepted");
                const observation = accepted.observation!;
                stagedMultiObservations.push(observation.observationId);
                const snapshot = await fixture.executions.findExecution(
                  fixture.executionId,
                );
                if (!snapshot) throw new Error("missing_multi_execution");
                const refId = `${tag}-ref`;
                const fresh = createRelatedTargetFreshAttachment({
                  enabled: true,
                  prisma,
                  principalReader,
                  authority: v4Authority,
                  evidenceGuard,
                  clock: { now: () => new Date() },
                  capabilities,
                  env: {},
                  sourceForProvider: (kind) =>
                    kind === source.provider ? source : null,
                  history,
                  ...(isMixed ? { qualifiedV2 } : {}),
                });
                const attachRequest = {
                  authorizationToken: bearer,
                  leaseCapability: signedLease,
                  executionId: fixture.executionId,
                  workSlotId: lane.slot,
                  observationId: observation.observationId,
                  providerInvocationKey: identity.providerInvocationKey,
                  providerVoteIdentityHash:
                    lane.reviewer.providerVoteIdentityHash,
                  payloadHash: observation.payloadHash,
                  byteCount: observation.byteCount,
                  findingCount: observation.findingCount,
                } as never;
                const prepared = await fresh({
                  request: attachRequest,
                  authorization,
                  snapshot,
                  lease,
                  observationRefId: refId,
                });
                const attached = await fixture.executions.attachObservation(
                  {
                    scope: fixture.scope,
                    executionId: fixture.executionId,
                    workSlotId: lane.slot,
                    observationRefId: refId,
                    observationId: observation.observationId,
                    providerInvocationKey: identity.providerInvocationKey,
                    providerVoteIdentityHash:
                      lane.reviewer.providerVoteIdentityHash,
                    payloadHash: observation.payloadHash,
                    byteCount: observation.byteCount,
                    findingCount: observation.findingCount,
                    eligibilityPolicyVersion: "fixture",
                    leaseId: lease.leaseId,
                    ownerIdHash: lease.ownerIdHash,
                    leaseCapabilityId: lease.leaseCapabilityId,
                    fencingToken: lease.fencingToken,
                    now: new Date(),
                  },
                  prepared.internal,
                );
                expect(attached.status).toBe("attached");
                if (codex) {
                  const persisted =
                    await prisma.reviewInvocationLeaseV2.findUniqueOrThrow({
                      where: { leaseId: lease.leaseId },
                    });
                  expect(persisted.preparedManifestCanonicalJson).not.toContain(
                    prompt!,
                  );
                  const after = await fixture.executions.findExecution(
                    fixture.executionId,
                  );
                  const released = await fixture.executions.findLease(
                    lease.leaseId,
                  );
                  if (!after || !released)
                    throw new Error("missing_codex_attachment");
                  const readback = createRelatedTargetAcceptedReadback({
                    enabled: true,
                    prisma,
                    principalReader,
                    authority: v4Authority,
                    evidenceGuard,
                    clock: { now: () => new Date() },
                    capabilities,
                    env: {},
                    sourceForProvider: (kind) =>
                      kind === source.provider ? source : null,
                    history,
                    qualifiedV2,
                  });
                  const readbackInput = {
                    request: attachRequest,
                    authorization,
                    snapshot: after,
                    lease: released,
                    observationRefId: refId,
                  };
                  expect((await readback(readbackInput)).contextHash).toBe(
                    relatedTargetContextHashV1(context),
                  );
                  humanEdit = true;
                  await expect(readback(readbackInput)).rejects.toThrow();
                  humanEdit = false;
                  await prisma.reviewRunAuthorization.update({
                    where: { authorizationId: authorization.authorizationId },
                    data: { state: "revoked", revokedAt: new Date() },
                  });
                  try {
                    await expect(readback(readbackInput)).rejects.toThrow();
                  } finally {
                    await prisma.reviewRunAuthorization.update({
                      where: { authorizationId: authorization.authorizationId },
                      data: { state: "active", revokedAt: null },
                    });
                  }
                }
                refs.push(observation.observationId);
              }
              const { createRelatedTargetPublicationVerifier } =
                await import("../../worker/src/review-related-target-publication-verifier");
              const { createRelatedTargetVotePolicyReader } =
                await import("../../worker/src/review-related-target-vote-policy");
              const acceptedSnapshot = await fixture.executions.findExecution(
                fixture.executionId,
              );
              if (!acceptedSnapshot) throw new Error("missing_multi_snapshot");
              const ledger = refs.sort().map((observationId) => ({
                observationId,
                findingIndex: 0,
                sourceFindingId: `rr:finding:${hash(`${observationId}\0${0}`).slice(0, 40)}`,
                status: "same",
                targetId: witness.targetId,
                lineageId: witness.fingerprint,
              }));
              const projection = {
                authoritativeObservationIds: refs,
                relatedTargetSourceLedger: ledger,
                occurrences: [
                  {
                    lineageId: witness.fingerprint,
                    state: "reconfirmed",
                    sourceFindingIds: ledger.map((row) => row.sourceFindingId),
                    observationIds: refs,
                  },
                ],
                publishing: { inlineReviewChunks: [], lifecycle: [] },
              };
              const projectionJson = canonicalJson(projection),
                projectionHash = hash(projectionJson);
              const snapshot = {
                ...acceptedSnapshot,
                artifact: {
                  projectionHash,
                  projectionEnvelopeVersion: 1,
                  projectionEnvelopeJson: projectionJson,
                },
              } as never;
              const permit = {
                ...fixture.scope,
                executionId: fixture.executionId,
                generation: acceptedSnapshot.execution.generation,
                authorizationId: authorization.authorizationId,
                producerReleaseId: authorization.producerReleaseId,
                reviewedHeadSha: authorization.headSha,
                reviewRevisionHash: authorization.reviewRevisionHash,
                projectionHash,
              } as never;
              const workerDependencies = {
                observations: store,
                executions: fixture.executions,
                sourceForProvider: (kind: "github" | "gitlab") =>
                  kind === source.provider ? source : null,
                history,
              };
              const policy = createRelatedTargetVotePolicyReader({
                authorizations: repos.authorizations,
                releases: repos.producerReleases,
                ...(isMixed
                  ? {
                      qualifiedCapabilityDigests: {
                        ocr: qualifiedV2.ocrCapabilityDigest,
                        codex: qualifiedV2.codexCapabilityDigest,
                      },
                    }
                  : {}),
              });
              const worker = createRelatedTargetPublicationVerifier({
                ...workerDependencies,
                readVotePolicy: policy,
              });
              const { composeProductionRelatedTargetPublication } =
                await import("../../worker/src/review-related-target-production-composition");
              const {
                createProductionReviewInvestigationPublicationEffectGate,
              } =
                await import("../../worker/src/review-v2-production-publication-effect-gate");
              const productionRelated =
                composeProductionRelatedTargetPublication({
                  observations: store,
                  executions: fixture.executions,
                  history,
                  authorizations: repos.authorizations,
                  releases: repos.producerReleases,
                  identities: repos.repositoryIdentities,
                  gitlabSource: source as never,
                });
              const productionGate =
                createProductionReviewInvestigationPublicationEffectGate({
                  executions: { findExecution: async () => snapshot },
                  observations: store,
                  investigations: { findByCertificateId: async () => null },
                  authorizations: repos.authorizations,
                  rollout: {
                    execute: async () => {
                      throw new Error("unexpected_rollout");
                    },
                  },
                  ...productionRelated,
                });
              const productionEffect = {
                provider: "gitlab",
                permit,
                operation: { publicationKind: "summary" },
              } as never;
              expect(await productionGate.authorize(productionEffect)).toBe(
                "allowed",
              );
              const storedRelease =
                await prisma.producerRelease.findUniqueOrThrow({
                  where: { producerReleaseId: authorization.producerReleaseId },
                });
              await prisma.producerRelease.update({
                where: { producerReleaseId: authorization.producerReleaseId },
                data: { state: "revoked", revokedAt: new Date() },
              });
              try {
                expect(await productionGate.authorize(productionEffect)).toBe(
                  "unavailable",
                );
              } finally {
                await prisma.producerRelease.update({
                  where: { producerReleaseId: authorization.producerReleaseId },
                  data: { state: "registered", revokedAt: null },
                });
              }
              if (isMixed) {
                const tampered = structuredClone(
                  storedRelease.relatedTargetProfile,
                ) as { agents: Array<{ capabilityDigest: string }> };
                tampered.agents[0]!.capabilityDigest = "f".repeat(64);
                await prisma.producerRelease.update({
                  where: { producerReleaseId: authorization.producerReleaseId },
                  data: { relatedTargetProfile: tampered },
                });
                try {
                  expect(await productionGate.authorize(productionEffect)).toBe(
                    "unavailable",
                  );
                } finally {
                  await prisma.producerRelease.update({
                    where: {
                      producerReleaseId: authorization.producerReleaseId,
                    },
                    data: {
                      relatedTargetProfile: storedRelease.relatedTargetProfile!,
                    },
                  });
                }
              }
              if (isMixed) {
                const unqualified = createRelatedTargetPublicationVerifier({
                  ...workerDependencies,
                  readVotePolicy: createRelatedTargetVotePolicyReader({
                    authorizations: repos.authorizations,
                    releases: repos.producerReleases,
                  }),
                });
                expect(
                  await unqualified({ provider: "gitlab", permit, snapshot }),
                ).toBe(false);
                const wrong = createRelatedTargetPublicationVerifier({
                  ...workerDependencies,
                  readVotePolicy: createRelatedTargetVotePolicyReader({
                    authorizations: repos.authorizations,
                    releases: repos.producerReleases,
                    qualifiedCapabilityDigests: {
                      ocr: qualifiedV2.ocrCapabilityDigest,
                      codex: "f".repeat(64),
                    },
                  }),
                });
                expect(
                  await wrong({ provider: "gitlab", permit, snapshot }),
                ).toBe(false);
              }
              expect(
                await worker({ provider: "gitlab", permit, snapshot }),
              ).toBe(true);
              humanEdit = true;
              expect(await productionGate.authorize(productionEffect)).toBe(
                "unavailable",
              );
              expect(
                await worker({ provider: "gitlab", permit, snapshot }),
              ).toBe(false);
              humanEdit = false;
              // Dedicated disposable DB: remove temporary records before fixture cleanup.
              await prisma.reviewExecutionObservationRefV2.deleteMany({
                where: { observationId: { in: refs } },
              });
              await prisma.reviewEvidenceObservation.deleteMany({
                where: { observationId: { in: refs } },
              });
              return;
            }
            const initialCalls = sourceCalls;
            await expect(
              createGitLabRelatedTargetContextIssuer({
                ...opts,
                enabled: false,
              })(args),
            ).rejects.toThrow("gitlab_related_context_unavailable");
            await expect(
              issuer({ ...args, bearer: `${bearer}x` }),
            ).rejects.toThrow();
            await expect(
              issuer({ ...args, workSlotId: "missing" }),
            ).rejects.toThrow("gitlab_related_context_unavailable");
            expect(sourceCalls).toBe(initialCalls);
            await prisma.producerRelease.update({
              where: { producerReleaseId: authorization.producerReleaseId },
              data: {
                relatedTargetProfile: {
                  ...relatedTargetContextExtensionV1,
                  binarySha256: "d".repeat(64),
                },
              },
            });
            try {
              await expect(issuer(args)).rejects.toThrow(
                "gitlab_related_context_unavailable",
              );
              expect(sourceCalls).toBe(initialCalls);
            } finally {
              await prisma.producerRelease.update({
                where: { producerReleaseId: authorization.producerReleaseId },
                data: {
                  relatedTargetProfile: {
                    ...relatedTargetContextExtensionV1,
                    binarySha256: agent.binarySha256,
                  },
                },
              });
            }
            const oldSchema =
              reviewActionV2LegacySlot.reviewActionV2PublishedSchemaDigest;
            await prisma.reviewRunAuthorization.update({
              where: { authorizationId: authorization.authorizationId },
              data: { schemaDigest: oldSchema },
            });
            await prisma.producerRelease.update({
              where: { producerReleaseId: authorization.producerReleaseId },
              data: { schemaDigest: oldSchema },
            });
            try {
              const oldAuth =
                await repos.authorizations.findReviewRunAuthorizationById(
                  authorization.authorizationId,
                );
              if (!oldAuth) throw new Error("missing_old_auth");
              const oldBearer = (await kit.tokens.issue(oldAuth)).token;
              await expect(
                issuer({ ...args, bearer: oldBearer }),
              ).rejects.toThrow("gitlab_related_context_unavailable");
              expect(sourceCalls).toBe(initialCalls);
            } finally {
              await prisma.reviewRunAuthorization.update({
                where: { authorizationId: authorization.authorizationId },
                data: { schemaDigest: reviewActionV2PublishedSchemaDigest },
              });
              await prisma.producerRelease.update({
                where: { producerReleaseId: authorization.producerReleaseId },
                data: { schemaDigest: reviewActionV2PublishedSchemaDigest },
              });
            }
            await prisma.producerRelease.update({
              where: { producerReleaseId: authorization.producerReleaseId },
              data: { runtimeCommitSha: "c".repeat(40) },
            });
            try {
              await expect(issuer(args)).rejects.toThrow(
                "gitlab_related_context_unavailable",
              );
              expect(sourceCalls).toBe(initialCalls);
            } finally {
              await prisma.producerRelease.update({
                where: { producerReleaseId: authorization.producerReleaseId },
                data: { runtimeCommitSha: "b".repeat(40) },
              });
            }
            humanEdit = true;
            await expect(issuer(args)).rejects.toThrow(
              "gitlab_related_context_unavailable",
            );
            humanEdit = false;
            revokeDuringScm = true;
            await expect(issuer(args)).rejects.toThrow(
              /^(gitlab_related_context_unavailable|gitlab_review_lifecycle_unavailable)$/,
            );
            await prisma.reviewRunAuthorization.update({
              where: { authorizationId: authorization.authorizationId },
              data: { state: "active", revokedAt: null },
            });
            const guardKey = {
              workspaceId_repositoryConnectionId_scmRepositoryIdentityId_pullRequestNumber_threadId:
                { ...fixture.scope, threadId: witness.threadId },
            };
            await prisma.reviewThreadResolutionGuardV1.update({
              where: guardKey,
              data: {
                pendingFactsJson: [
                  {
                    sourceKind: "canonical_operation",
                    operationId: "pending",
                    publicationAttemptId: "publication",
                    executionId: "execution",
                    generation: "1",
                    reviewedHeadSha: authorization.headSha,
                    bodyHash: hash("pending"),
                    state: "effect_unknown",
                    enteredAt: new Date().toISOString(),
                  },
                ],
              },
            });
            await expect(issuer(args)).rejects.toThrow(
              "gitlab_related_context_unavailable",
            );
            await prisma.$executeRaw`UPDATE "ReviewThreadResolutionGuardV1" SET "pendingFactsJson"=NULL WHERE "workspaceId"=${fixture.scope.workspaceId} AND "repositoryConnectionId"=${fixture.scope.repositoryConnectionId} AND "scmRepositoryIdentityId"=${fixture.scope.scmRepositoryIdentityId} AND "pullRequestNumber"=${fixture.scope.pullRequestNumber} AND "threadId"=${witness.threadId}`;
            const client = new pg.Client({ connectionString: url! });
            await client.connect();
            let locked!: () => void;
            const lockTaken = new Promise<void>((resolve) => {
              locked = resolve;
            });
            try {
              const delayedLifecycle = {
                ...lifecycle,
                issueNormalized: async (token: string, signal: AbortSignal) => {
                  const value = await lifecycle.issueNormalized(token, signal);
                  await client.query("BEGIN");
                  await client.query(
                    'SELECT "id" FROM "RepositoryConnection" WHERE "id"=$1 FOR UPDATE',
                    [repositoryConnectionId],
                  );
                  locked();
                  return value;
                },
              };
              const delayed = createGitLabRelatedTargetContextIssuer({
                ...opts,
                lifecycle: delayedLifecycle,
              });
              const waiting = delayed(args);
              const rejection = expect(waiting).rejects.toThrow(
                "gitlab_related_context_unavailable",
              );
              await lockTaken;
              const holder = (
                await client.query("SELECT pg_backend_pid() AS pid")
              ).rows[0].pid as number;
              let blocked = false;
              for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
                const check = await client.query(
                  `SELECT EXISTS (
                  SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
                  AND $1=ANY(pg_blocking_pids(pid))
                ) AS blocked`,
                  [holder],
                );
                blocked = check.rows[0].blocked === true;
                if (!blocked)
                  await new Promise((resolve) => setTimeout(resolve, 20));
              }
              expect(blocked).toBe(true);
              issuerClockOffset = 31_000;
              await client.query("ROLLBACK");
              await rejection;
            } finally {
              issuerClockOffset = 0;
              await client.end();
            }
            const [issued, concurrent] = await Promise.all([
              issuer(args),
              issuer(args),
            ]);
            expect(concurrent.canonicalContext).toBe(issued.canonicalContext);
            expect(issued).toMatchObject({
              version: 1,
              executionId: fixture.executionId,
              workSlotId: "discovery",
              reviewedHeadSha: authorization.headSha,
              reviewRevisionHash: authorization.reviewRevisionHash,
            });
            expect(issued.assignmentHash).toMatch(/^[a-f0-9]{64}$/);
            expect(Object.isFrozen(issued.targets[0])).toBe(true);
            expect(issued.targets).toHaveLength(1);
            expect(issued.targets[0]).toMatchObject({
              targetId: witness.targetId,
              path: "src/a.ts",
              line: 1,
              title: claim.title,
              message: claim.message,
            });
            expect(issued.contextHash).toBe(
              relatedTargetContextHashV1(issued.canonicalContext),
            );
            expect(JSON.parse(issued.canonicalContext).targets).toEqual([
              witness,
            ]);
            const { default: Fastify } = await import("fastify");
            const { registerReviewExecutionV2Routes } =
              await import("@reviewrouter/features-action-control-plane/v2");
            const { reviewActionV2GoldenFixtures } =
              await import("@reviewrouter/protocol-review-action-v2");
            const { createGitLabRelatedTargetContextHandler } =
              await import("./gitlab/gitlab-related-target-context-handler");
            const app = Fastify();
            await registerReviewExecutionV2Routes(app, {
              readServerTime: async () => new Date(),
              createRequestId: () => "fixture-request",
              issueRelatedTargetContext:
                createGitLabRelatedTargetContextHandler(issuer),
            });
            try {
              const request = {
                ...reviewActionV2GoldenFixtures
                  .review_related_target_context_issue_v1.request,
                authorizationToken: bearer,
                executionId: fixture.executionId,
                workSlotId: "discovery",
              };
              const response = await app.inject({
                method: "POST",
                url: "/api/action/v2/review-related-target-context/issue",
                payload: request,
              });
              expect(response.statusCode).toBe(200);
              expect(response.body).not.toContain(bearer);
              expect(response.json().result).toMatchObject({
                status: "issued",
                executionId: fixture.executionId,
                workSlotId: "discovery",
                contextCanonicalJson: issued.canonicalContext,
                contextHash: issued.contextHash,
                targetsCanonicalJson: canonicalJson(issued.targets),
              });
              const rejected = await app.inject({
                method: "POST",
                url: "/api/action/v2/review-related-target-context/issue",
                payload: { ...request, authorizationToken: `${bearer}x` },
              });
              expect(rejected.statusCode).toBeGreaterThanOrEqual(400);
              expect(rejected.body).not.toContain(bearer);
            } finally {
              await app.close();
            }
            context = issued.canonicalContext;
          }
          const scopeHash = hash(canonicalJson(fixture.scope));
          const ruleText = appendOcrRelatedTargetContext(
            JSON.stringify({ rules: [{ rule: "review this path" }] }, null, 2) +
              "\n",
            [
              {
                targetId: witness.targetId,
                path: witness.currentPath,
                line: witness.originalLine,
                title: claim.title,
                message: claim.message,
                fingerprint: witness.fingerprint,
                threadStateHash: witness.commentStateHash,
                parentUpdatedAt: witness.parentUpdatedAt,
              },
            ],
            true,
          );
          const semanticPreimage = canonicalJson({
            contract: "ocr-semantic-identity.v1",
            rules: { ruleTextHash: hash(ruleText) },
            revision: {
              headSha: authorization.headSha,
              baseSha: authorization.baseSha,
              mergeBaseSha: authorization.mergeBaseSha,
            },
            engine: {
              profileRef: agent.profileRef,
              binarySha256: agent.binarySha256,
              packageVersion: agent.packageVersion,
            },
            model: { model: provider.model },
            assignedPaths: ["src/a.ts"],
          });
          const manifest = normalizeProviderInvocationManifest({
            ...evidenceManifest({
              providerKind: EvidenceProviderKind.Ocr,
              taskKindSet: [EvidenceTaskKind.FindingDiscovery],
              scopeHash,
              producerReleaseId: authorization.producerReleaseId,
              requestedModel: provider.model,
              selectedProtocolVersion: authorization.selectedProtocolVersion,
              providerRequestEnvelopeHash: hash(semanticPreimage),
              lifecycleTargetSetHash: hash(canonicalJson([witness])),
              liveLifecycleStateHash: JSON.parse(context).lifecycleStateHash,
            }),
            manifestVersion: 2,
            relatedTargetContextCanonicalJson: context,
          });
          const digest = {
            digest: async (bytes: Uint8Array) =>
              createHash("sha256").update(bytes).digest("hex"),
            digestUtf8: async (value: string) => hash(value),
          };
          const identity = await buildProviderInvocationIdentity(digest, {
            manifest,
            providerVoteIdentityHash: reviewer.providerVoteIdentityHash,
          });
          const { lookupEvidence, readRelatedTargetEvidence } =
            await import("./review-action-v2-evidence-handlers");
          const lookupDeps = {
            authorizations: {
              resolveReviewRunAuthorizationToken: async ({
                token,
              }: {
                token: string;
              }) =>
                token === bearer
                  ? { status: "valid", authorization }
                  : { status: "revoked" },
            },
            executionQueries: fixture.executions,
            protocolLimits: repos.producerReleases,
            now: () => new Date(),
            digest,
            relatedTargetAcceptedReadback: vi.fn(),
          } as unknown as import("./review-action-v2-execution-evidence-dependencies").ReviewActionV2EvidenceHandlerDependencies;
          const lookupRequest = {
            protocolVersion: "2" as const,
            schemaDigest: reviewActionV2PublishedSchemaDigest,
            requestId: `${prefix}-r01-lookup`,
            authorizationToken: bearer,
            executionId: fixture.executionId,
            workSlotId: "discovery",
            planHash,
            manifestCanonicalJson:
              serializeProviderInvocationManifestCanonicalWireJson(manifest),
            manifestKey: identity.manifestKey,
            providerInvocationKey: identity.providerInvocationKey,
            providerVoteIdentityHash: reviewer.providerVoteIdentityHash,
          };
          await expect(
            lookupEvidence(lookupRequest, lookupDeps),
          ).resolves.toMatchObject({
            result: { status: "miss" },
          });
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
          const safetyQueries = new PrismaReviewSafetyQueryRepository(prisma);
          const safety = await new ResolveReviewSafetyPolicy({
            clock: { now: () => new Date() },
            digest: new NodeSha256Digest(),
            policyQueries: safetyQueries,
            emergencyQueries: safetyQueries,
          }).resolveReviewSafetyPolicy({
            decisionKind: ReviewSafetyDecisionKind.InvocationLeaseAdmission,
            target: {
              ...fixture.scope,
              providerTasks: [
                {
                  providerKind: SafetyProvider.Ocr,
                  taskKind: SafetyTask.CodeReview,
                },
              ],
            },
          });
          expect(safety.effectAllowed).toBe(true);
          const options = {
            enabled: true,
            prisma,
            principalReader,
            authority: v4Authority,
            executionStore: fixture.executions,
            capabilities,
            clock: { now: () => new Date() },
            digest: new NodeSha256Digest(),
            env: {},
            sourceForProvider: (kind: "github" | "gitlab") =>
              kind === source.provider ? source : null,
            history,
          };
          const productionRelatedTargets =
            source.provider === "gitlab" && productionLifecycle
              ? createRelatedTargetGitLabComposition({
                  prisma,
                  principalReader,
                  authority: v4Authority,
                  executionStore: fixture.executions,
                  capabilities,
                  clock: { now: () => new Date(Date.now() + freshClockOffset) },
                  digest,
                  env: {},
                  lifecycle: productionLifecycle,
                  gitlabLiveLifecycle: {
                    resolveForReview: source.resolveForReview,
                  },
                })
              : undefined;
          if (isGitlab && !productionRelatedTargets)
            throw new Error("missing_gitlab_production_composition");
          if (productionRelatedTargets) {
            const { reviewActionV2GoldenFixtures } =
              await import("@reviewrouter/protocol-review-action-v2");
            const issued =
              await productionRelatedTargets.issueRelatedTargetContext.execute({
                ...reviewActionV2GoldenFixtures
                  .review_related_target_context_issue_v1.request,
                authorizationToken: bearer,
                executionId: fixture.executionId,
                workSlotId: "discovery",
              });
            expect(issued.statusCode).toBe(200);
            expect(issued.result.contextCanonicalJson).toBe(context);
          }
          const admission =
            productionRelatedTargets?.relatedTargetAdmission ??
            createRelatedTargetAdmission(options);
          const admissionRequest = {
            bearer,
            executionId: fixture.executionId,
            workSlotId: "discovery",
            manifestCanonicalJson:
              serializeProviderInvocationManifestCanonicalWireJson(manifest),
            manifestKey: identity.manifestKey,
            providerInvocationKey: identity.providerInvocationKey,
            providerVoteIdentityHash: reviewer.providerVoteIdentityHash,
            requestId: "r01-acquire",
            ownerIdHash: hash("r01-owner"),
            semanticPreimage,
            ruleText,
            leaseSafetyDecisionHash: safety.safetyDecisionHash,
          };
          if (isHttp) {
            if (!productionRelatedTargets) throw new Error("missing factory");
            const { default: Fastify } = await import("fastify");
            const {
              registerReviewExecutionV2Routes,
              registerReviewEvidenceV2Routes,
            } = await import("@reviewrouter/features-action-control-plane/v2");
            const {
              reviewActionV2GoldenFixtures,
              canonicalizeReviewActionV2RequestForSlot,
              ReviewActionV2OperationId,
            } = await import("@reviewrouter/protocol-review-action-v2");
            const runtime = {
              readServerTime: async () => new Date(),
              createRequestId: () => "http-probe",
            };
            const { reviewActionV2CanonicalizerDigest } =
              await import("@reviewrouter/protocol-review-action-v2");
            const { reviewActionV2ProjectionPolicyVersion } =
              await import("./review-action-v2-projection-policy");
            function productionEnv(): Record<string, string> {
              const actionCommitSha = "a".repeat(40);
              const signingKeys = JSON.stringify([
                {
                  keyId: "active-v2",
                  secretBase64: Buffer.from("s".repeat(32)).toString("base64"),
                  verifyUntil: null,
                },
              ]);
              return {
                GITHUB_APP_ID: "123",
                GITHUB_APP_PRIVATE_KEY:
                  "-----BEGIN PRIVATE KEY-----\\ntest\\n-----END PRIVATE KEY-----",
                REVIEW_ROUTER_PUBLIC_API_URL: "https://api.reviewrouter.dev",
                REVIEW_ROUTER_ACTION_OIDC_AUDIENCE:
                  "https://api.reviewrouter.dev",
                REVIEW_ROUTER_REVIEW_RUN_AUTHORIZATION_ACTIVE_KEY_ID:
                  "active-v2",
                REVIEW_ROUTER_REVIEW_RUN_AUTHORIZATION_KEYS_JSON: signingKeys,
                REVIEW_ROUTER_REVIEW_V2_PRODUCER_RELEASE_ATTESTATIONS_JSON:
                  JSON.stringify([
                    {
                      producerReleaseId: "public-action-v2",
                      distributionKind: "public_reusable",
                      actionCommitSha,
                      runtimeCommitSha: "b".repeat(40),
                      wrapperEntrypointDigest: null,
                      runtimeEntrypointDigest: "c".repeat(64),
                      contextGatewayPolicyVersion: "review-context-gateway.v1",
                      contextGatewayEntrypointDigest: "9".repeat(64),
                      schemaDigest: reviewActionV2PublishedSchemaDigest,
                      canonicalizerDigest: reviewActionV2CanonicalizerDigest,
                      capabilityProfile: "exact_revision_v2",
                      protocolLimitsProfileId: "limits-v2",
                      operationalSloProfileId: "slo-v2",
                    },
                  ]),
                REVIEW_ROUTER_REVIEW_V2_PROVIDER_VOTE_LANES_JSON:
                  JSON.stringify([
                    {
                      providerKind: "codex",
                      providerVoteIdentityHash: "d".repeat(64),
                    },
                  ]),
                REVIEW_ROUTER_REVIEW_V2_PROJECTION_POLICY_VERSION:
                  reviewActionV2ProjectionPolicyVersion,
                REVIEW_ROUTER_REVIEW_V2_CAPABILITY_ACTIVE_KEY_ID: "active-v2",
                REVIEW_ROUTER_REVIEW_V2_CAPABILITY_KEYS_JSON: signingKeys,
                REVIEW_ROUTER_REVIEW_INVESTIGATION_LEASE_CAPABILITY_ACTIVE_KEY_ID:
                  "shadow-v1",
                REVIEW_ROUTER_REVIEW_INVESTIGATION_LEASE_CAPABILITY_KEYS_JSON:
                  JSON.stringify([
                    {
                      keyId: "shadow-v1",
                      secretBase64: Buffer.from("i".repeat(32)).toString(
                        "base64",
                      ),
                      verifyUntil: null,
                    },
                  ]),
                REVIEW_ROUTER_REVIEW_V2_CONTEXT_SESSION_SECRET_BASE64:
                  Buffer.from("h".repeat(32)).toString("base64"),
                REVIEW_ROUTER_REVIEW_V2_CONTEXT_REPLAY_ACTIVE_KEY_ID:
                  "context-v1",
                REVIEW_ROUTER_REVIEW_V2_CONTEXT_REPLAY_KEYS_JSON:
                  JSON.stringify([
                    {
                      keyId: "context-v1",
                      secretBase64: Buffer.from("r".repeat(32)).toString(
                        "base64",
                      ),
                    },
                  ]),
              };
            }

            const { GitLabReviewPublicationLifecycleAdapter } =
              await import("@reviewrouter/features-review-publishing/v2/composition");
            const { GitLabCurrentReviewRevision } =
              await import("./gitlab/gitlab-current-review-revision");
            vi.spyOn(
              GitLabReviewPublicationLifecycleAdapter.prototype,
              "resolveForReview",
            ).mockImplementation(async () => source.resolveForReview() as any);
            vi.spyOn(
              GitLabCurrentReviewRevision.prototype,
              "hasCurrentLocalScope",
            ).mockResolvedValue(true);
            vi.spyOn(
              GitLabCurrentReviewRevision.prototype,
              "resolve",
            ).mockResolvedValue({
              status: "found",
              revision: {
                headSha: authorization.headSha,
                baseSha: authorization.baseSha,
                mergeBaseSha: authorization.mergeBaseSha,
                reviewRevisionHash: authorization.reviewRevisionHash,
              },
            } as any);
            const { composeReviewActionV2ProductionRoutes } =
              await import("./review-action-v2-production-composition");
            const production = composeReviewActionV2ProductionRoutes({
              enabled: true,
              prisma,
              runtime,
              nativeGatewayCatalog: nativeCatalog,
              gitlab: {
                exchange: {} as any,
                dispatches: {} as any,
                credentials: {} as any,
              },
              env: {
                ...productionEnv(),
                ...nativeEnv,
                REVIEW_ROUTER_REVIEW_RUN_AUTHORIZATION_ACTIVE_KEY_ID:
                  "test-key-v1",
                REVIEW_ROUTER_REVIEW_RUN_AUTHORIZATION_KEYS_JSON:
                  JSON.stringify([
                    {
                      keyId: "test-key-v1",
                      secretBase64: Buffer.from(
                        "review-run-control-test-secret-v1".padEnd(32, "."),
                      ).toString("base64"),
                      verifyUntil: null,
                    },
                  ]),
                REVIEW_ROUTER_REVIEW_V2_PROVIDER_VOTE_LANES_JSON:
                  JSON.stringify([
                    {
                      providerKind: "ocr",
                      providerVoteIdentityHash:
                        reviewer.providerVoteIdentityHash,
                    },
                  ]),
                REVIEW_ROUTER_ACCOUNT_GATEWAY_POLICY: JSON.stringify({
                  profiles: [
                    { profileRef: "profile", limits: allocation.limits },
                  ],
                }),
                REVIEW_ROUTER_ACCOUNT_GATEWAY_RUN_CONTROL_BEARER: "test-only",
                REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED: "true",
                REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON:
                  JSON.stringify([
                    {
                      image:
                        "ghcr.io/777genius/review-router-gitlab-runtime@sha256:" +
                        "f".repeat(64),
                      imageSourceCommitSha: "e".repeat(40),
                      producerActionCommitSha: "a".repeat(40),
                      producerRuntimeCommitSha: "b".repeat(40),
                      producerReleaseId: "public-action-v2",
                    },
                  ]),
              },
            });
            expect(
              production.execution.issueRelatedTargetContext,
            ).toBeDefined();
            const app = Fastify();
            await registerReviewExecutionV2Routes(app, production.execution);
            await registerReviewEvidenceV2Routes(app, production.evidence);
            try {
              const issue = await app.inject({
                method: "POST",
                url: "/api/action/v2/review-related-target-context/issue",
                payload: {
                  ...reviewActionV2GoldenFixtures
                    .review_related_target_context_issue_v1.request,
                  authorizationToken: bearer,
                  executionId: fixture.executionId,
                  workSlotId: "discovery",
                },
              });
              expect(issue.statusCode, issue.body).toBe(200);
              const lookup = await app.inject({
                method: "POST",
                url: "/api/action/v2/review-evidence/lookup",
                payload: lookupRequest,
              });
              expect(lookup.statusCode, lookup.body).toBe(200);
              expect(lookup.json().result.status).toBe("miss");
              const requestWithoutHash = {
                ...reviewActionV2GoldenFixtures.review_invocation_lease_acquire
                  .request,
                authorizationToken: bearer,
                executionId: fixture.executionId,
                workSlotId: "discovery",
                purpose: "provider_execution",
                manifestCanonicalJson: admissionRequest.manifestCanonicalJson,
                manifestKey: identity.manifestKey,
                providerInvocationKey: identity.providerInvocationKey,
                providerVoteIdentityHash: reviewer.providerVoteIdentityHash,
                acquireRequestId: "r01-acquire",
                ownerIdHash: hash("r01-owner"),
                relatedTargetSemanticPreimage: semanticPreimage,
                relatedTargetRuleText: ruleText,
              };
              const request = {
                ...requestWithoutHash,
                requestBodyHash: hash(
                  canonicalizeReviewActionV2RequestForSlot(
                    ReviewActionV2OperationId.ReviewInvocationLeaseAcquire,
                    requestWithoutHash,
                  ),
                ),
              };
              await prisma.producerRelease.update({
                where: { producerReleaseId: authorization.producerReleaseId },
                data: { state: "revoked", revokedAt: new Date() },
              });
              try {
                const revoked = await app.inject({
                  method: "POST",
                  url: "/api/action/v2/review-invocation-leases/acquire",
                  payload: request,
                });
                expect(revoked.statusCode).toBeGreaterThanOrEqual(400);
                expect(
                  await prisma.reviewInvocationLeaseV2.count({
                    where: { executionId: fixture.executionId },
                  }),
                ).toBe(0);
              } finally {
                await prisma.producerRelease.update({
                  where: { producerReleaseId: authorization.producerReleaseId },
                  data: { state: "registered", revokedAt: null },
                });
              }
              humanEdit = true;
              const denied = await app.inject({
                method: "POST",
                url: "/api/action/v2/review-invocation-leases/acquire",
                payload: request,
              });
              expect(denied.statusCode).toBe(403);
              expect(denied.json().error.errorCode).toBe("forbidden");
              expect(
                await prisma.reviewInvocationLeaseV2.count({
                  where: { executionId: fixture.executionId },
                }),
              ).toBe(0);
              humanEdit = false;
              const granted = await app.inject({
                method: "POST",
                url: "/api/action/v2/review-invocation-leases/acquire",
                payload: request,
              });
              expect(granted.statusCode).toBe(201);
              expect(granted.json().result.status).toBe("acquired");
              expect(
                await prisma.reviewInvocationLeaseV2.count({
                  where: { executionId: fixture.executionId },
                }),
              ).toBe(1);
            } finally {
              await app.close();
              vi.restoreAllMocks();
            }
            return;
          }
          await expect(
            createRelatedTargetAdmission({ ...options, enabled: false })(
              admissionRequest,
            ),
          ).rejects.toMatchObject({
            statusCode: 403,
            issues: ["related_target_lease_denied"],
          });
          await expect(
            admission({ ...admissionRequest, ruleText: ruleText + "tampered" }),
          ).rejects.toMatchObject({
            statusCode: 403,
            issues: ["related_target_lease_denied"],
          });
          humanEdit = true;
          await expect(admission(admissionRequest)).rejects.toMatchObject({
            statusCode: 403,
            issues: ["related_target_lease_denied"],
          });
          humanEdit = false;
          expect(
            await prisma.reviewInvocationLeaseV2.count({
              where: { executionId: fixture.executionId },
            }),
          ).toBe(0);
          const internal = await admission(admissionRequest);
          const flights = new AcquireOrJoinInvocationFlight(
            fixture.executions,
            fixture.executions,
            fixture.executions,
          );
          const leaseCommand = {
            scope: fixture.scope,
            executionId: fixture.executionId,
            workSlotId: "discovery",
            purpose: ReviewInvocationLeasePurpose.ProviderExecution,
            providerInvocationKey: identity.providerInvocationKey,
            preparedManifestKey: identity.manifestKey,
            preparedManifestCanonicalJson:
              serializeProviderInvocationManifestCanonicalWireJson(manifest),
            providerVoteIdentityHash: reviewer.providerVoteIdentityHash,
            leaseId: `${prefix}-r01-lease`,
            attemptId: `${prefix}-r01-attempt`,
            sourceObservationId: null,
            acquireRequestIdHash: hash("r01-acquire"),
            acquireRequestHash: hash("r01-body"),
            ownerIdHash: hash("r01-owner"),
            leaseCapabilityId: `${prefix}-r01-cap`,
            capabilitySigningKeyId: "test-key",
            leaseSafetyDecisionHash: safety.safetyDecisionHash,
            now: new Date(),
            expiresAt: new Date(Date.now() + 60_000),
            resultReportUntil: new Date(Date.now() + 120_000),
            retainUntil: deadline,
            notAfter: deadline,
            limits: {
              profileId: `${prefix}-limits`,
              maxWorkSlots: 200,
              maxAttemptBudget: 4,
              maxProjectionBytes: 2_000_000,
              maxFindingCount: 2000,
              maxLeaseDurationMs: 600_000,
              maxResultReportDurationMs: 1_200_000,
            },
          };
          const staleAdmission = await createRelatedTargetAdmission({
            ...options,
            clock: { now: () => new Date(Date.now() + freshClockOffset) },
          })(admissionRequest);
          freshClockOffset = 31_000;
          await expect(
            flights.execute(leaseCommand, staleAdmission),
          ).rejects.toMatchObject({
            statusCode: 403,
            issues: ["related_target_lease_denied"],
          });
          freshClockOffset = 0;
          const leaseResult = await flights.execute(leaseCommand, internal);
          expect(leaseResult.status).toBe("owner_acquired");
          await expect(
            lookupEvidence(lookupRequest, lookupDeps),
          ).rejects.toMatchObject({
            statusCode: 412,
            issues: ["related_target_lookup_not_fresh"],
          });
          // Until a durable forward receipt exists, even the exact owner replay
          // is deliberately unavailable; it must not produce another lease.
          await expect(
            flights.execute(leaseCommand, internal),
          ).rejects.toMatchObject({
            statusCode: 409,
            errorCode: "ambiguous_outcome",
            issues: ["related_target_effect_unknown"],
          });
          expect(
            await prisma.reviewInvocationLeaseV2.count({
              where: { executionId: fixture.executionId },
            }),
          ).toBe(1);
          const lease = await fixture.executions.findLease(
            leaseResult.flight!.ownerLeaseId,
          );
          if (!lease) throw new Error("missing_acquired_lease");
          const signedLease = await capabilities.issueLease(
            lease,
            scopeHash,
            new Date(),
          );
          const verify =
            productionRelatedTargets?.relatedTargetEvidenceGuard ??
            createRelatedTargetEvidenceGuard({
              enabled: true,
              prisma,
              principalReader,
              authority: v4Authority,
              capabilities,
              clock: { now: () => new Date() },
              digest,
              executionStore: fixture.executions,
              env: {},
            });
          const facts = {
            sourceAuthorizationId: authorization.authorizationId,
            sourceExecutionId: fixture.executionId,
            sourceWorkSlotId: "discovery",
            sourceLeaseId: lease.leaseId,
            sourceFencingToken: lease.fencingToken.toString(),
            attemptId: lease.attemptId!,
            leaseCapabilityId: lease.leaseCapabilityId,
            ownerIdHash: lease.ownerIdHash,
            manifestKey: identity.manifestKey,
            providerInvocationKey: identity.providerInvocationKey,
            providerVoteIdentityHash: reviewer.providerVoteIdentityHash,
            producerReleaseId: authorization.producerReleaseId,
            manifest,
          };
          const request = {
            bearer,
            leaseCapability: signedLease,
            contextHash: relatedTargetContextHashV1(context),
            facts,
          };
          expect(await verify(request)).toBe(true);
          await prisma.producerRelease.update({
            where: { producerReleaseId: authorization.producerReleaseId },
            data: {
              relatedTargetProfile: {
                ...relatedTargetContextExtensionV1,
                binarySha256: "d".repeat(64),
              },
            },
          });
          try {
            expect(await verify(request)).toBe(false);
          } finally {
            await prisma.producerRelease.update({
              where: { producerReleaseId: authorization.producerReleaseId },
              data: {
                relatedTargetProfile: {
                  ...relatedTargetContextExtensionV1,
                  binarySha256: agent.binarySha256,
                },
              },
            });
          }
          expect(await verify({ ...request, contextHash: hash("wrong") })).toBe(
            false,
          );
          expect(
            await verify({
              ...request,
              facts: { ...facts, sourceFencingToken: "999999" },
            }),
          ).toBe(false);
          expect(
            await verify({
              ...request,
              facts: { ...facts, producerReleaseId: `${prefix}-other` },
            }),
          ).toBe(false);
          expect(
            await verify({ ...request, leaseCapability: `${signedLease}x` }),
          ).toBe(false);

          // Production attempt facts and acceptance use the persisted lease.
          // The write safety decision is an explicit test double; no provider call.
          const observationBase = evidenceObservation();
          const store = new PrismaReviewObservationStore(prisma);
          const attempts = new ProductionReviewExecutionAttemptFactsAdapter({
            executions: fixture.executions,
            authorizations: repos.authorizations,
            releases: repos.producerReleases,
            digest,
            clock: new SystemClock(),
          });
          const accept = new AcceptReviewObservation({
            attempts,
            observations: store,
            identities: {
              nextObservationId: () => `${prefix}-r01-observation`,
            },
            safety: {
              resolveEvidenceWriteDecision: async () => ({
                effectAllowed: true,
                safetyDecisionHash: hash("safety"),
              }),
            },
            contextAttestations: {
              verifyAcceptedAttestation: async () => {
                throw new Error("unexpected_context_attestation");
              },
            },
            investigationCertificates: {
              verifyAcceptedCertificate: async () => {
                throw new Error("unexpected_certificate");
              },
            },
            investigationCertificateAcceptanceEnabled: false,
            digest,
            clock: { nowMs: () => Date.now() },
            reuseTtlMs: 60_000,
            retainTtlMs: 600_000,
          });
          const payload = {
            ...observationBase.payload,
            normalizedFindings: observationBase.payload.normalizedFindings.map(
              (finding) => ({
                ...finding,
                relatedTargetComparisons: [
                  { targetId: witness.targetId, verdict: "same" as const },
                ],
              }),
            ),
          };
          const acceptCommand = {
            attemptId: lease.attemptId!,
            leaseCapabilityId: lease.leaseCapabilityId,
            sourceLeaseId: lease.leaseId,
            ownerIdHash: lease.ownerIdHash,
            sourceFencingToken: lease.fencingToken.toString(),
            completionStatus: ProviderResultCompletionStatus.Success,
            schemaValidated: true,
            fullyConsumed: true,
            actualModel: provider.model,
            payload,
            qualityFlags: [],
            transportAttemptCount: 1,
            contextDependencyAttestationId: null,
            contextDependencyAttestationHash: null,
            investigationCertificateId: null,
            investigationCertificateHash: null,
          };
          await expect(accept.execute(acceptCommand)).rejects.toThrow(
            "finding_related_target_context_not_authorized",
          );
          await expect(
            accept.execute(acceptCommand, {
              verifyRelatedTargetEvidence: async (facts) =>
                verify({
                  bearer,
                  leaseCapability: signedLease,
                  contextHash: hash("wrong"),
                  facts,
                }),
            }),
          ).rejects.toThrow("finding_related_target_context_not_authorized");
          expect(
            await prisma.reviewEvidenceObservation.count({
              where: { sourceExecutionId: fixture.executionId },
            }),
          ).toBe(0);
          const result = await accept.execute(acceptCommand, {
            verifyRelatedTargetEvidence: async (facts) =>
              verify({
                bearer,
                leaseCapability: signedLease,
                contextHash: relatedTargetContextHashV1(context),
                facts,
              }),
          });
          expect(result.status).toBe("accepted");
          const observation = result.observation;
          if (!observation) throw new Error("missing_accepted_observation");
          const refId = `${prefix}-r01-ref`;
          stagedEvidence = {
            observationId: observation.observationId,
            observationRefId: refId,
          };
          const fresh =
            productionRelatedTargets?.relatedTargetFreshAttachment ??
            createRelatedTargetFreshAttachment({
              enabled: true,
              prisma,
              principalReader,
              authority: v4Authority,
              evidenceGuard: verify,
              clock: { now: () => new Date(Date.now() + freshClockOffset) },
              capabilities,
              env: {},
              sourceForProvider: (kind) =>
                kind === source.provider ? source : null,
              history,
            });
          const readback =
            productionRelatedTargets?.relatedTargetAcceptedReadback ??
            createRelatedTargetAcceptedReadback({
              enabled: true,
              prisma,
              principalReader,
              authority: v4Authority,
              evidenceGuard: verify,
              clock: { now: () => new Date(Date.now() + freshClockOffset) },
              capabilities,
              env: {},
              sourceForProvider: (kind) =>
                kind === source.provider ? source : null,
              history,
            });
          const current = await fixture.executions.findExecution(
            fixture.executionId,
          );
          if (!current) throw new Error("missing_execution");
          const attachRequest = {
            authorizationToken: bearer,
            leaseCapability: signedLease,
            executionId: fixture.executionId,
            workSlotId: "discovery",
            observationId: observation.observationId,
            providerInvocationKey: identity.providerInvocationKey,
            providerVoteIdentityHash: reviewer.providerVoteIdentityHash,
            payloadHash: observation.payloadHash,
            byteCount: observation.byteCount,
            findingCount: observation.findingCount,
          } as unknown as import("@reviewrouter/protocol-review-action-v2").ReviewExecutionObservationAttachRequest;
          const freshInput = {
            request: attachRequest,
            authorization,
            snapshot: current,
            lease,
            observationRefId: refId,
          };
          await expect(readback(freshInput)).rejects.toThrow(
            "related_target_attachment_unavailable",
          );
          humanEdit = true;
          await expect(fresh(freshInput)).rejects.toThrow(
            "related_target_attachment_unavailable",
          );
          humanEdit = false;
          const timed = await fresh(freshInput);
          const attachCommand = {
            scope: fixture.scope,
            executionId: fixture.executionId,
            workSlotId: "discovery",
            observationRefId: refId,
            observationId: observation.observationId,
            providerInvocationKey: identity.providerInvocationKey,
            providerVoteIdentityHash: reviewer.providerVoteIdentityHash,
            payloadHash: observation.payloadHash,
            byteCount: observation.byteCount,
            findingCount: observation.findingCount,
            eligibilityPolicyVersion: "fixture",
            leaseId: lease.leaseId,
            ownerIdHash: lease.ownerIdHash,
            leaseCapabilityId: lease.leaseCapabilityId,
            fencingToken: lease.fencingToken,
            now: new Date(),
          };
          freshClockOffset = 31_000;
          await expect(
            fixture.executions.attachObservation(attachCommand, timed.internal),
          ).rejects.toThrow("related_target_attachment_unavailable");
          expect(
            await prisma.reviewExecutionObservationRefV2.findUnique({
              where: { observationRefId: refId },
            }),
          ).toBeNull();
          freshClockOffset = 0;
          const prepared = await fresh(freshInput);
          expect(
            (
              await fixture.executions.attachObservation(
                attachCommand,
                prepared.internal,
              )
            ).status,
          ).toBe("attached");
          const after = await fixture.executions.findExecution(
              fixture.executionId,
            ),
            released = await fixture.executions.findLease(lease.leaseId);
          if (!after || !released) throw new Error("missing_attached_source");
          // Exercise the worker boundary against the real persisted lease,
          // manifest, accepted evidence and attachment. SCM remains synthetic.
          const { createRelatedTargetPublicationVerifier } =
            await import("../../worker/src/review-related-target-publication-verifier");
          expect(observation.payload.normalizedFindings).toHaveLength(1);
          const sourceFindingId = `rr:finding:${hash(`${observation.observationId}\0${0}`).slice(0, 40)}`;
          const workerProjection = {
            authoritativeObservationIds: [observation.observationId],
            relatedTargetSourceLedger: [
              {
                observationId: observation.observationId,
                findingIndex: 0,
                sourceFindingId,
                status: "same",
                targetId: witness.targetId,
                lineageId: witness.fingerprint,
              },
            ],
            occurrences: [
              {
                lineageId: witness.fingerprint,
                state: "reconfirmed",
                sourceFindingIds: [sourceFindingId],
                observationIds: [observation.observationId],
              },
            ],
            publishing: { inlineReviewChunks: [], lifecycle: [] },
          };
          const workerProjectionJson = canonicalJson(workerProjection);
          const projectionHash = hash(workerProjectionJson);
          const workerSnapshot = {
            ...after,
            artifact: {
              projectionHash,
              projectionEnvelopeVersion: 1,
              projectionEnvelopeJson: workerProjectionJson,
            },
          } as unknown as typeof after;
          const workerPermit = {
            ...fixture.scope,
            executionId: after.execution.executionId,
            generation: after.execution.generation,
            authorizationId: authorization.authorizationId,
            producerReleaseId: authorization.producerReleaseId,
            reviewedHeadSha: authorization.headSha,
            reviewRevisionHash: authorization.reviewRevisionHash,
            projectionHash,
          } as import("@reviewrouter/features-review-publishing/v2").ReviewPublicationPermitIdentity;
          const { createRelatedTargetVotePolicyReader } =
            await import("../../worker/src/review-related-target-vote-policy");
          const workerVerify = createRelatedTargetPublicationVerifier({
            observations: store,
            executions: fixture.executions,
            readVotePolicy: createRelatedTargetVotePolicyReader({
              authorizations: repos.authorizations,
              releases: repos.producerReleases,
            }),
            sourceForProvider: (kind) =>
              kind === source.provider ? source : null,
            history,
          });
          const workerInput = {
            provider: source.provider,
            permit: workerPermit,
            snapshot: workerSnapshot,
          } as const;
          const { createProductionReviewInvestigationPublicationEffectGate } =
            await import("../../worker/src/review-v2-production-publication-effect-gate");
          const { createRelatedTargetPublicationRequirementReader } =
            await import("../../worker/src/review-related-target-publication-requirement");
          const effectGate =
            createProductionReviewInvestigationPublicationEffectGate({
              executions: { findExecution: async () => workerSnapshot },
              observations: store,
              investigations: { findByCertificateId: async () => null },
              authorizations: repos.authorizations,
              relatedTargetRequired:
                createRelatedTargetPublicationRequirementReader({
                  authorizations: repos.authorizations,
                  releases: repos.producerReleases,
                  identities: repos.repositoryIdentities,
                }),
              rollout: {
                execute: async () => {
                  throw new Error("unexpected_rollout");
                },
              },
              relatedTargets: {
                readForVerification: (id) =>
                  store.findRelatedTargetForVerification(id),
                verify: workerVerify,
              },
            });
          const effectInput = {
            provider: source.provider,
            permit: workerPermit,
            operation: { publicationKind: "summary" },
          } as never;
          expect(await workerVerify(workerInput)).toBe(true);
          const incompleteQuorum = createRelatedTargetPublicationVerifier({
            observations: store,
            executions: fixture.executions,
            sourceForProvider: (kind) =>
              kind === source.provider ? source : null,
            history,
            readVotePolicy: async () => ({
              voteIds: [reviewer.providerVoteIdentityHash, "f".repeat(64)],
              inlineMinAgreement: 2,
            }),
          });
          expect(await incompleteQuorum(workerInput)).toBe(false);
          expect(await effectGate.authorize(effectInput)).toBe("allowed");
          const releaseBefore = await prisma.producerRelease.findUniqueOrThrow({
            where: { producerReleaseId: authorization.producerReleaseId },
            select: { relatedTargetProfile: true },
          });
          if (!releaseBefore.relatedTargetProfile)
            throw new Error("missing_test_release_profile");
          await prisma.$executeRaw`UPDATE "ProducerRelease" SET "relatedTargetProfile" = NULL WHERE "producerReleaseId" = ${authorization.producerReleaseId}`;
          try {
            expect(await effectGate.authorize(effectInput)).toBe("unavailable");
          } finally {
            const savedProfile = JSON.stringify(
              releaseBefore.relatedTargetProfile,
            );
            await prisma.$executeRaw`UPDATE "ProducerRelease" SET "relatedTargetProfile" = ${savedProfile}::jsonb WHERE "producerReleaseId" = ${authorization.producerReleaseId}`;
          }
          expect(await effectGate.authorize(effectInput)).toBe("allowed");
          humanEdit = true;
          expect(await workerVerify(workerInput)).toBe(false);
          expect(await effectGate.authorize(effectInput)).toBe("unavailable");
          humanEdit = false;
          workerProjection.publishing.inlineReviewChunks = [
            {
              comments: [
                { marker: `reviewrouter:finding:v2:${witness.fingerprint}` },
              ],
            },
          ] as never;
          const duplicateProjection = canonicalJson(workerProjection);
          (workerPermit as { projectionHash: string }).projectionHash =
            hash(duplicateProjection);
          (
            workerSnapshot.artifact as {
              projectionHash: string;
              projectionEnvelopeJson: string;
            }
          ).projectionHash = hash(duplicateProjection);
          (
            workerSnapshot.artifact as { projectionEnvelopeJson: string }
          ).projectionEnvelopeJson = duplicateProjection;
          expect(await workerVerify(workerInput)).toBe(false);
          workerProjection.publishing.inlineReviewChunks = [];
          workerProjection.relatedTargetSourceLedger[0]!.sourceFindingId =
            "tampered";
          const tamperedProjection = canonicalJson(workerProjection);
          (workerPermit as { projectionHash: string }).projectionHash =
            hash(tamperedProjection);
          (
            workerSnapshot.artifact as {
              projectionHash: string;
              projectionEnvelopeJson: string;
            }
          ).projectionHash = hash(tamperedProjection);
          (
            workerSnapshot.artifact as { projectionEnvelopeJson: string }
          ).projectionEnvelopeJson = tamperedProjection;
          expect(await workerVerify(workerInput)).toBe(false);
          expect(await effectGate.authorize(effectInput)).toBe("unavailable");
          const retry = await fresh({
            ...freshInput,
            snapshot: after,
            lease: released,
          });
          expect(
            (
              await fixture.executions.attachObservation(
                attachCommand,
                retry.internal,
              )
            ).status,
          ).toBe("restored");
          // The legacy restore reader deliberately hides V2 even after attach.
          expect(
            (
              await loadAcceptedReviewInvocationManifests(
                after,
                fixture.executions,
              )
            ).some((item) => item.workSlotId === "discovery"),
          ).toBe(false);
          // A released source ref persists past lease ownership, but this
          // fresh-attach path cannot authenticate an expired lease capability.
          freshClockOffset = 121_000;
          await expect(
            fresh({ ...freshInput, snapshot: after, lease: released }),
          ).rejects.toThrow();
          const acceptedInput = {
            ...freshInput,
            snapshot: after,
            lease: released,
          };
          const restored = await readback(acceptedInput);
          const readbackDeps = {
            ...lookupDeps,
            relatedTargetAcceptedReadback: readback,
          };
          const wireReadback = await readRelatedTargetEvidence(
            lookupRequest,
            readbackDeps,
          );
          expect(wireReadback.result).toMatchObject({
            status: "accepted",
            observationRefId: refId,
            observationId: observation.observationId,
            payloadHash: observation.payloadHash,
            contextHash: relatedTargetContextHashV1(context),
            canonicalContext: context,
          });
          expect(JSON.parse(wireReadback.result.payloadCanonicalJson)).toEqual(
            observation.payload,
          );
          const Fastify = (await import("fastify")).default;
          const { registerReviewEvidenceV2Routes } =
            await import("@reviewrouter/features-action-control-plane/v2");
          const app = Fastify();
          try {
            await registerReviewEvidenceV2Routes(app, {
              readServerTime: async () => new Date(),
              createRequestId: () => "readback-test",
              relatedTargetReadback: {
                capabilityEnabled: true,
                execute: (request) =>
                  readRelatedTargetEvidence(request, readbackDeps),
              },
            });
            const response = await app.inject({
              method: "POST",
              url: "/api/action/v2/review-related-target-evidence/readback",
              payload: lookupRequest,
            });
            expect(response.statusCode).toBe(200);
            expect(response.json().result).toMatchObject({
              status: "accepted",
              observationRefId: refId,
              contextHash: relatedTargetContextHashV1(context),
            });
            expect(response.body).not.toContain(bearer);
            const legacy = await app.inject({
              method: "POST",
              url: "/api/action/v2/review-related-target-evidence/readback",
              payload: {
                ...lookupRequest,
                schemaDigest:
                  reviewActionV2LegacySlot.reviewActionV2PublishedSchemaDigest,
              },
            });
            expect(legacy.statusCode).toBeGreaterThanOrEqual(400);
            expect(legacy.json().result).toBeUndefined();
          } finally {
            await app.close();
          }
          await expect(
            lookupEvidence(lookupRequest, readbackDeps),
          ).rejects.toMatchObject({
            statusCode: 412,
            issues: ["related_target_lookup_not_fresh"],
          });
          await expect(
            readRelatedTargetEvidence(
              { ...lookupRequest, manifestKey: hash("wrong") },
              readbackDeps,
            ),
          ).rejects.toMatchObject({ statusCode: 412 });
          await expect(
            readRelatedTargetEvidence(
              { ...lookupRequest, authorizationToken: `${bearer}x` },
              readbackDeps,
            ),
          ).rejects.toThrow();
          expect(restored.canonicalContext).toBe(context);
          expect(restored.contextHash).toBe(
            relatedTargetContextHashV1(context),
          );
          expect(restored.observation.payloadHash).toBe(
            observation.payloadHash,
          );
          expect(
            restored.observation.payload.normalizedFindings[0]?.suggestion,
          ).toBe(payload.normalizedFindings[0]?.suggestion);
          await expect(
            readback({
              ...acceptedInput,
              observationRefId: `${prefix}-wrong-ref`,
            }),
          ).rejects.toThrow("related_target_attachment_unavailable");
          humanEdit = true;
          await expect(readback(acceptedInput)).rejects.toThrow(
            "related_target_attachment_unavailable",
          );
          await expect(
            readRelatedTargetEvidence(lookupRequest, readbackDeps),
          ).rejects.toThrow();
          humanEdit = false;
          await expect(
            readback({
              ...acceptedInput,
              request: { ...attachRequest, payloadHash: hash("wrong") },
            }),
          ).rejects.toThrow("related_target_attachment_unavailable");
          revokeLeaseDuringScm = true;
          await expect(readback(acceptedInput)).rejects.toThrow(
            "related_target_attachment_unavailable",
          );
          await prisma.reviewInvocationLeaseV2.update({
            where: { leaseId: lease.leaseId },
            data: { state: "released" },
          });
          revokeDuringScm = true;
          await expect(readback(acceptedInput)).rejects.toThrow();
          await prisma.reviewRunAuthorization.update({
            where: { authorizationId: authorization.authorizationId },
            data: { state: "active", revokedAt: null },
          });
          const beforeBadBearer = sourceCalls;
          const privateReads = vi.spyOn(
            PrismaReviewObservationStore.prototype,
            "findRelatedTargetForVerification",
          );
          try {
            await expect(
              readback({
                ...acceptedInput,
                request: { ...attachRequest, authorizationToken: `${bearer}x` },
              }),
            ).rejects.toThrow();
            expect(sourceCalls).toBe(beforeBadBearer);
            expect(privateReads).not.toHaveBeenCalled();
            await prisma.reviewRunAuthorization.update({
              where: { authorizationId: authorization.authorizationId },
              data: { state: "revoked", revokedAt: new Date() },
            });
            await expect(readback(acceptedInput)).rejects.toThrow();
            expect(privateReads).not.toHaveBeenCalled();
          } finally {
            privateReads.mockRestore();
            await prisma.reviewRunAuthorization.update({
              where: { authorizationId: authorization.authorizationId },
              data: { state: "active", revokedAt: null },
            });
          }
          freshClockOffset = 0;
          const stale = await fresh({
            ...freshInput,
            snapshot: after,
            lease: released,
          });
          await prisma.reviewInvocationLeaseV2.update({
            where: { leaseId: lease.leaseId },
            data: { state: "revoked" },
          });
          await expect(
            fixture.executions.attachObservation(attachCommand, stale.internal),
          ).rejects.toThrow("related_target_attachment_unavailable");
          expect(await verify(request)).toBe(false);
          await prisma.reviewInvocationLeaseV2.update({
            where: { leaseId: lease.leaseId },
            data: { state: "released" },
          });
          await repos.producerReleases.revokeProducerRelease({
            producerReleaseId: authorization.producerReleaseId,
            revokedAt: new Date(),
          });
          expect(await verify(request)).toBe(false);
          return;
        }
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
        await prisma.reviewExecutionObservationRefV2.deleteMany({
          where: { observationId: { in: stagedMultiObservations } },
        });
        await prisma.reviewEvidenceObservation.deleteMany({
          where: { observationId: { in: stagedMultiObservations } },
        });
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
        if (isGitlab) {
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
