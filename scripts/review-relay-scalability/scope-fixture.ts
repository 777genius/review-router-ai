import { PrismaProviderAccountRepository } from "../../packages/features/provider-accounts/src/index";
import { parseReviewConfigurationStrict } from "../../packages/features/review-config/src/index";
import { PrismaReviewConfigurationRepository } from "../../packages/features/review-config/src/composition/index";
import {
  systemPolicyWriteFixture,
  workspacePolicyFixture,
} from "../../packages/features/review-config/src/tests/current-policy-fixture";
import {
  seedReviewActionV2E2ERepository,
  type createReviewActionV2E2EHarness,
} from "../review-action-v2-production-e2e/support/review-action-v2-e2e-harness";
import { FakeGitHubTransport } from "../review-action-v2-production-e2e/support/fake-github";
import type { nativeGateway } from "../../apps/api/src/test-support/gateway-paired-fixture";
import { digest, type createActionFixture } from "./action-fixture";
import type { Scope } from "./github-fixture";

export const models = ["openai/gpt-5.4-mini", "openai/gpt-5.4-nano"];
export const profileId = "openrouter-openai-responses-apikey-v1";

export async function createScopes(
  shared: Awaited<ReturnType<typeof createReviewActionV2E2EHarness>>,
  action: Awaited<ReturnType<typeof createActionFixture>>,
  native: Awaited<ReturnType<typeof nativeGateway>>,
  count: number,
  parallel: boolean,
) {
  const scopes: Scope[] = [];
  for (let index = 0; index < Math.max(4, count); index++) {
    const workspace = index % 4;
    const workspaceId =
      workspace === 0
        ? shared.workspaceId
        : `${shared.prefix}-workspace-${workspace}`;
    const prefix = `${shared.prefix}-load-${index}`;
    const github =
      index === 0
        ? shared.fakeGitHub
        : new FakeGitHubTransport({
            ...shared.fakeGitHub.options,
            repo: `relay-load-${index}`,
            repositoryId: String(987654321 + index),
            installationId: String(123456 + index),
            sourceRunId: String(700001 + index),
          });
    github.revision = action.repository;
    const repositoryConnectionId =
      index === 0 ? shared.repositoryConnectionId : `${prefix}-repository`;
    if (index > 0)
      await seedReviewActionV2E2ERepository(
        shared.prisma,
        {
          prefix,
          workspaceId,
          repositoryConnectionId,
          scmRepositoryIdentityId: `${prefix}-scm`,
          borrowedWorkspace: false,
          reuseWorkspace: index >= 4,
          repositoryProviderSelection: "none",
        },
        github.options,
      );
    scopes.push({
      index,
      workspace,
      workspaceId,
      repositoryConnectionId,
      github,
      httpFailures: [],
      httpFailuresOmittedCount: 0,
    });
    if (index >= 4) continue;
    const bindings: string[] = [];
    for (let reviewer = 0; reviewer < (parallel ? 2 : 1); reviewer++) {
      const accountRef = `load-account-${workspace}-${reviewer}`;
      const connection = await shared.prisma.providerAccountConnection.create({
        data: {
          ownerWorkspaceId: workspaceId,
          gatewayAccountRef: accountRef,
          profileRef: profileId,
          displayName: "Disposable load account",
          state: "active",
        },
      });
      const binding = await new PrismaProviderAccountRepository(
        shared.prisma,
      ).compareAndSetBinding({
        workspaceId,
        connectionId: connection.id,
        expectedRevision: 0,
        state: "active",
      });
      bindings.push(binding.id);
      native.accounts.set(accountRef, {
        accountRef,
        ownerRef: `rrw_${digest(`rr-workspace-owner-v1\0${workspaceId}`)}`,
        profileId,
        displayName: "Synthetic load provider",
        metadataRevision: 1,
        authorizationEpoch: 7,
        state: "active",
      });
    }
    const config = parseReviewConfigurationStrict({
      ...workspacePolicyFixture,
      providers: models.slice(0, parallel ? 2 : 1).map((model, reviewer) => ({
        kind: "codex",
        authMode: "codex_account_gateway",
        model,
        reasoningEffort: "high",
        agenticContext: false,
        fastMode: false,
        requiredHealthy: true,
        gatewayBindingId: bindings[reviewer]!,
        gatewayProfileRef: profileId,
      })),
      execution: {
        providerLimit: parallel ? 2 : 1,
        providerMaxParallel: parallel ? 2 : 1,
        inlineMinAgreement: 1,
      },
    });
    const target = { scope: "workspace" as const, workspaceId };
    await new PrismaReviewConfigurationRepository(
      shared.prisma,
      undefined,
      false,
      undefined,
    ).saveNextVersion({
      target,
      expectedVersion: 1,
      ...systemPolicyWriteFixture(config, target),
    });
  }
  return scopes;
}
