import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";
import {
  parseReviewModelDispatchProfile,
  reviewModelDispatchCapacityPolicyMatches,
} from "@reviewrouter/shared";
import type { ReviewRunAuthorization } from "../../domain/review-run-authorization";
import { parseReviewRunRuntimeSnapshot } from "../../domain/review-run-runtime-snapshot";
import { reviewRunAuthorizationToDomain } from "./prisma-review-run-control-mappers";

type Dependencies = Readonly<{
  enabled: true;
  lockSelection(
    tx: Prisma.TransactionClient,
    auth: ReviewRunAuthorization,
  ): Promise<boolean>;
}>;
type Hold = Readonly<{
  authorizationId: string;
  routeIdentityHash: string;
  snapshotHash: string;
}>;

/** Internal capacity hold only: it does not grant a lease, capability or dispatch.
 * Caller authentication and full pair-plan admission remain mandatory. */
export class PrismaReviewFindingPairHoldRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly dependencies: Dependencies,
  ) {}

  async reserve(
    authority: Readonly<{
      authorizationId: string;
      workspaceId: string;
      repositoryConnectionId: string;
    }>,
  ): Promise<Hold & { status: "created" | "restored" }> {
    if (this.dependencies.enabled !== true)
      throw new Error("finding_pair_hold_denied");
    const { authorizationId } = authority;
    return this.prisma.$transaction(async (tx) => {
      await acquireCurrentScopeGuards(tx, [
        {
          scope: "repository",
          mode: "shared",
          workspaceId: authority.workspaceId,
          repositoryId: authority.repositoryConnectionId,
        },
      ]);
      const first = await tx.reviewRunAuthorization.findUnique({
        where: { authorizationId },
      });
      if (
        !first ||
        first.workspaceId !== authority.workspaceId ||
        first.repositoryConnectionId !== authority.repositoryConnectionId ||
        !(await this.dependencies.lockSelection(
          tx,
          reviewRunAuthorizationToDomain(first),
        ))
      )
        throw new Error("finding_pair_hold_denied");
      await tx.$queryRaw`SELECT "authorizationId" FROM "ReviewRunAuthorization" WHERE "authorizationId" = ${authorizationId} FOR UPDATE`;
      const auth = await tx.reviewRunAuthorization.findUnique({
        where: { authorizationId },
      });
      const clock = await tx.$queryRaw<
        readonly { now: Date }[]
      >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
      const now = clock[0]?.now;
      if (
        !auth ||
        auth.workspaceId !== authority.workspaceId ||
        auth.repositoryConnectionId !== authority.repositoryConnectionId ||
        !now ||
        auth.state !== "active" ||
        auth.expiresAt <= now ||
        auth.maxExpiresAt <= now ||
        !auth.runtimeSnapshotCanonicalJson
      )
        throw new Error("finding_pair_hold_denied");
      const release = await tx.producerRelease.findUnique({
        where: { producerReleaseId: auth.producerReleaseId },
      });
      const mutation = await tx.reviewMutationAuthority.findUnique({
        where: {
          scmRepositoryIdentityId_laneKind: {
            scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
            laneKind: "hosted_reviewrouter_app",
          },
        },
      });
      if (
        !release ||
        release.state !== "registered" ||
        !mutation ||
        mutation.mode !== "v2_active" ||
        mutation.epoch !== auth.mutationEpoch
      )
        throw new Error("finding_pair_hold_denied");
      const snapshot = parseReviewRunRuntimeSnapshot(
        auth.runtimeSnapshotCanonicalJson,
      );
      // V4 allocations have no per-route model dispatch capability. Do not infer one.
      if (
        !snapshot ||
        snapshot.snapshotVersion !== 3 ||
        !snapshot.modelDispatchCapability ||
        snapshot.producer.producerReleaseId !== auth.producerReleaseId ||
        new Date(snapshot.modelDispatchCapability.deadline) <= now
      )
        throw new Error("finding_pair_hold_denied");
      const budget = snapshot.modelDispatchCapability;
      const profile = parseReviewModelDispatchProfile(
        release.modelDispatchProfile,
      );
      if (
        !reviewModelDispatchCapacityPolicyMatches(profile, budget) ||
        !profile.transports.includes(budget.transport) ||
        !profile.wireProtocols.includes(budget.wireProtocol) ||
        (budget.configuredModel !== undefined &&
          profile.anthropicModelAliases?.[budget.configuredModel] !==
            budget.model) ||
        (
          [
            "maxRequests",
            "maxConcurrentRequests",
            "maxRequestBytes",
            "maxResponseBytes",
            "maxOutputTokens",
          ] as const
        ).some((key) => budget[key] > profile.limits[key])
      )
        throw new Error("finding_pair_hold_denied");
      const routeIdentityHash =
        snapshot.modelDispatchCapability.routeIdentityHash;
      const snapshotHash = createHash("sha256")
        .update(auth.runtimeSnapshotCanonicalJson)
        .digest("hex");
      const existing = await tx.$queryRaw<
        readonly Hold[]
      >`SELECT "authorizationId", "routeIdentityHash", "snapshotHash" FROM "ReviewFindingPairHoldV1" WHERE "authorizationId" = ${authorizationId}`;
      if (existing[0]) {
        if (
          existing[0].routeIdentityHash !== routeIdentityHash ||
          existing[0].snapshotHash !== snapshotHash
        )
          throw new Error("finding_pair_hold_conflict");
        return { ...existing[0], status: "restored" as const };
      }
      const reserved = await tx.reviewRunCompanionDispatchV1.count({
        where: { authorizationId },
      });
      if (reserved >= snapshot.modelDispatchCapability.maxRequests)
        throw new Error("finding_pair_hold_budget_exhausted");
      await tx.$executeRaw`INSERT INTO "ReviewFindingPairHoldV1" ("authorizationId", "routeIdentityHash", "snapshotHash") VALUES (${authorizationId}, ${routeIdentityHash}, ${snapshotHash})`;
      return {
        authorizationId,
        routeIdentityHash,
        snapshotHash,
        status: "created" as const,
      };
    });
  }
}
