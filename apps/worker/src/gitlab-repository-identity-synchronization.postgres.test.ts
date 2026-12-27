import { presentGitLabReview } from "@reviewrouter/features-gitlab-integration";
import { readFile } from "node:fs/promises";
import { transferPausedGitLabRepository } from "@reviewrouter/features-review-run-control/composition";
import { createHash, randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import {
  createPrismaClient,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import {
  ManageScmRepositoryIdentities,
  ScmRepositoryIdentityBindingStatus as Binding,
} from "@reviewrouter/features-review-run-control";
import {
  PrismaScmRepositoryIdentityRepository,
  PrismaReviewMutationAuthorityRepository,
} from "@reviewrouter/features-review-run-control/composition";
import { createMigratedTestDatabase } from "../../../packages/platform/db/src/postgres-test-fixture";
import { readGitLabReviewEvidence } from "../../web/src/features/source-connections/adapters/server/gitlab-review-evidence";
import { GitLabRepositoryIdentitySynchronizer } from "./gitlab-repository-identity-synchronization";
import { GitLabReviewIngressScopes } from "./gitlab-review-ingress-scope";

const adminUrl = process.env.RELIABILITY_TEST_POSTGRES_ADMIN_URL;
describe.skipIf(!adminUrl)(
  "GitLab identity and publication evidence on PostgreSQL",
  () => {
    let database: Awaited<ReturnType<typeof createMigratedTestDatabase>>;
    beforeAll(async () => {
      database = await createMigratedTestDatabase(adminUrl!);
    }, 120_000);
    afterAll(async () => {
      await database?.cleanup();
    });
    it.each(["transfer with retained history", "transfer without prior runs"])(
      "isolates equal project IDs after rename and %s",
      async (scenario) => {
        const db = createPrismaClient({
          databaseUrl: database.databaseUrl,
          poolMax: 4,
        });
        const tag = randomUUID();
        const workspaceId = tag + "-original";
        const target = tag + "-new";
        const a = "https://a-" + tag + ".example.test";
        const b = "https://b-" + tag + ".example.test";
        const identities = new PrismaScmRepositoryIdentityRepository(db);
        const manager = new ManageScmRepositoryIdentities({
          clock: { now: () => new Date() },
          identifiers: { nextId: () => tag + "-" + randomUUID() },
          identityQueries: identities,
          identityCommands: identities,
          authorityQueries: new PrismaReviewMutationAuthorityRepository(db),
        });
        const synchronize = () =>
          new GitLabRepositoryIdentitySynchronizer(db, manager, {
            baseUrls: async () => [a, b],
          }).synchronize(10);
        const scopes = new GitLabReviewIngressScopes(db, "unused");
        const repository = (id: string) =>
          db.repositoryConnection.findUniqueOrThrow({ where: { id } });
        async function evidence(workspaceId: string) {
          return readGitLabReviewEvidence({
            prisma: db,
            workspaceId,
            repositories: await db.repositoryConnection.findMany({
              where: { workspaceId },
            }),
            configurations: new Map(),
          });
        }
        try {
          for (const id of [workspaceId, target]) {
            await db.workspace.create({ data: { id, name: id, slug: id } });
          }
          const first = tag + "-a",
            second = tag + "-b";
          for (const [id, sourceBaseUrl] of [
            [first, a],
            [second, b],
          ] as const) {
            await db.gitLabInstallation.create({
              data: {
                id,
                workspaceId,
                sourceBaseUrl,
                namespacePath: "team",
                sourceKind: "project",
              },
            });
            await db.repositoryConnection.create({
              data: {
                id,
                workspaceId,
                provider: "gitlab",
                sourceBaseUrl,
                externalRepositoryId: "42",
                gitlabInstallationId: id,
                owner: "team",
                name: "app",
                fullName: "team/app",
                defaultBranch: "main",
                visibility: "private",
              },
            });
          }
          expect(await synchronize()).toEqual({
            scanned: 2,
            bound: 2,
            failed: 0,
          });
          const idA = (await repository(first)).scmRepositoryIdentityId!;
          const idB = (await repository(second)).scmRepositoryIdentityId!;
          expect(idA).not.toEqual(idB);
          expect(await scopes.sourceBaseUrl(idA)).toBe(a);
          expect(await scopes.sourceBaseUrl(idB)).toBe(b);
          const original = await db.scmRepositoryIdentity.findUniqueOrThrow({
            where: { scmRepositoryIdentityId: idA },
          });
          if (scenario === "transfer with retained history") {
            await seedRelease(db, tag);
            await seedSuccess(db, workspaceId, first, idA, 7);
            const publication = {
              publicationAttemptId: first + "-publication",
            };
            const completion = { executionId: first };
            for (const state of [
              "awaiting_publication",
              "blocked_partial",
              "blocked_publication_unknown",
            ] as const) {
              await db.reviewPublicationAttemptV2.update({
                where: publication,
                data:
                  state === "blocked_publication_unknown"
                    ? { state: "terminal", terminalOutcome: "terminal_unknown" }
                    : { state: "publishing", terminalOutcome: null },
              });
              await db.reviewCompletionProcess.update({
                where: completion,
                data: { state },
              });
              expect((await evidence(workspaceId)).get(first)).toMatchObject({
                latestSuccess: null,
                latestRun: { execution: "completed", completion: state },
              });
            }
            await db.reviewPublicationAttemptV2.update({
              where: publication,
              data: { state: "terminal", terminalOutcome: "succeeded" },
            });
            await db.reviewCompletionProcess.update({
              where: completion,
              data: { state: "completed" },
            });
            await seedSuccess(db, workspaceId, second, idB, 8);
          }
          await db.repositoryConnection.update({
            where: { id: first },
            data: { name: "renamed", fullName: "team/renamed" },
          });
          expect(await synchronize()).toEqual({
            scanned: 0,
            bound: 0,
            failed: 0,
          });
          expect((await repository(first)).scmRepositoryIdentityId).toBe(idA);
          const before = await evidence(workspaceId);
          if (scenario === "transfer with retained history") {
            expect(before.get(first)?.latestSuccess?.url).toBe(
              a + "/team/renamed/-/merge_requests/7",
            );
            expect(before.get(second)?.latestSuccess?.url).toBe(
              b + "/team/app/-/merge_requests/8",
            );
          }
          const now = new Date();
          await db.reviewMutationAuthority.create({
            data: {
              scmRepositoryIdentityId: idA,
              laneKind: "hosted_reviewrouter_app",
              mode: "v2_active",
              epoch: 1n,
              initializedAt: now,
              activatedAt: now,
            },
          });
          const initialScope = {
            sourceBaseUrl: a,
            projectId: "42",
            clientId: "client",
            workspaceId,
            repositoryConnectionId: first,
            scmRepositoryIdentityId: idA,
            fullName: "team/renamed",
            archived: false,
            userId: "user",
            authorizationId: "auth",
            authorizationRevision: 1,
            externalUserId: "1",
            bindingVersion: original.version,
          };
          expect(await scopes.canRequest(initialScope)).toBe(true);
          const old = {
            scmRepositoryIdentityId: idA,
            expectedVersion: original.version,
          };
          expect((await manager.unbindScmRepositoryIdentity(old)).status).toBe(
            Binding.AuthorityNotPaused,
          );
          await db.reviewMutationAuthority.updateMany({
            where: { scmRepositoryIdentityId: idA },
            data: {
              mode: "paused",
              pausedAt: new Date(),
              version: { increment: 1 },
            },
          });
          if (scenario === "transfer with retained history") {
            expect(
              (await manager.unbindScmRepositoryIdentity(old)).status,
            ).toBe(Binding.Conflict);
            expect(await evidence(workspaceId)).toEqual(before);
            const input = {
              scmRepositoryIdentityId: idA,
              repositoryConnectionId: first,
              workspaceId,
              targetWorkspaceId: target,
              targetInstallationId: target,
              sourceBaseUrl: a,
              projectId: "42",
              fullName: "team/renamed",
              expectedBindingVersion: original.version,
              expectedAuthorityVersion: 2,
            };
            await db.gitLabInstallation.create({
              data: {
                id: target,
                workspaceId: target,
                sourceBaseUrl: a,
                namespacePath: input.fullName,
                sourceKind: "project",
              },
            });
            await expect(
              transferPausedGitLabRepository(db, input),
            ).rejects.toThrow("gitlab_transfer_not_enabled");
            const cutover = await readFile(
              new URL(
                "../../../scripts/gitlab-repository-transfer/enable.sql",
                import.meta.url,
              ),
              "utf8",
            );
            await expect(db.$executeRawUnsafe(cutover)).rejects.toThrow(
              "repository_transfer_cutover_not_ready",
            );
            await db.$transaction(async (tx) => {
              await tx.$executeRawUnsafe(
                "SET LOCAL reviewrouter.transfer_cutover='retired-readers-drained'",
              );
              await tx.$executeRawUnsafe(cutover);
            });
            await expect(
              transferPausedGitLabRepository(db, input),
            ).rejects.toThrow("gitlab_transfer_not_drained");
            await db.reviewRunAuthorization.updateMany({
              where: { scmRepositoryIdentityId: idA },
              data: { state: "expired" },
            });
            await expect(
              transferPausedGitLabRepository(db, {
                ...input,
                expectedAuthorityVersion: 1,
              }),
            ).rejects.toThrow("gitlab_transfer_scope_conflict");
            const attempt = randomUUID();
            const username = "reviewrouter_" + attempt.replaceAll("-", "");
            await db.$executeRaw`INSERT INTO "User" (id, "updatedAt") VALUES (${tag}, now())`;
            await db.$executeRaw`
              INSERT INTO "GitLabUserAuthorization"
              (id, "userId", "sourceBaseUrl", "clientId", "externalUserId", login, scope, revision, status,
               "encryptedAccessToken", "encryptedRefreshToken", "accessTokenExpiresAt", "createdAt", "updatedAt")
              VALUES (${tag}, ${tag}, ${a}, 'client', '987654', 'user', 'api', 1, 'active',
                      'fixture', 'fixture', now()+interval '1 hour', now(), now())`;
            const claim = (tx: Pick<PrismaClient, "$executeRaw">) =>
              tx.$executeRaw`
                INSERT INTO "GitLabProjectProvisioning"
                  (id,"userId","workspaceId","authorizationId","authorizationRevision","sourceBaseUrl",
                   "projectId",username,phase,"updatedAt")
                VALUES (${attempt}::uuid,${tag},${workspaceId},${tag},1,${a},'42',${username},'claimed',now())`;
            const rollback = new Error("discard uncommitted claim");
            await expect(
              db.$transaction(async (tx) => {
                await claim(tx);
                await expect(
                  transferPausedGitLabRepository(db, input),
                ).rejects.toThrow("gitlab_transfer_not_drained");
                throw rollback;
              }),
            ).rejects.toBe(rollback);
            await db.$transaction(async (tx) => {
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('rr:gitlab:provision:' || ${a}::text || ':42', 0))`;
              await expect(claim(db)).rejects.toThrow("gitlab_transfer_busy");
            });
            const outcomes = await Promise.allSettled([
              transferPausedGitLabRepository(db, input),
              transferPausedGitLabRepository(db, input),
            ]);
            expect(
              outcomes.filter((o) => o.status === "fulfilled"),
            ).toHaveLength(1);
            const success = outcomes.find((o) => o.status === "fulfilled");
            if (!success) throw new Error(JSON.stringify(outcomes));
            const moved = success.value;
            await expect(claim(db)).rejects.toThrow(
              "gitlab_provisioning_scope_changed",
            );
            expect(moved.repositoryConnectionId).not.toBe(first);
            expect(moved.bindingVersion).toBe(original.version + 1);
            expect(
              await repository(moved.repositoryConnectionId),
            ).toMatchObject({
              scmRepositoryIdentityId: idA,
              selected: false,
              workspaceId: target,
            });
            expect(
              (await evidence(target)).get(moved.repositoryConnectionId),
            ).toEqual({ latestRun: null, latestSuccess: null });
            expect(
              await scopes.canRequest({
                ...initialScope,
                workspaceId: target,
                repositoryConnectionId: moved.repositoryConnectionId,
                bindingVersion: moved.bindingVersion,
              }),
            ).toBe(false);
            await expect(scopes.canRequest(initialScope)).rejects.toThrow(
              "review_request_authority_unavailable",
            );
            const remaining = await evidence(workspaceId);
            expect(remaining.has(first)).toBe(false);
            expect(remaining.get(second)).toEqual(before.get(second));
            expect(
              await db.reviewRunAuthorization.count({
                where: {
                  scmRepositoryIdentityId: idA,
                  workspaceId,
                  repositoryConnectionId: first,
                },
              }),
            ).toBe(1);
            expect(
              await db.reviewPublicationAttemptV2.count({
                where: {
                  scmRepositoryIdentityId: idA,
                  workspaceId,
                  repositoryConnectionId: first,
                },
              }),
            ).toBe(1);
            await expect(
              db.repositoryConnection.updateMany({
                where: { id: first },
                data: { selected: true, retiredAt: null },
              }),
            ).rejects.toThrow("repository_connection_retired");
            // A second transfer back must allocate another connection. Old
            // reviews for this workspace must still not match the new one.
            await db.gitLabInstallation.update({
              where: { id: first },
              data: { namespacePath: input.fullName },
            });
            const returned = await transferPausedGitLabRepository(db, {
              ...input,
              repositoryConnectionId: moved.repositoryConnectionId,
              workspaceId: target,
              targetWorkspaceId: workspaceId,
              targetInstallationId: first,
              expectedBindingVersion: moved.bindingVersion,
              expectedAuthorityVersion: 3,
            });
            expect(returned.repositoryConnectionId).not.toBe(first);
            const again = await evidence(workspaceId);
            expect(again.get(returned.repositoryConnectionId)).toEqual({
              latestRun: null,
              latestSuccess: null,
            });
            expect(again.get(second)).toEqual(before.get(second));
            expect(again.has(first)).toBe(false);
            const retentionCutoff = new Date();
            await db.reviewCompletionProcess.update({
              where: { executionId: second },
              data: { retainUntil: retentionCutoff },
            });
            expect(
              await db.reviewCompletionProcess.deleteMany({
                where: {
                  executionId: second,
                  retainUntil: { lte: retentionCutoff },
                },
              }),
            ).toEqual({ count: 1 });
            const pruned = (await evidence(workspaceId)).get(second);
            expect(pruned).toMatchObject({
              latestSuccess: null,
              latestRun: { execution: "completed", completion: null },
            });
            expect(
              presentGitLabReview({
                setupStatus: "active",
                configurationReady: true,
                latestSuccess: pruned?.latestSuccess,
                latestRun: pruned?.latestRun,
              }),
            ).toMatchObject({ status: "ready", action: "open_merge_request" });
            await expect(scopes.canRequest(initialScope)).rejects.toThrow(
              "review_request_authority_unavailable",
            );
            return;
          }
          expect((await manager.unbindScmRepositoryIdentity(old)).status).toBe(
            Binding.Unbound,
          );
          await db.gitLabInstallation.create({
            data: {
              id: target,
              workspaceId: target,
              sourceBaseUrl: a,
              namespacePath: "team",
              sourceKind: "project",
            },
          });
          await db.repositoryConnection.update({
            where: { id: first },
            data: { workspaceId: target, gitlabInstallationId: target },
          });
          expect(
            (
              await manager.bindScmRepositoryIdentity({
                ...old,
                workspaceId: target,
                repositoryConnectionId: first,
              })
            ).status,
          ).toBe(Binding.Conflict);
          expect(await synchronize()).toEqual({
            scanned: 1,
            bound: 1,
            failed: 0,
          });
          expect((await repository(first)).scmRepositoryIdentityId).toBe(idA);
          const rebound = await db.scmRepositoryIdentity.findUniqueOrThrow({
            where: { scmRepositoryIdentityId: idA },
          });
          expect(rebound.currentWorkspaceId).toBe(target);
          expect(rebound.version).toBeGreaterThan(original.version);
          expect((await manager.unbindScmRepositoryIdentity(old)).status).toBe(
            Binding.Conflict,
          );
          expect(
            await scopes.canRequest({
              ...initialScope,
              workspaceId: target,
              bindingVersion: rebound.version,
            }),
          ).toBe(false);
          expect((await evidence(target)).get(first)).toEqual({
            latestRun: null,
            latestSuccess: null,
          });
          const remaining = await evidence(workspaceId);
          expect(remaining.has(first)).toBe(false);
          expect(remaining.get(second)).toEqual(before.get(second));
        } finally {
          await db.$disconnect();
        }
      },
    );
  },
);

async function seedSuccess(
  db: PrismaClient,
  workspaceId: string,
  repositoryConnectionId: string,
  scmRepositoryIdentityId: string,
  pullRequestNumber: number,
) {
  const createdAt = new Date();
  const retainUntil = new Date(createdAt.getTime() + 3600000);
  const hash = createHash("sha256")
    .update(repositoryConnectionId)
    .digest("hex");
  const sha = "b".repeat(40);
  const executionId = repositoryConnectionId;
  const publicationAttemptId = executionId + "-publication";
  const finalizedArtifactId = executionId + "-artifact";
  const scope = {
    workspaceId,
    repositoryConnectionId,
    scmRepositoryIdentityId,
    pullRequestNumber,
    reviewRevisionHash: hash,
    authorizationId: executionId + "-auth",
    producerReleaseId: "release",
    createdAt,
  };
  const revision = {
    ...scope,
    sourceRunId: executionId,
    sourceRunAttempt: "1",
    baseSha: sha,
    mergeBaseSha: sha,
    headSha: sha,
    protocolLimitsProfileId: "limits",
    mutationEpoch: 1n,
  };
  await db.reviewRunAuthorization.create({
    data: {
      ...revision,
      workflowIdentityHash: hash,
      trustDomain: "trusted_managed",
      selectedProtocolVersion: "v2",
      schemaDigest: hash,
      operationalSloProfileId: "slo",
      providerVoteLanes: [],
      authorizationSafetyDecisionHash: hash,
      protocolOfferHash: hash,
      oidcReplayKeyHash: hash,
      tokenSigningKeyId: "key",
      tokenIssuer: "issuer",
      tokenAudience: "audience",
      expiresAt: retainUntil,
      maxExpiresAt: retainUntil,
    },
  });
  await db.reviewExecutionV2.create({
    data: {
      ...revision,
      executionId,
      generation: 1n,
      state: "completed",
      compatibilityKey: hash,
      planHash: hash,
      startIdentityHash: hash,
      canonicalStartHash: hash,
      admissionSafetyDecisionHash: hash,
      updatedAt: createdAt,
      admissionDeadlineAt: retainUntil,
      executionDeadlineAt: retainUntil,
      retainUntil,
      finalizedArtifactId,
    },
  });
  await db.finalizedReviewProjectionArtifactV2.create({
    data: {
      artifactId: finalizedArtifactId,
      artifactHash: hash,
      executionId,
      generation: 1n,
      reviewedHeadSha: sha,
      reviewRevisionHash: hash,
      coverageState: "completed",
      projectionEnvelopeVersion: 1,
      projectionEnvelope: {},
      projectionEnvelopeCanonicalJson: "{}",
      projectionHash: hash,
      byteCount: 2,
      findingCount: 0,
      lifecycleStateHash: hash,
      commandLedgerWatermark: 1n,
      projectionPolicyVersion: "test-v1",
      authorizationId: scope.authorizationId,
      producerReleaseId: scope.producerReleaseId,
      permitEpoch: 1n,
      publicationSafetyDecisionHash: hash,
      publicationNotAfter: retainUntil,
      createdAt,
      retainUntil,
    },
  });
  await db.reviewPublicationAttemptV2.create({
    data: {
      ...scope,
      publicationAttemptId,
      executionId,
      generation: 1n,
      state: "terminal",
      terminalOutcome: "succeeded",
      requestHash: hash,
      requestFingerprint: hash,
      reviewedHeadSha: sha,
      projectionHash: hash,
      permitEpoch: 1n,
      publicationSafetyDecisionHash: hash,
      publicationNotAfter: retainUntil,
      lifecycleStateHash: hash,
      commandLedgerWatermark: 1n,
      retainUntil,
    },
  });
  await db.reviewCompletionProcess.create({
    data: {
      executionId,
      finalizedArtifactId,
      state: "completed",
      publicationAttemptId,
      lastWakeupKind: "publication_event",
      lastWakeupAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      retainUntil,
    },
  });
}

async function seedRelease(db: PrismaClient, prefix: string) {
  const now = new Date(),
    protocolLimitsProfileId = "limits",
    operationalSloProfileId = "slo",
    producerReleaseId = "release";
  await db.reviewProtocolLimitsV2.create({
    data: {
      protocolLimitsProfileId,
      limitsDigest: `${prefix}-limits-digest`,
      maxWorkSlots: 10,
      maxAttemptsPerSlot: 10,
      maxObservationBytes: 1_000_000,
      maxObservationFindings: 1_000,
      maxProjectionBytes: 1_000_000,
      maxProjectionFindings: 1_000,
      maxPublicationOperations: 100,
      maxPublicationChunks: 100,
      maxPublicationBodyBytes: 1_000_000,
      maxRequestBatchSize: 100,
      maxLeaseDurationMs: 60_000,
      maxResultReportDurationMs: 60_000,
      maxReconciliationDurationMs: 3_600_000,
      registeredAt: now,
    },
  });
  await db.reviewOperationalSloProfileV2.create({
    data: {
      operationalSloProfileId,
      sloDigest: `${prefix}-slo-digest`,
      integrationEventDeliveryMs: 1_000,
      outboxClaimAgeMs: 1_000,
      missingCompletionProcessMs: 1_000,
      dueCompletionProcessMs: 1_000,
      publicationReconciliationMs: 1_000,
      v1DrainMs: 1_000,
      admissionMs: 1_000,
      pruningBacklogAgeMs: 1_000,
      ownerRefs: ["test-owner"],
      runbookRefs: ["test-runbook"],
      registeredAt: now,
    },
  });
  await db.producerRelease.create({
    data: {
      producerReleaseId,
      distributionKind: "hosted_composite",
      actionCommitSha: "a".repeat(40),
      runtimeCommitSha: "b".repeat(40),
      wrapperEntrypointDigest: `${prefix}-wrapper`,
      runtimeEntrypointDigest: `${prefix}-runtime`,
      schemaDigest: `${prefix}-schema`,
      capabilityProfile: "test-capability-profile",
      protocolLimitsProfileId,
      operationalSloProfileId,
      registeredAt: now,
    },
  });
}
