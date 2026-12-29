import type { Prisma, PrismaClient } from "@prisma/client";
import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";
import { PrismaReviewSafetyQueryRepository } from "@reviewrouter/features-review-run-control/composition";
import {
  canonicalJson,
  parseReviewRunRuntimeSnapshot,
  reviewRunGatewayOwnedIdentity,
  ReviewMutationLaneKind,
  ReviewMutationMode,
  ProducerReleaseState,
  ResolveReviewSafetyPolicy,
  ReviewSafetyDecisionKind,
  ReviewTaskKind,
  type ReviewRunAuthorization,
  type VerifiedReviewRunAuthorizationToken,
  type ReviewRunAuthorizationTokenPort,
  type ClockPort,
  type Sha256DigestPort,
  type ReviewSafetyResolutionTarget,
  type ReviewProviderKind,
} from "@reviewrouter/features-review-run-control";
import { readGitLabRuntimeTarget } from "./gitlab/gitlab-runtime-config-target.js";
import type {
  GitLabRuntimeConfigTarget,
  ReviewRunGatewayCheckoutTarget,
} from "./review-run-gateway-checkout.js";
import type { ProductionReviewRunRuntimeSnapshot } from "./review-run-runtime-snapshot.js";

/** Existing checkout/relay authority check. No SCM or network I/O under locks.
 * It retains the existing requirement that callers first resolve the bearer
 * against current authorization. The inner transaction is deliberately private;
 * it is not a standalone token-claims verifier or a V6 admission boundary. */
export function createReviewRunGatewayAuthority(
  input: Readonly<{
    prisma: PrismaClient;
    tokens: Pick<ReviewRunAuthorizationTokenPort, "verify">;
    clock: ClockPort;
    digest: Sha256DigestPort;
    runtimeSnapshots: Pick<
      ProductionReviewRunRuntimeSnapshot,
      "lockGatewaySelection" | "isLive"
    >;
    env: Readonly<Record<string, string | undefined>>;
    safetyTarget(
      authorization: ReviewRunAuthorization,
      providerTasks: readonly {
        providerKind: ReviewProviderKind;
        taskKind: ReviewTaskKind;
      }[],
    ): ReviewSafetyResolutionTarget;
  }>,
) {
  const { prisma, tokens, clock, digest, runtimeSnapshots, safetyTarget } =
    input;
  const readCheckoutTarget = async (
    reader: Pick<
      PrismaClient,
      "scmRepositoryIdentity" | "repositoryConnection"
    >,
    authorization: ReviewRunAuthorization,
  ): Promise<ReviewRunGatewayCheckoutTarget | null> => {
    const identity = await reader.scmRepositoryIdentity.findUnique({
      where: { scmRepositoryIdentityId: authorization.scmRepositoryIdentityId },
    });
    if (
      !identity ||
      identity.provider !== "github" ||
      identity.normalizedSourceBaseUrl !== "https://github.com" ||
      identity.currentWorkspaceId !== authorization.workspaceId ||
      identity.currentRepositoryConnectionId !==
        authorization.repositoryConnectionId ||
      !identity.boundAt ||
      identity.unboundAt
    )
      return null;
    // The older Action inventory mapper does not filter archived/selected
    // rows. Enforce the saved SCM identity and current installation here.
    const repository = await reader.repositoryConnection.findFirst({
      where: {
        id: authorization.repositoryConnectionId,
        workspaceId: authorization.workspaceId,
        scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
        provider: "github",
        sourceBaseUrl: "https://github.com",
        githubRepositoryId: BigInt(identity.externalRepositoryId),
        externalRepositoryId: identity.externalRepositoryId,
        selected: true,
        archived: false,
        installation: {
          is: { workspaceId: authorization.workspaceId, status: "active" },
        },
      },
      select: {
        fullName: true,
        githubRepositoryId: true,
        installation: { select: { githubInstallationId: true } },
      },
    });
    if (!repository?.githubRepositoryId || !repository.installation)
      return null;
    return {
      githubInstallationId:
        repository.installation.githubInstallationId.toString(),
      githubRepositoryId: repository.githubRepositoryId.toString(),
      repositoryFullName: repository.fullName,
    };
  };
  async function confirmWithinTransaction(
    tx: Prisma.TransactionClient,
    verified: VerifiedReviewRunAuthorizationToken,
    authorization: ReviewRunAuthorization,
    checkoutTarget?: ReviewRunGatewayCheckoutTarget,
    gitlabTarget?: GitLabRuntimeConfigTarget,
  ): Promise<boolean> {
    await acquireCurrentScopeGuards(tx, [
      {
        scope: "repository",
        mode: "shared",
        workspaceId: authorization.workspaceId,
        repositoryId: authorization.repositoryConnectionId,
      },
    ]);
    const checkoutSnapshot =
      checkoutTarget || gitlabTarget
        ? parseReviewRunRuntimeSnapshot(
            authorization.runtimeSnapshotCanonicalJson,
          )
        : null;
    if (checkoutTarget) {
      const original =
        checkoutSnapshot?.snapshotVersion === 3
          ? checkoutSnapshot.gateway
          : null;
      if (!checkoutSnapshot || (original && !original.limits)) return false;
      // Checkout keeps connection-before-binding-before-authorization order;
      // all following local reads use this transaction, without HTTP.
      await tx.$queryRaw`SELECT "id" FROM "GitHubInstallation"
            WHERE "githubInstallationId" = ${BigInt(checkoutTarget.githubInstallationId)} FOR SHARE`;
      const lockedRepository = await tx.$queryRaw<readonly { id: string }[]>`
            SELECT id FROM public.rr_review_run_checkout_repository_lock(
              ${authorization.workspaceId}, ${authorization.repositoryConnectionId})`;
      if (lockedRepository.length !== 1) return false;
      if (original) {
        await tx.$queryRaw`SELECT "id" FROM "ProviderAccountConnection"
              WHERE "id" = ${original.connectionId} FOR SHARE`;
        await tx.$queryRaw`SELECT "id" FROM "WorkspaceAccountBinding"
              WHERE "id" = ${original.bindingId} AND "workspaceId" = ${authorization.workspaceId} FOR SHARE`;
      }
    }
    if (gitlabTarget) {
      if (!checkoutSnapshot || checkoutTarget) return false;
      const lockedRepository = await tx.$queryRaw<readonly { id: string }[]>`
            SELECT id FROM public.rr_review_run_checkout_repository_lock(
              ${authorization.workspaceId}, ${authorization.repositoryConnectionId})`;
      if (lockedRepository.length !== 1) return false;
      await runtimeSnapshots.lockGatewaySelection(
        tx,
        authorization.workspaceId,
        checkoutSnapshot,
      );
    }
    // Row SHARE also protects against termination/sweep writers; acquire
    // it only after scope guards, then reread on this connection.
    await tx.$queryRaw`SELECT "authorizationId" FROM "ReviewRunAuthorization"
        WHERE "authorizationId" = ${authorization.authorizationId} FOR SHARE`;
    // Existing safety query adapter/resolver, with reads bound to this
    // connection. No root queries or SCM/HTTP while guards are held.
    const safetyQueries = new PrismaReviewSafetyQueryRepository({
      reviewSafetyPolicy: tx.reviewSafetyPolicy,
      reviewSafetyPolicySelector: tx.reviewSafetyPolicySelector,
      reviewSafetyEmergencyControl: tx.reviewSafetyEmergencyControl,
    });
    const safety = new ResolveReviewSafetyPolicy({
      clock,
      digest,
      policyQueries: safetyQueries,
      emergencyQueries: safetyQueries,
    });
    const current = await tx.reviewRunAuthorization.findUnique({
      where: { authorizationId: authorization.authorizationId },
    });
    const authority = await tx.reviewMutationAuthority.findUnique({
      where: {
        scmRepositoryIdentityId_laneKind: {
          scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
          laneKind: ReviewMutationLaneKind.HostedReviewRouterApp,
        },
      },
    });
    const release = await tx.producerRelease.findUnique({
      where: { producerReleaseId: authorization.producerReleaseId },
    });
    const decision = await safety.resolveReviewSafetyPolicy({
      decisionKind: ReviewSafetyDecisionKind.RunAuthorization,
      target: safetyTarget(
        authorization,
        authorization.providerVoteLanes.map((lane) => ({
          providerKind: lane.providerKind,
          taskKind: ReviewTaskKind.CodeReview,
        })),
      ),
    });
    if (
      checkoutTarget &&
      (!checkoutSnapshot ||
        canonicalJson(await readCheckoutTarget(tx, authorization)) !==
          canonicalJson(checkoutTarget) ||
        !(await runtimeSnapshots.isLive(
          {
            snapshot: checkoutSnapshot,
            identity: authorization,
            now: clock.now(),
          },
          tx,
        )))
    )
      return false;
    if (
      gitlabTarget &&
      (!checkoutSnapshot ||
        canonicalJson(
          await readGitLabRuntimeTarget(tx, authorization, input.env),
        ) !== canonicalJson(gitlabTarget) ||
        !(await runtimeSnapshots.isLive(
          {
            snapshot: checkoutSnapshot,
            identity: authorization,
            now: clock.now(),
          },
          tx,
        )))
    )
      return false;
    const times = await tx.$queryRaw<
      readonly { now: Date }[]
    >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
    const dbNow = times[0]?.now.getTime();
    if (dbNow === undefined) return false;
    const now = Math.max(dbNow, clock.now().getTime());
    return (
      current?.state === "active" &&
      verified.authorizationId === authorization.authorizationId &&
      current.version === authorization.version &&
      current.runtimeSnapshotCanonicalJson ===
        authorization.runtimeSnapshotCanonicalJson &&
      Object.entries(reviewRunGatewayOwnedIdentity(authorization)).every(
        ([key, value]) => Reflect.get(current, key) === value,
      ) &&
      now < verified.expiresAt.getTime() &&
      now < current.expiresAt.getTime() &&
      now < current.maxExpiresAt.getTime() &&
      authority?.mode === ReviewMutationMode.V2Active &&
      authority.epoch === authorization.mutationEpoch &&
      release?.state === ProducerReleaseState.Registered &&
      decision.effectAllowed
    );
  }
  async function confirmAccountGatewayAuthority(
    token: string,
    authorization: ReviewRunAuthorization,
    checkoutTarget?: ReviewRunGatewayCheckoutTarget,
    gitlabTarget?: GitLabRuntimeConfigTarget,
  ): Promise<boolean> {
    const verified = await tokens
      .verify({ token, now: clock.now() })
      .catch(() => undefined);
    if (!verified) return false;
    return prisma.$transaction(
      (tx) =>
        confirmWithinTransaction(
          tx,
          verified,
          authorization,
          checkoutTarget,
          gitlabTarget,
        ),
      { isolationLevel: "ReadCommitted" },
    );
  }
  return Object.freeze({
    readCheckoutTarget,
    confirmAccountGatewayAuthority,
  });
}
