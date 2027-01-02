import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPrismaClient,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import { createMigratedTestDatabase } from "../../../packages/platform/db/src/postgres-test-fixture";
import { PrismaReviewRequestedIntentStore } from "@reviewrouter/features-review-executions/composition";
import {
  ReviewRequestedIntentService,
  ReviewRequestedTriggerKind,
  ReviewRequestIngressCommandKind,
  reviewRequestIngressEventType,
  reviewRequestIngressEventVersion,
} from "@reviewrouter/features-review-executions";
import {
  GitHubReviewRequestIngressCommandKind,
  GitHubReviewRequestTriggerAction,
  githubReviewRequestIngressEventType,
  githubReviewRequestIngressEventVersion,
} from "@reviewrouter/features-github-installations";
import {
  CanonicalReviewRevisionResolutionStatus,
  ReviewMutationMode,
} from "@reviewrouter/features-review-run-control";
import type { OutboxEvent } from "@reviewrouter/features-outbox";
import { createGitHubReviewRequestIngressHandler } from "./review-v2-github-request-ingress-handler";
import {
  createReviewRequestIngressHandler,
  ReviewRequestIngressApplicationService,
  ReviewRequestEligibilityStatus,
} from "./review-v2-request-ingress-handler";

const admin = process.env.RELIABILITY_TEST_POSTGRES_ADMIN_URL;
const now = new Date("2026-07-23T10:00:00.000Z");
const baseSha = "a".repeat(40);
const headSha = "b".repeat(40);
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

describe.skipIf(!admin)(
  "both GitHub ingress handlers with durable intents",
  () => {
    let database: Awaited<ReturnType<typeof createMigratedTestDatabase>>;
    let db: PrismaClient;
    beforeAll(async () => {
      database = await createMigratedTestDatabase(admin!);
      db = createPrismaClient({
        databaseUrl: database.databaseUrl,
        poolMax: 2,
      });
      await db.workspace.create({
        data: { id: "workspace-1", name: "Fixture", slug: "fixture" },
      });
      await db.repositoryConnection.create({
        data: {
          id: "connection-1",
          workspaceId: "workspace-1",
          provider: "github",
          sourceBaseUrl: "https://github.com",
          externalRepositoryId: "99",
          owner: "fixture",
          name: "repo",
          fullName: "fixture/repo",
          defaultBranch: "main",
          visibility: "private",
          selected: true,
        },
      });
      await db.$transaction(async (tx) => {
        await tx.scmRepositoryIdentity.create({
          data: {
            scmRepositoryIdentityId: "repository-1",
            provider: "github",
            normalizedSourceBaseUrl: "https://github.com",
            externalRepositoryId: "99",
            currentWorkspaceId: "workspace-1",
            currentRepositoryConnectionId: "connection-1",
            boundAt: now,
            createdAt: now,
          },
        });
        await tx.repositoryConnection.update({
          where: { id: "connection-1" },
          data: { scmRepositoryIdentityId: "repository-1" },
        });
      });
    }, 120_000);
    afterAll(async () => {
      await db?.$disconnect();
      await database?.cleanup();
    });

    it("registers and idempotently restores independent external and internal requests", async () => {
      const store = new PrismaReviewRequestedIntentStore(db);
      const dependencies = {
        intents: new ReviewRequestedIntentService(store, store),
        revisions: {
          resolve: async ({
            pullRequestNumberHint,
          }: {
            pullRequestNumberHint: number | null;
          }) => ({
            status: CanonicalReviewRevisionResolutionStatus.Resolved,
            pullRequestNumber: pullRequestNumberHint!,
            baseSha,
            headSha,
            mergeBaseSha: "c".repeat(40),
            reviewRevisionHash: "e".repeat(64),
          }),
        },
        eligibility: {
          load: async () => ({
            status: ReviewRequestEligibilityStatus.Current,
            state: "open" as const,
            draft: false,
            baseSha,
            headSha,
            headRepositoryFullName: "fixture/repo",
            authorType: "User",
          }),
        },
        digest: { digestUtf8: async (value: string) => hash(value) },
        clock: { now: () => now },
        reviewDrafts: async () => false,
      };
      const external = createGitHubReviewRequestIngressHandler({
        repositories: {
          findSelectedRepositoryByGithubId: async () => ({
            workspaceId: "workspace-1",
            repositoryId: "connection-1",
            githubRepositoryId: "99",
            githubInstallationId: "123",
            fullName: "fixture/repo",
            owner: "fixture",
            selected: true,
            reviewsPaused: false,
            installationStatus: "active",
          }),
        } as never,
        identities: {
          findScmRepositoryIdentityByExternalIdentity: async () => ({
            scmRepositoryIdentityId: "repository-1",
            currentWorkspaceId: "workspace-1",
            currentRepositoryConnectionId: "connection-1",
          }),
        } as never,
        authorities: {
          findReviewMutationAuthority: async () => ({
            mode: ReviewMutationMode.V2Active,
          }),
        } as never,
        application: new ReviewRequestIngressApplicationService(dependencies),
        readyQuietPeriodMs: 0,
        draftQuietPeriodMs: 0,
        retentionMs: 86_400_000,
      });
      const internal = createReviewRequestIngressHandler(dependencies);
      const envelope = {
        status: "processing",
        attempts: 1,
        maxAttempts: 20,
        nextAttemptAt: null,
        claimId: "claim",
        claimVersion: 1n,
        claimOwnerHash: "owner",
        claimUntil: new Date(now.getTime() + 60_000),
        occurredAt: now,
        aggregateId: "scope",
      } as const;
      const extHash = "d".repeat(64),
        intHash = "f".repeat(64);
      const extEvent: OutboxEvent = {
        ...envelope,
        id: "external",
        type: githubReviewRequestIngressEventType,
        version: githubReviewRequestIngressEventVersion,
        idempotencyKey: "external",
        workspaceId: null,
        repositoryId: null,
        payload: {
          protocolVersion: 1,
          commandKind: GitHubReviewRequestIngressCommandKind.Request,
          triggerAction: GitHubReviewRequestTriggerAction.Synchronize,
          deliveryIdentityHash: extHash,
          githubInstallationId: "123",
          githubRepositoryId: "99",
          repositoryFullName: "fixture/repo",
          pullRequestNumber: 42,
          expectedBaseSha: baseSha,
          expectedHeadSha: headSha,
          draftAtIngress: false,
        },
      };
      const intEvent: OutboxEvent = {
        ...envelope,
        id: "internal",
        type: reviewRequestIngressEventType,
        version: reviewRequestIngressEventVersion,
        idempotencyKey: "internal",
        workspaceId: "workspace-1",
        repositoryId: "connection-1",
        payload: {
          protocolVersion: 1,
          commandKind: ReviewRequestIngressCommandKind.Request,
          workspaceId: "workspace-1",
          repositoryConnectionId: "connection-1",
          scmRepositoryIdentityId: "repository-1",
          pullRequestNumber: 43,
          githubInstallationId: "123",
          repositoryFullName: "fixture/repo",
          deliveryIdentityHash: intHash,
          requestId: `review-request-${intHash}`,
          triggerKind: ReviewRequestedTriggerKind.ManualCommand,
          expectedBaseSha: baseSha,
          expectedHeadSha: headSha,
          quietPeriodMs: 0,
          retentionMs: 86_400_000,
        },
      };
      for (let i = 0; i < 2; i++) {
        await external.handle(extEvent);
        await internal.handle(intEvent);
      }
      const rows = await db.reviewRequestedIntent.findMany({
        orderBy: { pullRequestNumber: "asc" },
      });
      expect(
        rows.map(({ requestId, pullRequestNumber, state, headSha: head }) => ({
          requestId,
          pullRequestNumber,
          state,
          head,
        })),
      ).toEqual([
        {
          requestId: `review-request-${extHash}`,
          pullRequestNumber: 42,
          state: "pending_dispatch",
          head: headSha,
        },
        {
          requestId: `review-request-${intHash}`,
          pullRequestNumber: 43,
          state: "pending_dispatch",
          head: headSha,
        },
      ]);
    });
  },
);
