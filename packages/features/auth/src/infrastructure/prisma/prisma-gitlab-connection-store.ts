import { Prisma, type PrismaClient } from "@prisma/client";
import type { GitLabConnectionStorePort } from "../../application/ports/gitlab-connection-store-port";
import {
  validateGitLabDiscoveryGrant,
  type GitLabConnectionClaim,
  type GitLabConnectionConfiguration,
  type GitLabConnectionStatus,
  type GitLabConsentStart,
  type GitLabDiscoveryGrant,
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

/** GitLab grant custody remains in the auth feature; never in repository data. */
export class PrismaGitLabConnectionStore implements GitLabConnectionStorePort {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: Readonly<Record<string, string | undefined>> = process.env,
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
        status: true,
        login: true,
        clientId: true,
        refreshDeadline: true,
      },
    });
    if (!row) return { revision: null, state: "missing", login: null };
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
    return { revision: row.revision, state, login: row.login };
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
    const { state, verifier } = input.start;
    validateGitLabConfiguration(configuration);
    validateGitLabState(state);
    if (!/^[A-Za-z0-9_-]{43,128}$/u.test(verifier)) {
      throw new Error("gitlab_connection_intent_unavailable");
    }
    const encryptedVerifier = encryptServerToken(verifier, this.env);
    const where = { userId: actor.userId, sourceBaseUrl: configuration.sourceBaseUrl };
    await this.prisma.$transaction(async (tx) => {
      const deadline = await lockGitLabActor(tx, actor);
      await assertGitLabRevision(tx, actor.userId, configuration, expectedRevision);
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
          callbackUrl: configuration.callbackUrl,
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
      const intent = await tx.gitLabConnectionIntent.findUnique({ where: { stateDigest } });
      const now = await checkedGitLabTime(tx, actor, deadline);
      if (
        !intentMatches(intent, actor, configuration, now) ||
        intent.status !== "pending" ||
        intent.encryptedVerifier === null
      ) {
        throw new Error("gitlab_connection_intent_unavailable");
      }
      await assertGitLabRevision(tx, actor.userId, configuration, intent.expectedRevision);
      const verifier = decryptServerToken(intent.encryptedVerifier, this.env);
      await tx.gitLabConnectionIntent.update({
        where: { stateDigest },
        data: { status: "claimed", claimedAt: now, encryptedVerifier: null },
      });
      const finished = await checkedGitLabTime(tx, actor, deadline);
      if (intent.expiresAt <= finished) throw new Error("gitlab_connection_intent_unavailable");
      return { actor, configuration, state, verifier, expectedRevision: intent.expectedRevision };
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
    const grant = { ...value, accessTokenExpiresAt: new Date(value.accessTokenExpiresAt) };
    validateGitLabConfiguration(configuration);
    validateGitLabState(state);
    validateGitLabDiscoveryGrant(grant, configuration, new Date());
    const encryptedAccessToken = encryptServerToken(grant.accessToken, this.env);
    const encryptedRefreshToken = encryptServerToken(grant.refreshToken, this.env);
    const stateDigest = consentDigest(state);
    try {
      await this.prisma.$transaction(async (tx) => {
        const deadline = await lockGitLabConsentSession(tx, actor);
        // The existing native-identity lock prevents an overlapping owner
        // enrollment from racing the provider account ownership check.
        await lockExternalIdentityOwner(tx, "gitlab", grant.externalUserId);
        await lockGitLabConsentUser(tx, actor);
        const previous = await assertGitLabRevision(tx, actor.userId, configuration, expectedRevision);
        const intent = await tx.gitLabConnectionIntent.findUnique({ where: { stateDigest } });
        const now = await checkedGitLabTime(tx, actor, deadline);
        if (
          !intentMatches(intent, actor, configuration, now) ||
          intent.status !== "claimed" ||
          intent.expectedRevision !== expectedRevision
        ) {
          throw new Error("gitlab_connection_intent_unavailable");
        }
        const identity = await tx.userExternalIdentity.findUnique({
          where: {
            provider_externalUserId: { provider: "gitlab", externalUserId: grant.externalUserId },
          },
          select: { userId: true },
        });
        const ownIdentity = await tx.userExternalIdentity.findFirst({
          where: { userId: actor.userId, provider: "gitlab" },
          select: { externalUserId: true },
        });
        if (
          (identity !== null && identity.userId !== actor.userId) ||
          (ownIdentity !== null && ownIdentity.externalUserId !== grant.externalUserId) ||
          (previous !== null && previous.externalUserId !== grant.externalUserId)
        ) {
          throw new Error("gitlab_connection_owner_conflict");
        }
        validateGitLabDiscoveryGrant(grant, configuration, now);
        const data = {
          clientId: configuration.clientId,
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
        }
        const completedAt = await checkedGitLabTime(tx, actor, deadline);
        if (intent.expiresAt <= completedAt || grant.accessTokenExpiresAt <= completedAt) {
          throw new Error("gitlab_connection_intent_unavailable");
        }
        await tx.gitLabConnectionIntent.update({
          where: { stateDigest },
          data: { status: "completed", completedAt },
        });
        await checkedGitLabTime(tx, actor, deadline);
      }, { isolationLevel: "ReadCommitted" });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new Error("gitlab_connection_owner_conflict");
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
      await cancelGitLabIntents(tx, {
        userId: actor.userId,
        sessionDigest,
        stateDigest: consentDigest(state),
      }, await connectionDatabaseTime(tx));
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
      const row = await assertGitLabRevision(tx, actor.userId, configuration, expectedRevision);
      const now = await checkedGitLabTime(tx, actor, deadline);
      await cancelGitLabIntents(tx, {
        userId: actor.userId,
        sourceBaseUrl: configuration.sourceBaseUrl,
      }, now);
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
      }
      await checkedGitLabTime(tx, actor, deadline);
    });
  }
}
