import { scmProviderCapability } from "@reviewrouter/shared/scm";
import type { Prisma, PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";
import { lockReviewExecutionScopeForStaged } from "@reviewrouter/features-review-executions/composition";
import {
  PrismaReviewSafetyQueryRepository,
  PrismaReviewRunAuthorizationRepository,
  type PrismaLockedReviewRunPrincipalReader,
  type VerifiedCurrentReviewRunPrincipal,
} from "@reviewrouter/features-review-run-control/composition";
import {
  canonicalJson,
  parseReviewRunRuntimeSnapshot,
  parseReviewRunAdmissionSnapshot,
  parseReviewRunRuntimeSnapshotV6,
  parseReviewRunRuntimeSnapshotV7,
  type ReviewRunRuntimeSnapshot,
  parseReviewRunGatewayExecutionBinding,
  getPrimaryReviewRunReviewer,
  getReviewRunGatewayAllocation,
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
import { buildStagedGatewayV6RuntimeConfig } from "./review-gateway-v6-staged-projection";
import type { createQualifiedGatewayCatalogReader } from "./review-run-gateway-model-settings";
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
      | "lockGatewaySelection"
      | "isLive"
      | "isAllocationLive"
      | "matchesStagedCheckout"
    >;
    env: Readonly<Record<string, string | undefined>>;
    /** V4 command principal only; does not enable the staged V6/V7 path. */
    v4CommandPrincipalReader?: PrismaLockedReviewRunPrincipalReader;
    /** Internal test/staging only. Never compose into a public route. */
    staged?: Readonly<{
      principalReader: PrismaLockedReviewRunPrincipalReader;
      catalog: ReturnType<typeof createQualifiedGatewayCatalogReader>;
    }>;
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
      !scmProviderCapability(identity.provider, "authoritySourceAccess") ||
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
    verified: Pick<
      VerifiedReviewRunAuthorizationToken,
      "authorizationId" | "expiresAt"
    >,
    authorization: ReviewRunAuthorization,
    checkoutTarget?: ReviewRunGatewayCheckoutTarget,
    gitlabTarget?: GitLabRuntimeConfigTarget,
    staged = false,
    stagedSnapshot?: ReviewRunRuntimeSnapshot,
    commandLock = false,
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
        ? (stagedSnapshot ??
          (staged
            ? parseReviewRunAdmissionSnapshot
            : parseReviewRunRuntimeSnapshot)(
            authorization.runtimeSnapshotCanonicalJson,
          ))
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
      if (staged && checkoutSnapshot.snapshotVersion === 4) {
        await runtimeSnapshots.lockGatewaySelection(
          tx,
          authorization.workspaceId,
          checkoutSnapshot,
        );
      }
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
    // Command acquisition takes execution scope before the auth row, matching
    // terminal execution writers which may inspect authorization under scope.
    if (commandLock) {
      await lockReviewExecutionScopeForStaged(tx, {
        workspaceId: authorization.workspaceId,
        repositoryConnectionId: authorization.repositoryConnectionId,
        scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
        pullRequestNumber: authorization.pullRequestNumber,
      });
    }
    // Checkout retains its existing SHARE lock; commands hold UPDATE.
    if (commandLock) {
      await tx.$queryRaw`SELECT "authorizationId" FROM "ReviewRunAuthorization"
          WHERE "authorizationId" = ${authorization.authorizationId} FOR UPDATE`;
    } else {
      await tx.$queryRaw`SELECT "authorizationId" FROM "ReviewRunAuthorization"
          WHERE "authorizationId" = ${authorization.authorizationId} FOR SHARE`;
    }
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
  /** Internal command gate only; caller must keep the returned principal open
   * through transaction commit and recheck DB/app time after all waits. */
  async function lockCommandAuthority(
    tx: Prisma.TransactionClient,
    principal: VerifiedCurrentReviewRunPrincipal,
    rawAuthorization: ReviewRunAuthorization,
    targets: Readonly<{
      github?: ReviewRunGatewayCheckoutTarget;
      gitlab?: GitLabRuntimeConfigTarget;
    }>,
    snapshotKind: "v4" | "v7",
    principalReader: PrismaLockedReviewRunPrincipalReader | undefined,
    requireCurrentConfiguration: boolean,
  ) {
    if (!principalReader) return null;
    const authorization = structuredClone(rawAuthorization);
    const canonical = authorization.runtimeSnapshotCanonicalJson;
    if (
      !canonical ||
      principal.token.authorizationId !== authorization.authorizationId ||
      Boolean(targets.github) === Boolean(targets.gitlab)
    )
      return null;
    const base =
      snapshotKind === "v7"
        ? parseReviewRunAdmissionSnapshot(
            parseReviewRunRuntimeSnapshotV7(canonical)
              .baseSnapshotCanonicalJson,
          )
        : parseReviewRunRuntimeSnapshot(canonical);
    if (
      !base ||
      base.snapshotVersion !== 4 ||
      base.producer.producerReleaseId !== authorization.producerReleaseId
    )
      return null;
    await acquireCurrentScopeGuards(tx, [
      {
        scope: "repository",
        mode: "shared",
        workspaceId: authorization.workspaceId,
        repositoryId: authorization.repositoryConnectionId,
      },
    ]);
    await principalReader.lockCommandAdvisory(tx, principal);
    if (
      !(await confirmWithinTransaction(
        tx,
        {
          authorizationId: principal.token.authorizationId,
          expiresAt: new Date(principal.token.expiresAtMs),
        },
        authorization,
        targets.github,
        targets.gitlab,
        true,
        base,
        true,
      ))
    )
      return null;
    const locked = await principalReader.lock(tx, principal);
    try {
      const frozenAllocationsAreLive = async () => {
        for (const allocation of base.allocations) {
          if (
            !(await runtimeSnapshots.isAllocationLive(
              {
                snapshot: base,
                identity: authorization,
                allocationId: allocation.allocationId,
                now: clock.now(),
              },
              tx,
            ))
          )
            return false;
        }
        return true;
      };
      if (
        locked.authorization.version !== authorization.version ||
        locked.authorization.runtimeSnapshotCanonicalJson !== canonical ||
        locked.authorization.schemaDigest !== authorization.schemaDigest ||
        locked.authorization.producerReleaseId !==
          authorization.producerReleaseId ||
        locked.authorization.mutationEpoch !== authorization.mutationEpoch ||
        canonicalJson(locked.authorization.providerVoteLanes) !==
          canonicalJson(authorization.providerVoteLanes) ||
        !Object.entries(reviewRunGatewayOwnedIdentity(authorization)).every(
          ([key, value]) => Reflect.get(locked.authorization, key) === value,
        ) ||
        !(requireCurrentConfiguration
          ? await runtimeSnapshots.matchesStagedCheckout(tx, {
              snapshot: base,
              identity: authorization,
              now: clock.now(),
            })
          : await frozenAllocationsAreLive())
      ) {
        locked.close();
        return null;
      }
      if (requireCurrentConfiguration) return locked;
      // A caller samples DB time after its final lock wait. Keep the frozen
      // run deadline and maximum authorization lifetime fenced at that point.
      const snapshotDeadline = Date.parse(base.deadline);
      return Object.freeze({
        ...locked,
        assert(at: number) {
          locked.assert(at);
          if (
            !Number.isFinite(snapshotDeadline) ||
            at >= snapshotDeadline ||
            at >= locked.authorization.maxExpiresAtMs
          )
            throw new Error("review_run_command_authority_expired");
        },
      });
    } catch (error) {
      locked.close();
      throw error;
    }
  }
  async function lockStagedV7CommandAuthority(
    tx: Prisma.TransactionClient,
    principal: VerifiedCurrentReviewRunPrincipal,
    authorization: ReviewRunAuthorization,
    targets: Readonly<{
      github?: ReviewRunGatewayCheckoutTarget;
      gitlab?: GitLabRuntimeConfigTarget;
    }>,
  ) {
    return lockCommandAuthority(
      tx,
      principal,
      authorization,
      targets,
      "v7",
      input.staged?.principalReader,
      true,
    );
  }
  async function lockStagedV4CommandAuthority(
    tx: Prisma.TransactionClient,
    principal: VerifiedCurrentReviewRunPrincipal,
    authorization: ReviewRunAuthorization,
    targets: Readonly<{
      github?: ReviewRunGatewayCheckoutTarget;
      gitlab?: GitLabRuntimeConfigTarget;
    }>,
  ) {
    return lockCommandAuthority(
      tx,
      principal,
      authorization,
      targets,
      "v4",
      input.staged?.principalReader,
      true,
    );
  }
  /** V4 command gate for an admitted frozen run. The caller still performs
   * transient SCM verification and keeps the returned lock through commit. */
  async function lockV4CommandAuthority(
    tx: Prisma.TransactionClient,
    principal: VerifiedCurrentReviewRunPrincipal,
    authorization: ReviewRunAuthorization,
    targets: Readonly<{
      github?: ReviewRunGatewayCheckoutTarget;
      gitlab?: GitLabRuntimeConfigTarget;
    }>,
  ) {
    return lockCommandAuthority(
      tx,
      principal,
      authorization,
      targets,
      "v4",
      input.v4CommandPrincipalReader,
      false,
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
  /** Internal staged read: no issuance, token creation, relay, or model call. */
  async function readStagedGatewayV6(bearer: string, signal: AbortSignal) {
    if (!input.staged) return null;
    try {
      const { principalReader, catalog } = input.staged;
      const principal = await principalReader.preflight(bearer);
      const authorization = await new PrismaReviewRunAuthorizationRepository(
        prisma,
      ).findReviewRunAuthorizationById(principal.token.authorizationId);
      if (!authorization?.runtimeSnapshotCanonicalJson) return null;
      // This pre-network transaction is only an abuse guard: the authoritative
      // validation repeats after selection/SCM locks in the checkout transaction.
      const preflightCurrent = await prisma.$transaction(
        async (tx) => {
          await acquireCurrentScopeGuards(tx, [
            {
              scope: "repository",
              mode: "shared",
              workspaceId: authorization.workspaceId,
              repositoryId: authorization.repositoryConnectionId,
            },
          ]);
          const locked = await principalReader.lockForCheckoutRead(
            tx,
            principal,
          );
          try {
            const [time] = await tx.$queryRaw<
              readonly { now: Date }[]
            >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
            if (!time) return false;
            const now = Math.max(time.now.getTime(), clock.now().getTime());
            locked.assert(now);
            return (
              now < locked.authorization.maxExpiresAtMs &&
              locked.authorization.version === authorization.version &&
              locked.authorization.runtimeSnapshotCanonicalJson ===
                authorization.runtimeSnapshotCanonicalJson &&
              Object.entries(
                reviewRunGatewayOwnedIdentity(authorization),
              ).every(
                ([key, value]) =>
                  Reflect.get(locked.authorization, key) === value,
              )
            );
          } finally {
            locked.close();
          }
        },
        { isolationLevel: "ReadCommitted" },
      );
      if (!preflightCurrent || signal.aborted) return null;
      const stagedSnapshot = parseReviewRunRuntimeSnapshotV6(
        authorization.runtimeSnapshotCanonicalJson,
      );
      const base = parseReviewRunAdmissionSnapshot(
        authorization.runtimeSnapshotCanonicalJson,
      );
      if (
        !base ||
        base.snapshotVersion !== 4 ||
        !stagedSnapshot.pairCapability ||
        base.reviewers.length !== 1 ||
        base.allocations.length !== 1
      )
        return null;
      const reviewer = getPrimaryReviewRunReviewer(base);
      const allocation = getReviewRunGatewayAllocation(
        base,
        reviewer.transport.allocationId,
      );
      const evidence = await catalog.observe({
        authorization,
        reviewerId: reviewer.reviewerId,
        signal,
      });
      // Target is provisional until the same target is re-read under locks.
      const identity = await prisma.scmRepositoryIdentity.findUnique({
        where: {
          scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
        },
      });
      const github = scmProviderCapability(
        identity?.provider,
        "relatedTargetCheckoutSource",
      )
        ? await readCheckoutTarget(prisma, authorization)
        : null;
      const gitlab = scmProviderCapability(
        identity?.provider,
        "relatedTargetRuntimeSource",
      )
        ? await readGitLabRuntimeTarget(prisma, authorization, input.env)
        : null;
      if ((!github && !gitlab) || signal.aborted) return null;
      return await prisma.$transaction(
        async (tx) => {
          if (
            !(await confirmWithinTransaction(
              tx,
              {
                authorizationId: principal.token.authorizationId,
                expiresAt: new Date(principal.token.expiresAtMs),
              },
              authorization,
              github ?? undefined,
              gitlab ?? undefined,
              true,
            ))
          )
            return null;
          const locked = await principalReader.lockForCheckoutRead(
            tx,
            principal,
          );
          try {
            if (
              !(await runtimeSnapshots.matchesStagedCheckout(tx, {
                snapshot: base,
                identity: authorization,
                now: clock.now(),
              }))
            )
              return null;
            const binding =
              await tx.reviewRunGatewayAllocationExecution.findUnique({
                where: {
                  authorizationId_allocationId: {
                    authorizationId: authorization.authorizationId,
                    allocationId: allocation.allocationId,
                  },
                },
              });
            if (!binding?.gatewayExecutionCanonicalJson) return null;
            const execution = parseReviewRunGatewayExecutionBinding(
              binding.gatewayExecutionCanonicalJson,
            );
            const output = await buildStagedGatewayV6RuntimeConfig(
              tx,
              authorization.authorizationId,
            );
            if (!output || signal.aborted) return null;
            const [time] = await tx.$queryRaw<
              readonly { now: Date }[]
            >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
            if (!time) return null;
            const now = Math.max(time.now.getTime(), clock.now().getTime());
            locked.assert(now);
            if (
              now >= locked.authorization.maxExpiresAtMs ||
              now >= Date.parse(base.deadline) ||
              now >= Date.parse(execution.deadline) ||
              !catalog.matches(
                evidence,
                {
                  authorizationId: authorization.authorizationId,
                  snapshotHash: createHash("sha256")
                    .update(authorization.runtimeSnapshotCanonicalJson!)
                    .digest("hex"),
                  reviewerId: reviewer.reviewerId,
                  accountRef: allocation.permittedAccountRef,
                  profileRef: allocation.profileRef,
                  sourceId: evidence.sourceId,
                  authorizationEpoch: execution.authorizationEpoch,
                  model: reviewer.requestedModel,
                },
                now,
              )
            )
              return null;
            return output;
          } finally {
            locked.close();
          }
        },
        { isolationLevel: "ReadCommitted" },
      );
    } catch {
      return null;
    }
  }
  return Object.freeze({
    readStagedGatewayV6,
    lockStagedV7CommandAuthority,
    lockStagedV4CommandAuthority,
    lockV4CommandAuthority,
    readCheckoutTarget,
    confirmAccountGatewayAuthority,
  });
}
