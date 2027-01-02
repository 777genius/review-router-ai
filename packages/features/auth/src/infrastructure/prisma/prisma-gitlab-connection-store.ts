import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";
import type { GitLabConnectionStorePort } from "../../application/ports/gitlab-connection-store-port";
import {
  isGitLabConnectionScope,
  validateGitLabDiscoveryGrant,
  type GitLabConnectionClaim,
  type GitLabConnectionConfiguration,
  type GitLabConnectionLease,
  type GitLabConnectionStatus,
  type GitLabConsentStart,
  type GitLabDiscoveryGrant,
  type GitLabRefreshClaim,
} from "../../domain/gitlab-connection";
import type { ScmConsentActor } from "../../domain/scm-consent-actor";
import { decryptServerToken, encryptServerToken } from "../github/token-crypto";
import { lockExternalIdentityOwner } from "./external-identity-owner";
import {
  connectionDatabaseTime,
  consentDigest,
  consentLifetimeMilliseconds,
  lockConnectionUser,
  lockConsentSession,
  maximumRecentConsents,
} from "./github-connection-records";
import {
  assertGitLabRevision,
  cancelGitLabIntents,
  checkedGitLabTime,
  intentMatches,
  lockGitLabActor,
  lockGitLabConsentSession,
  lockGitLabConsentUser,
  validateGitLabConfiguration,
  validateGitLabState,
} from "./gitlab-connection-records";

const refreshMarginMilliseconds = 30_000;
const refreshClaimMilliseconds = 60_000;
const maximumWritableRevision = 2_147_483_645;

const clearedCredential = {
  status: "reconnect-required",
  encryptedAccessToken: null,
  encryptedRefreshToken: null,
  refreshAttemptId: null,
  refreshDeadline: null,
} as const;

/** GitLab grant custody remains in the auth feature; never in repository data. */
export class PrismaGitLabConnectionStore implements GitLabConnectionStorePort {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: Readonly<
      Record<string, string | undefined>
    > = process.env,
  ) {}

  async read(
    userId: string,
    configuration: GitLabConnectionConfiguration,
  ): Promise<GitLabConnectionStatus> {
    validateGitLabConfiguration(configuration);
    const row = await this.prisma.gitLabUserAuthorization.findUnique({
      where: {
        userId_sourceBaseUrl: {
          userId,
          sourceBaseUrl: configuration.sourceBaseUrl,
        },
      },
      select: {
        revision: true,
        externalUserId: true,
        status: true,
        login: true,
        scope: true,
        clientId: true,
        refreshDeadline: true,
      },
    });
    if (!row) return { revision: null, state: "missing", login: null };
    if (
      !(await this.nativeOwnerMatches(
        this.prisma,
        userId,
        configuration,
        row.externalUserId,
      ))
    ) {
      return { revision: row.revision, state: "conflict", login: null };
    }
    const state =
      row.clientId !== configuration.clientId
        ? "reconnect-required"
        : row.status === "active"
          ? "connected"
          : row.status === "refreshing" &&
              row.refreshDeadline !== null &&
              row.refreshDeadline > new Date()
            ? "busy"
            : "reconnect-required";
    return {
      revision: row.revision,
      state,
      login: row.login,
      scope: isGitLabConnectionScope(row.scope) ? row.scope : null,
    };
  }

  async prepare(input: {
    readonly actor: ScmConsentActor;
    readonly configuration: GitLabConnectionConfiguration;
    readonly expectedRevision: number | null;
    readonly start: GitLabConsentStart;
  }): Promise<void> {
    const actor = { ...input.actor };
    const configuration = { ...input.configuration };
    const expectedRevision = input.expectedRevision;
    const { state, verifier, scope } = input.start;
    validateGitLabConfiguration(configuration);
    validateGitLabState(state);
    if (
      !/^[A-Za-z0-9_-]{43,128}$/u.test(verifier) ||
      !isGitLabConnectionScope(scope)
    ) {
      throw new Error("gitlab_connection_intent_unavailable");
    }
    const encryptedVerifier = encryptServerToken(verifier, this.env);
    const where = {
      userId: actor.userId,
      sourceBaseUrl: configuration.sourceBaseUrl,
    };
    await this.prisma.$transaction(async (tx) => {
      const deadline = await lockGitLabActor(tx, actor);
      await assertGitLabRevision(
        tx,
        actor.userId,
        configuration,
        expectedRevision,
      );
      const now = await checkedGitLabTime(tx, actor, deadline);
      await tx.gitLabConnectionIntent.deleteMany({
        where: { ...where, expiresAt: { lte: now } },
      });
      const recent = await tx.gitLabConnectionIntent.count({ where });
      if (recent >= maximumRecentConsents) {
        throw new Error("gitlab_connection_unavailable");
      }
      await cancelGitLabIntents(tx, where, now);
      await tx.gitLabConnectionIntent.create({
        data: {
          ...where,
          stateDigest: consentDigest(state),
          sessionDigest: consentDigest(actor.sessionId),
          clientId: configuration.clientId,
          instanceAppId: configuration.instanceAppId ?? null,
          callbackUrl: configuration.callbackUrl,
          requestedScope: scope,
          expectedRevision,
          encryptedVerifier,
          status: "pending",
          createdAt: now,
          expiresAt: new Date(now.getTime() + consentLifetimeMilliseconds),
        },
      });
      await checkedGitLabTime(tx, actor, deadline);
    });
  }

  async claim(input: {
    readonly actor: ScmConsentActor;
    readonly configuration: GitLabConnectionConfiguration;
    readonly state: string;
  }): Promise<GitLabConnectionClaim> {
    const actor = { ...input.actor };
    const configuration = { ...input.configuration };
    const state = input.state;
    validateGitLabConfiguration(configuration);
    validateGitLabState(state);
    const stateDigest = consentDigest(state);
    return this.prisma.$transaction(async (tx) => {
      const deadline = await lockGitLabActor(tx, actor);
      const intent = await tx.gitLabConnectionIntent.findUnique({
        where: { stateDigest },
      });
      const now = await checkedGitLabTime(tx, actor, deadline);
      if (
        !intentMatches(intent, actor, configuration, now) ||
        intent.status !== "pending" ||
        intent.encryptedVerifier === null ||
        !isGitLabConnectionScope(intent.requestedScope)
      ) {
        throw new Error("gitlab_connection_intent_unavailable");
      }
      await assertGitLabRevision(
        tx,
        actor.userId,
        configuration,
        intent.expectedRevision,
      );
      const verifier = decryptServerToken(intent.encryptedVerifier, this.env);
      await tx.gitLabConnectionIntent.update({
        where: { stateDigest },
        data: { status: "claimed", claimedAt: now, encryptedVerifier: null },
      });
      const finished = await checkedGitLabTime(tx, actor, deadline);
      if (intent.expiresAt <= finished)
        throw new Error("gitlab_connection_intent_unavailable");
      return {
        actor,
        configuration,
        state,
        verifier,
        scope: intent.requestedScope,
        expectedRevision: intent.expectedRevision,
      };
    });
  }

  async complete(
    input: GitLabConnectionClaim,
    value: GitLabDiscoveryGrant,
  ): Promise<void> {
    const actor = { ...input.actor };
    const configuration = { ...input.configuration };
    const state = input.state;
    const expectedRevision = input.expectedRevision;
    const grant = {
      ...value,
      accessTokenExpiresAt: new Date(value.accessTokenExpiresAt),
    };
    validateGitLabConfiguration(configuration);
    validateGitLabState(state);
    validateGitLabDiscoveryGrant(grant, configuration, new Date());
    const encryptedAccessToken = encryptServerToken(
      grant.accessToken,
      this.env,
    );
    const encryptedRefreshToken = encryptServerToken(
      grant.refreshToken,
      this.env,
    );
    const stateDigest = consentDigest(state);
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const deadline = await lockGitLabConsentSession(tx, actor);
          // The existing native-identity lock prevents an overlapping owner
          // enrollment from racing the provider account ownership check.
          if (configuration.sourceBaseUrl === gitLabDotComBaseUrl)
            await lockExternalIdentityOwner(tx, "gitlab", grant.externalUserId);
          await lockGitLabConsentUser(tx, actor);
          const previous = await assertGitLabRevision(
            tx,
            actor.userId,
            configuration,
            expectedRevision,
          );
          const intent = await tx.gitLabConnectionIntent.findUnique({
            where: { stateDigest },
          });
          const now = await checkedGitLabTime(tx, actor, deadline);
          if (
            !intentMatches(intent, actor, configuration, now) ||
            intent.status !== "claimed" ||
            intent.expectedRevision !== expectedRevision ||
            intent.requestedScope !== input.scope ||
            grant.scope !== input.scope
          ) {
            throw new Error("gitlab_connection_intent_unavailable");
          }
          if (configuration.instanceAppId !== undefined)
            await applyInstanceAppRule(
              tx,
              actor.userId,
              configuration,
              grant.instanceAdmin === true,
              grant.externalUserId,
            );
          // A different GitLab user may take over the row only after the
          // owner explicitly disconnected the previous one.
          const identityChanged =
            previous !== null &&
            previous.externalUserId !== grant.externalUserId;
          if (
            !(await this.nativeOwnerMatches(
              tx,
              actor.userId,
              configuration,
              grant.externalUserId,
            )) ||
            (identityChanged && previous?.status !== "revoked")
          ) {
            throw new Error("gitlab_connection_owner_conflict");
          }
          validateGitLabDiscoveryGrant(grant, configuration, now);
          const data = {
            clientId: configuration.clientId,
            instanceAppId: configuration.instanceAppId ?? null,
            externalUserId: grant.externalUserId,
            login: grant.login,
            scope: grant.scope,
            status: "active",
            encryptedAccessToken,
            encryptedRefreshToken,
            accessTokenExpiresAt: grant.accessTokenExpiresAt,
            refreshAttemptId: null,
            refreshDeadline: null,
            updatedAt: now,
          };
          if (previous === null) {
            await tx.gitLabUserAuthorization.create({
              data: {
                ...data,
                userId: actor.userId,
                sourceBaseUrl: configuration.sourceBaseUrl,
                createdAt: now,
              },
            });
          } else {
            await tx.gitLabUserAuthorization.update({
              where: { id: previous.id },
              data: { ...data, revision: { increment: 1 } },
            });
            if (grant.scope !== "api" || identityChanged) {
              await suspendManagedProjects(tx, previous.id);
            }
          }
          const completedAt = await checkedGitLabTime(tx, actor, deadline);
          if (
            intent.expiresAt <= completedAt ||
            grant.accessTokenExpiresAt <= completedAt
          ) {
            throw new Error("gitlab_connection_intent_unavailable");
          }
          await tx.gitLabConnectionIntent.update({
            where: { stateDigest },
            data: { status: "completed", completedAt },
          });
          await checkedGitLabTime(tx, actor, deadline);
        },
        { isolationLevel: "ReadCommitted" },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new Error("gitlab_connection_owner_conflict", { cause: error });
      }
      throw error;
    }
  }

  async cancel(state: string, input: ScmConsentActor): Promise<void> {
    validateGitLabState(state);
    const actor = { ...input };
    const sessionDigest = consentDigest(actor.sessionId);
    await this.prisma.$transaction(async (tx) => {
      await lockConsentSession(tx, sessionDigest);
      await lockConnectionUser(tx, actor.userId);
      await cancelGitLabIntents(
        tx,
        {
          userId: actor.userId,
          sessionDigest,
          stateDigest: consentDigest(state),
        },
        await connectionDatabaseTime(tx),
      );
    });
  }

  async disconnect(input: {
    readonly actor: ScmConsentActor;
    readonly configuration: GitLabConnectionConfiguration;
    readonly expectedRevision: number | null;
  }): Promise<void> {
    const actor = { ...input.actor };
    const configuration = { ...input.configuration };
    const expectedRevision = input.expectedRevision;
    validateGitLabConfiguration(configuration);
    await this.prisma.$transaction(async (tx) => {
      const deadline = await lockGitLabActor(tx, actor);
      const row = await assertGitLabRevision(
        tx,
        actor.userId,
        configuration,
        expectedRevision,
      );
      const now = await checkedGitLabTime(tx, actor, deadline);
      await cancelGitLabIntents(
        tx,
        {
          userId: actor.userId,
          sourceBaseUrl: configuration.sourceBaseUrl,
        },
        now,
      );
      if (row !== null) {
        await tx.gitLabUserAuthorization.update({
          where: { id: row.id },
          data: {
            status: "revoked",
            revision: { increment: 1 },
            encryptedAccessToken: null,
            encryptedRefreshToken: null,
            refreshAttemptId: null,
            refreshDeadline: null,
            updatedAt: now,
          },
        });
        await suspendManagedProjects(tx, row.id);
      }
      await checkedGitLabTime(tx, actor, deadline);
    });
  }

  async lease(
    input: ScmConsentActor,
    config: GitLabConnectionConfiguration,
  ): Promise<GitLabConnectionLease | GitLabRefreshClaim> {
    const actor = { ...input };
    const configuration = { ...config };
    validateGitLabConfiguration(configuration);
    const result = await this.prisma.$transaction(async (tx) => {
      const deadline = await lockGitLabActor(tx, actor);
      const row = await this.readCredential(tx, actor, configuration);
      const now = await checkedGitLabTime(tx, actor, deadline);
      if (!row || row.clientId !== configuration.clientId) return null;
      if (
        !(await this.nativeOwnerMatches(
          tx,
          actor.userId,
          configuration,
          row.externalUserId,
        ))
      ) {
        throw new Error("gitlab_connection_owner_conflict");
      }
      if (row.status === "refreshing") {
        if (row.refreshDeadline !== null && row.refreshDeadline > now) {
          throw new Error("gitlab_connection_busy");
        }
        // A process may have died after consuming the rotating refresh token.
        // Do not retry that token, even after the attempt deadline.
        await tx.gitLabUserAuthorization.update({
          where: { id: row.id },
          data: { ...clearedCredential, updatedAt: now },
        });
        await suspendManagedProjects(tx, row.id);
        return null;
      }
      if (
        row.status !== "active" ||
        !isGitLabConnectionScope(row.scope) ||
        row.encryptedAccessToken === null ||
        row.encryptedRefreshToken === null
      )
        return null;
      if (
        row.accessTokenExpiresAt.getTime() >
        now.getTime() + refreshMarginMilliseconds
      ) {
        return {
          kind: "ready" as const,
          userId: actor.userId,
          scope: row.scope,
          authorizationId: row.id,
          revision: row.revision,
          externalUserId: row.externalUserId,
          accessToken: decryptServerToken(row.encryptedAccessToken, this.env),
          accessTokenExpiresAt: row.accessTokenExpiresAt,
        };
      }
      if (row.revision > maximumWritableRevision) return null;
      const refreshToken = decryptServerToken(
        row.encryptedRefreshToken,
        this.env,
      );
      const attemptId = randomUUID();
      await tx.gitLabUserAuthorization.update({
        where: { id: row.id },
        data: {
          status: "refreshing",
          refreshAttemptId: attemptId,
          refreshDeadline: new Date(now.getTime() + refreshClaimMilliseconds),
          updatedAt: now,
        },
      });
      await checkedGitLabTime(tx, actor, deadline);
      return {
        kind: "refresh" as const,
        scope: row.scope,
        authorizationId: row.id,
        revision: row.revision,
        attemptId,
        externalUserId: row.externalUserId,
        refreshToken,
      };
    });
    if (result === null)
      throw new Error("gitlab_connection_reconnect_required");
    return result;
  }

  async commitRefresh(
    input: ScmConsentActor,
    config: GitLabConnectionConfiguration,
    value: GitLabRefreshClaim,
    result: GitLabDiscoveryGrant,
  ): Promise<void> {
    const actor = { ...input };
    const configuration = { ...config };
    const claim = { ...value };
    const grant = {
      ...result,
      accessTokenExpiresAt: new Date(result.accessTokenExpiresAt),
    };
    validateGitLabConfiguration(configuration);
    validateGitLabDiscoveryGrant(grant, configuration, new Date());
    const encryptedAccessToken = encryptServerToken(
      grant.accessToken,
      this.env,
    );
    const encryptedRefreshToken = encryptServerToken(
      grant.refreshToken,
      this.env,
    );
    await this.prisma.$transaction(async (tx) => {
      const deadline = await lockGitLabActor(tx, actor);
      const row = await this.readCredential(tx, actor, configuration);
      const now = await checkedGitLabTime(tx, actor, deadline);
      if (
        row === null ||
        row.id !== claim.authorizationId ||
        row.clientId !== configuration.clientId ||
        row.status !== "refreshing" ||
        row.revision !== claim.revision ||
        row.revision > maximumWritableRevision ||
        row.refreshAttemptId !== claim.attemptId ||
        row.refreshDeadline === null ||
        row.refreshDeadline <= now ||
        row.externalUserId !== claim.externalUserId ||
        row.externalUserId !== grant.externalUserId ||
        row.scope !== claim.scope ||
        grant.scope !== claim.scope
      ) {
        throw new Error("gitlab_connection_changed");
      }
      if (
        !(await this.nativeOwnerMatches(
          tx,
          actor.userId,
          configuration,
          row.externalUserId,
        ))
      ) {
        throw new Error("gitlab_connection_owner_conflict");
      }
      validateGitLabDiscoveryGrant(grant, configuration, now);
      await tx.gitLabUserAuthorization.update({
        where: { id: row.id },
        data: {
          status: "active",
          revision: { increment: 1 },
          login: grant.login,
          encryptedAccessToken,
          encryptedRefreshToken,
          accessTokenExpiresAt: grant.accessTokenExpiresAt,
          refreshAttemptId: null,
          refreshDeadline: null,
          updatedAt: now,
        },
      });
      const finished = await checkedGitLabTime(tx, actor, deadline);
      if (grant.accessTokenExpiresAt <= finished) {
        throw new Error("gitlab_connection_reconnect_required");
      }
    });
  }

  async failRefresh(claim: GitLabRefreshClaim): Promise<void> {
    await this.invalidateCredential({
      id: claim.authorizationId,
      revision: claim.revision,
      externalUserId: claim.externalUserId,
      status: "refreshing",
      refreshAttemptId: claim.attemptId,
    });
  }

  async releaseRefresh(claim: GitLabRefreshClaim): Promise<void> {
    await this.prisma.gitLabUserAuthorization.updateMany({
      where: {
        id: claim.authorizationId,
        revision: claim.revision,
        externalUserId: claim.externalUserId,
        status: "refreshing",
        refreshAttemptId: claim.attemptId,
      },
      data: {
        status: "active",
        refreshAttemptId: null,
        refreshDeadline: null,
      },
    });
  }

  async assertLease(
    input: ScmConsentActor,
    config: GitLabConnectionConfiguration,
    lease: GitLabConnectionLease,
  ): Promise<void> {
    const actor = { ...input };
    const configuration = { ...config };
    validateGitLabConfiguration(configuration);
    await this.prisma.$transaction(async (tx) => {
      const deadline = await lockGitLabActor(tx, actor);
      const row = await this.readCredential(tx, actor, configuration);
      const now = await checkedGitLabTime(tx, actor, deadline);
      if (
        row === null ||
        row.id !== lease.authorizationId ||
        lease.userId !== actor.userId ||
        row.clientId !== configuration.clientId ||
        row.externalUserId !== lease.externalUserId ||
        row.revision !== lease.revision ||
        row.status !== "active" ||
        row.scope !== lease.scope ||
        row.accessTokenExpiresAt <= now ||
        row.accessTokenExpiresAt.getTime() !==
          lease.accessTokenExpiresAt.getTime()
      ) {
        throw new Error("gitlab_connection_changed");
      }
      if (
        !(await this.nativeOwnerMatches(
          tx,
          actor.userId,
          configuration,
          row.externalUserId,
        ))
      ) {
        throw new Error("gitlab_connection_owner_conflict");
      }
      await checkedGitLabTime(tx, actor, deadline);
    });
  }

  async invalidateLease(lease: GitLabConnectionLease): Promise<void> {
    await this.invalidateCredential({
      id: lease.authorizationId,
      revision: lease.revision,
      externalUserId: lease.externalUserId,
      status: "active",
    });
  }

  private async nativeOwnerMatches(
    tx: Pick<Prisma.TransactionClient, "userExternalIdentity">,
    userId: string,
    configuration: GitLabConnectionConfiguration,
    externalUserId: string,
  ): Promise<boolean> {
    // Sign-in identities are GitLab.com accounts. An id reported by another
    // instance says nothing about them and must never match one.
    if (configuration.sourceBaseUrl !== gitLabDotComBaseUrl) return true;
    const identity = await tx.userExternalIdentity.findUnique({
      where: {
        provider_externalUserId: { provider: "gitlab", externalUserId },
      },
      select: { userId: true },
    });
    const ownIdentity = await tx.userExternalIdentity.findFirst({
      where: { userId, provider: "gitlab" },
      select: { externalUserId: true },
    });
    return (
      (identity === null || identity.userId === userId) &&
      (ownIdentity === null || ownIdentity.externalUserId === externalUserId)
    );
  }

  private readCredential(
    tx: Prisma.TransactionClient,
    actor: ScmConsentActor,
    configuration: GitLabConnectionConfiguration,
  ) {
    return tx.gitLabUserAuthorization.findUnique({
      where: {
        userId_sourceBaseUrl: {
          userId: actor.userId,
          sourceBaseUrl: configuration.sourceBaseUrl,
        },
      },
    });
  }

  private async invalidateCredential(
    where: Prisma.GitLabUserAuthorizationWhereInput & { readonly id: string },
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.gitLabUserAuthorization.findUnique({
        where: { id: where.id },
        select: { userId: true },
      });
      if (row === null) return;
      // Cleanup can run after logout. It has no authority to install a grant,
      // and uses the same User lock plus exact stale-attempt/revision fence.
      await lockConnectionUser(tx, row.userId);
      const now = await connectionDatabaseTime(tx);
      const changed = await tx.gitLabUserAuthorization.updateMany({
        where,
        data: { ...clearedCredential, updatedAt: now },
      });
      if (changed.count === 1) {
        await suspendManagedProjects(tx, where.id);
      }
    });
  }
}

/**
 * Only its owner or everyone, when an administrator owns it, may consent with
 * an app. The owner's consent decides which of the two it is.
 */
async function applyInstanceAppRule(
  tx: Prisma.TransactionClient,
  userId: string,
  configuration: GitLabConnectionConfiguration,
  instanceAdmin: boolean,
  externalUserId: string,
): Promise<void> {
  const app = await tx.gitLabInstanceApp.findFirst({
    where: {
      id: configuration.instanceAppId!,
      clientId: configuration.clientId,
      instance: { baseUrl: configuration.sourceBaseUrl, disabledAt: null },
      OR: [{ ownerUserId: userId }, { isInstanceDefault: true }],
    },
    select: {
      id: true,
      instanceId: true,
      ownerUserId: true,
      autoRegistered: true,
      expectedExternalUserId: true,
    },
  });
  if (app === null) throw new Error("gitlab_connection_intent_unavailable");
  if (app.ownerUserId !== userId) return;
  if (app.autoRegistered) {
    if (app.expectedExternalUserId !== externalUserId)
      throw new Error("gitlab_connection_intent_unavailable");
    // Personal automatic registrations remain personal even after admin reconnect.
    return;
  }
  // Two administrators finishing at once must not hit the one-default index.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`reviewrouter:gitlab:instance-default:v1:${app.instanceId}`}, 0))`;
  const otherDefault = await tx.gitLabInstanceApp.count({
    where: {
      instanceId: app.instanceId,
      isInstanceDefault: true,
      id: { not: app.id },
    },
  });
  await tx.gitLabInstanceApp.update({
    where: { id: app.id },
    data: { isInstanceDefault: instanceAdmin && otherDefault === 0 },
  });
}

/** Finished setups can be revalidated; uncertain in-flight effects require repair. */
async function suspendManagedProjects(
  tx: Prisma.TransactionClient,
  authorizationId: string,
): Promise<void> {
  await tx.gitLabProjectProvisioning.updateMany({
    where: { authorizationId, phase: "completed" },
    data: { phase: "suspended" },
  });
  await tx.gitLabProjectProvisioning.updateMany({
    where: {
      authorizationId,
      phase: { notIn: ["suspended", "repair_required"] },
    },
    data: { phase: "repair_required" },
  });
}
