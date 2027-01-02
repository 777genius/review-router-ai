import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  findingPairPlanContract,
  findingPairPlanDescriptorDigest,
  reviewerPlanDescriptorDigest,
} from "@reviewrouter/shared";
import {
  parseReviewConfigurationStrict,
  providerProfileIdentityKey,
} from "@reviewrouter/features-review-config";
import {
  canonicalJson,
  canonicalReviewRunReviewerIdentity,
  canonicalReviewRunReviewerVoteIdentity,
  parseReviewRunRuntimeSnapshot,
} from "@reviewrouter/features-review-run-control";
import { workspacePolicyFixture } from "../../../packages/features/review-config/src/tests/current-policy-fixture";
import { capabilityBearingV6 } from "./test-support/capability-bearing-v6";
import { createReviewDispatchDatabaseFixture } from "./test-support/review-dispatch-database-fixture";
import { buildStagedGatewayV6RuntimeConfig } from "./review-gateway-v6-staged-projection";

const url = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
describe.skipIf(!url)(
  "staged V6 projection from persisted PostgreSQL facts",
  () => {
    it("derives a bounded single allocation without leaking private Gateway facts and refuses missing or unsupported facts", async () => {
      async function seed(
        options: {
          count?: number;
          badDigest?: boolean;
          secretLanguage?: boolean;
          secretModel?: boolean;
          defaultDescription?: boolean;
        } = {},
      ) {
        const prefix = `v6-projection-${randomUUID()}`;
        const count = options.count ?? 1;
        const deadline = new Date(
          Math.floor((Date.now() + 600000) / 1000) * 1000,
        );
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
        const providers = Array.from({ length: count }, (_, i) => ({
          kind: "codex" as const,
          authMode: "codex_account_gateway" as const,
          model: options.secretModel
            ? "AIzasyntheticcredentialabcdefghijklmnop"
            : `model-${i}`,
          reasoningEffort: "high" as const,
          agenticContext: true,
          fastMode: false,
          gatewayBindingId: `binding-${i}`,
          gatewayProfileRef: "profile",
        }));
        const config = parseReviewConfigurationStrict({
          ...workspacePolicyFixture,
          providers,
          ...(options.defaultDescription ? {} : { updatePrDescription: false }),
          ...(options.secretLanguage
            ? { reviewLanguage: "sk-abcdefghijklmnopqrstuvwx" }
            : {}),
          execution: {
            ...workspacePolicyFixture.execution,
            providerLimit: count,
            providerMaxParallel: count,
          },
        });
        const allocations = providers.map((provider, i) => ({
          allocationId: `allocation-${i}`,
          bindingId: provider.gatewayBindingId,
          connectionId: `connection-${i}`,
          bindingRevision: 1,
          policySubject: provider.gatewayBindingId,
          policyRevision: 1,
          permittedAccountRef: `private-account-${i}`,
          profileRef: provider.gatewayProfileRef,
          invocationId: `invocation-${i}`,
          attemptId: `attempt-${i}`,
          operationId: `operation-${i}`,
          expectedAuthorizationEpoch: 1,
          limits: {
            requests: 8,
            concurrency: 1,
            requestBytes: 16384,
            outputBytes: 16384,
            tokens: 1024,
          },
        }));
        const reviewers = providers.map((provider, i) => {
          const profileKey = providerProfileIdentityKey(
            {
              kind: "gateway_binding",
              authMode: "codex_account_gateway",
              bindingId: provider.gatewayBindingId,
              gatewayProfileRef: provider.gatewayProfileRef,
            },
            provider.model,
          );
          const reviewerId = `rr-reviewer-${hash(canonicalReviewRunReviewerIdentity({ providerProfileIdentityKey: profileKey, agentProfileRef: agent.profileRef, agentProfileDigest: agentDigest }))}`;
          return {
            reviewerId,
            providerIndex: i,
            providerVoteIdentityHash: hash(
              canonicalReviewRunReviewerVoteIdentity({
                providerVoteIdentityHash: hash(`${prefix}-vote`),
                reviewerId,
              }),
            ),
            required: true,
            transport: {
              kind: "account_gateway",
              allocationId: allocations[i]!.allocationId,
            },
            requestedModel: provider.model,
            reasoningEffort: "high",
            agenticContext: true,
            fastMode: false,
            agentProfile: agent,
            agentProfileDigest: agentDigest,
            concurrencyGroupId: allocations[i]!.allocationId,
            investigationGrant: null,
          };
        });
        const configJson = canonicalJson(config);
        const raw = {
          snapshotVersion: 4,
          configurationSource: "workspace",
          configurationVersion: 1,
          workspaceConfigurationVersion: 1,
          repositoryConfigurationVersion: null,
          effectivePolicyDigest: `sha256:${options.badDigest ? "f".repeat(64) : hash(configJson)}`,
          producer: {
            producerReleaseId: `${prefix}-release`,
            actionCommitSha: "a".repeat(40),
            runtimeCommitSha: "b".repeat(40),
          },
          configurationCanonicalJson: configJson,
          deadline: deadline.toISOString(),
          primaryReviewerId: reviewers[0]!.reviewerId,
          maxParallelReviewers: count,
          inlineMinAgreement: 1,
          reviewers,
          allocations,
        };
        const base = parseReviewRunRuntimeSnapshot(canonicalJson(raw));
        if (!base || base.snapshotVersion !== 4)
          throw new Error("fixture_base_invalid");
        const snapshot = capabilityBearingV6(base);
        const fixture = await createReviewDispatchDatabaseFixture(
          url!,
          prefix,
          {
            skipInitialLease: true,
            deadlineAt: deadline,
            authorizationDeadlineAt: deadline,
            runtimeSnapshotCanonicalJson: snapshot,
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
          },
        );
        async function attach() {
          const binding = {
            bindingVersion: 1,
            operationId: allocations[0]!.operationId,
            executionRef: "private-execution-ref",
            accountRef: allocations[0]!.permittedAccountRef,
            authorizationEpoch: 1,
            deadline: deadline.toISOString(),
          };
          await fixture.prisma.reviewRunGatewayAllocationExecution.create({
            data: {
              authorizationId: `${prefix}-auth`,
              allocationId: allocations[0]!.allocationId,
              gatewayExecutionCanonicalJson: canonicalJson(binding),
            },
          });
        }
        const build = () =>
          fixture.prisma.$transaction((tx) =>
            buildStagedGatewayV6RuntimeConfig(tx, `${prefix}-auth`),
          );
        return { fixture, prefix, snapshot, base, attach, build, allocations };
      }
      const created: Awaited<ReturnType<typeof seed>>[] = [];
      const create = async (options: Parameters<typeof seed>[0] = {}) => {
        const value = await seed(options);
        created.push(value);
        return value;
      };
      try {
        const one = await create();
        const many = await create({ count: 2 });
        const bad = await create({ badDigest: true });
        const secret = await create({ secretLanguage: true });
        const secretModel = await create({ secretModel: true });
        const description = await create({ defaultDescription: true });
        expect(await one.build()).toBeNull();
        for (const f of created) await f.attach();
        const output = await one.build();
        expect(output?.protocolVersion).toBe(2);
        expect(output?.gatewayProjection).toMatchObject({
          authorizationId: expect.any(String),
          snapshotHash: hash(one.snapshot),
          primaryReviewerId: one.base.primaryReviewerId,
          pairOwnerReviewerId: one.base.primaryReviewerId,
          allocations: [
            {
              allocationId: "allocation-0",
              totalRequests: 8,
              nonPairMaxRequests: 7,
              pairMaxRequests: 1,
            },
          ],
        });
        expect(output!.gatewayProjection.pairCapabilityHash).toBe(
          hash(canonicalJson(output!.gatewayProjection.pairCapability)),
        );
        expect(output!.gatewayProjection.reviewers[0]!.routeIdentityHash).toBe(
          output!.gatewayProjection.pairCapability.routeIdentityHash,
        );
        expect(output!.runtimeEnv.UPDATE_PR_DESCRIPTION).toBe("false");
        expect(JSON.stringify(output)).not.toContain("private-account");
        expect(JSON.stringify(output)).not.toContain("private-execution-ref");
        expect(output?.runtimeEnv).not.toHaveProperty("API_KEY");
        expect(await many.build()).toBeNull();
        expect(await bad.build()).toBeNull();
        expect(await secret.build()).toBeNull();
        expect(await secretModel.build()).toBeNull();
        expect(await description.build()).toBeNull();
        await one.fixture.prisma.reviewRunGatewayAllocationExecution.update({
          where: {
            authorizationId_allocationId: {
              authorizationId: output!.gatewayProjection.authorizationId,
              allocationId: "allocation-0",
            },
          },
          data: { cleanupCompletedAt: new Date() },
        });
        expect(await one.build()).toBeNull();
      } finally {
        for (const f of created) {
          await f.fixture.prisma.reviewRunGatewayAllocationExecution.updateMany(
            {
              where: {
                authorizationId: `${f.prefix}-auth`,
                cleanupCompletedAt: null,
              },
              data: { cleanupCompletedAt: new Date() },
            },
          );
          await f.fixture.dispose();
        }
      }
    });
  },
);
