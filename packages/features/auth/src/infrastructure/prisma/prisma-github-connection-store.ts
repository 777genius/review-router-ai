import type { Prisma, PrismaClient } from "@prisma/client";
import type { GitHubConnectionStorePort } from "../../application/ports/github-connection-port";
import {
  GitHubConnectionFailure,
  type GitHubConnectionActor,
  type GitHubConnectionConfiguration,
  type GitHubConnectionGrant,
  type GitHubConnectionStatus,
  type GitHubConsentClaim,
  type GitHubConsentStart,
} from "../../domain/github-connection";
import { decryptServerToken, encryptServerToken } from "../github/token-crypto";
import type { GitHubUserAuthorizationEnvironment } from "../github/github-user-authorization-authority";
import { githubUserAccessTokenRefreshSkewMs } from "../github/github-user-authorization";
import {
  assertConnectionRevision,
  assertConsentSessionOpen,
  connectionDatabaseTime,
  consentDigest,
  consentLifetimeMilliseconds,
  lockConnectionUser,
  lockConsentSession,
  maximumRecentConsents,
  validateConnectionActor,
  validateConnectionConfiguration,
  validateConnectionRevision,
  validateConsentState,
} from "./github-connection-records";
import { commitGitHubConnectionGrant } from "./prisma-github-connection-grant";

export class PrismaGitHubConnectionStore implements GitHubConnectionStorePort {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: GitHubUserAuthorizationEnvironment = process.env,
  ) {}

  async read(userId: string, appSlug: string): Promise<GitHubConnectionStatus> {
    const authorization = await this.prisma.gitHubUserAuthorization.findUnique({
      where: { userId_appSlug: { userId, appSlug } },
      select: {
        revision: true,
        revokedAt: true,
        refreshAttemptId: true,
        githubUserId: true,
        githubLogin: true,
        accessTokenExpiresAt: true,
        encryptedRefreshToken: true,
        refreshTokenExpiresAt: true,
        user: { select: { githubUserId: true, githubLogin: true } },
      },
    });
    const now = Date.now();
    if (
      authorization !== null &&
      authorization.user.githubUserId !== null &&
      authorization.user.githubUserId !== authorization.githubUserId
    )
      return {
        revision: authorization.revision,
        state: "conflict",
        login: null,
      };
    const expiredWithoutRefresh =
      authorization?.accessTokenExpiresAt !== null &&
      authorization?.accessTokenExpiresAt !== undefined &&
      authorization.accessTokenExpiresAt.getTime() - now <=
        githubUserAccessTokenRefreshSkewMs &&
      (authorization.encryptedRefreshToken === null ||
        (authorization.refreshTokenExpiresAt !== null &&
          authorization.refreshTokenExpiresAt.getTime() <= now));
    return authorization === null
      ? { revision: null, state: "missing", login: null }
      : {
          revision: authorization.revision,
          state:
            authorization.revokedAt ||
            authorization.refreshAttemptId ||
            expiredWithoutRefresh
              ? "reconnect-required"
              : "connected",
          login:
            authorization.githubLogin ??
            (authorization.user.githubUserId === authorization.githubUserId
              ? authorization.user.githubLogin
              : null),
        };
  }

  async prepare(input: {
    readonly actor: GitHubConnectionActor;
    readonly configuration: GitHubConnectionConfiguration;
    readonly expectedRevision: number | null;
    readonly start: GitHubConsentStart;
  }): Promise<void> {
    validateConnectionActor(input.actor);
    validateConnectionConfiguration(input.configuration);
    validateConnectionRevision(input.expectedRevision);
    validateConsentState(input.start.state);
    if (!/^[A-Za-z0-9_-]{43,128}$/u.test(input.start.verifier))
      throw new GitHubConnectionFailure("connection-unavailable");
    const { userId } = input.actor;
    const { appSlug, clientId, callbackUrl } = input.configuration;
    const expectedRevision = input.expectedRevision;
    const stateDigest = consentDigest(input.start.state);
    const sessionDigest = consentDigest(input.actor.sessionId);
    const encryptedVerifier = encryptServerToken(
      input.start.verifier,
      this.env,
    );
    await this.prisma.$transaction(async (tx) => {
      await assertConsentSessionOpen(tx, sessionDigest);
      await lockConnectionUser(tx, userId);
      const authorization = await assertConnectionRevision(
        tx,
        userId,
        appSlug,
        expectedRevision,
      );
      const now = await connectionDatabaseTime(tx);
      const expired = await tx.gitHubConnectionIntent.findMany({
        where: { provider: "github", userId, appSlug, expiresAt: { lte: now } },
        select: { stateDigest: true },
        take: maximumRecentConsents,
        orderBy: [{ expiresAt: "asc" }, { stateDigest: "asc" }],
      });
      await tx.gitHubConnectionIntent.deleteMany({
        where: { stateDigest: { in: expired.map((row) => row.stateDigest) } },
      });
      const recent = await tx.gitHubConnectionIntent.count({
        where: { provider: "github", userId, appSlug, expiresAt: { gt: now } },
      });
      if (recent >= maximumRecentConsents)
        throw new GitHubConnectionFailure("connection-unavailable");
      // A fresh explicit choice supersedes prior pending or in-flight choices.
      await cancelConnectionIntents(
        tx,
        { provider: "github", userId, appSlug },
        now,
      );
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { githubUserId: true },
      });
      if (
        authorization !== null &&
        user.githubUserId !== null &&
        authorization.githubUserId !== user.githubUserId
      )
        throw new GitHubConnectionFailure("owner-conflict");
      await tx.gitHubConnectionIntent.create({
        data: {
          stateDigest,
          userId,
          sessionDigest,
          appSlug,
          clientId,
          callbackUrl,
          purpose:
            expectedRevision === null ? "github-connect" : "github-reconnect",
          expectedRevision,
          expectedGithubUserId: user.githubUserId,
          encryptedVerifier,
          status: "pending",
          createdAt: now,
          expiresAt: new Date(now.getTime() + consentLifetimeMilliseconds),
        },
      });
    });
  }

  async claim(input: {
    readonly actor: GitHubConnectionActor;
    readonly configuration: GitHubConnectionConfiguration;
    readonly state: string;
  }): Promise<GitHubConsentClaim> {
    validateConnectionActor(input.actor);
    validateConnectionConfiguration(input.configuration);
    validateConsentState(input.state);
    const stateDigest = consentDigest(input.state);
    const actor = { ...input.actor };
    const configuration = { ...input.configuration };
    return this.prisma.$transaction(async (tx) => {
      await assertConsentSessionOpen(tx, consentDigest(actor.sessionId));
      await lockConnectionUser(tx, actor.userId);
      await tx.$queryRaw`
        SELECT "stateDigest" FROM "GitHubConnectionIntent"
        WHERE "stateDigest" = ${stateDigest} FOR UPDATE
      `;
      const intent = await tx.gitHubConnectionIntent.findUnique({
        where: { stateDigest },
      });
      if (
        intent === null ||
        intent.provider !== "github" ||
        intent.status !== "pending" ||
        intent.userId !== actor.userId ||
        intent.sessionDigest !== consentDigest(actor.sessionId) ||
        intent.appSlug !== configuration.appSlug ||
        intent.clientId !== configuration.clientId ||
        intent.callbackUrl !== configuration.callbackUrl ||
        intent.encryptedVerifier === null ||
        intent.purpose !==
          (intent.expectedRevision === null
            ? "github-connect"
            : "github-reconnect")
      )
        throw new GitHubConnectionFailure("intent-unavailable");
      await assertConnectionRevision(
        tx,
        actor.userId,
        intent.appSlug,
        intent.expectedRevision,
      );
      const now = await connectionDatabaseTime(tx);
      if (intent.expiresAt.getTime() <= now.getTime())
        throw new GitHubConnectionFailure("intent-unavailable");
      const verifier = decryptServerToken(intent.encryptedVerifier, this.env);
      await tx.gitHubConnectionIntent.update({
        where: { stateDigest },
        data: { status: "claimed", claimedAt: now, encryptedVerifier: null },
      });
      return {
        stateDigest,
        actor,
        configuration,
        expectedRevision: intent.expectedRevision,
        verifier,
      };
    });
  }

  async complete(
    claim: GitHubConsentClaim,
    grant: GitHubConnectionGrant,
  ): Promise<void> {
    await commitGitHubConnectionGrant(this.prisma, claim, grant, this.env);
  }

  async cancel(state: string, actor: GitHubConnectionActor): Promise<void> {
    validateConnectionActor(actor);
    validateConsentState(state);
    const stateDigest = consentDigest(state);
    const sessionDigest = consentDigest(actor.sessionId);
    const userId = actor.userId;
    await this.prisma.$transaction(async (tx) => {
      await lockConsentSession(tx, sessionDigest);
      await cancelConnectionIntents(
        tx,
        { provider: "github", stateDigest, userId, sessionDigest },
        await connectionDatabaseTime(tx),
      );
    });
  }

  /** Sign-out consumes outstanding consent; it does not disconnect SCM. */
  async cancelSession(sessionId: string): Promise<void> {
    if (!sessionId || sessionId.length > 128) return;
    const sessionDigest = consentDigest(sessionId);
    await this.prisma.$transaction(async (tx) => {
      await lockConsentSession(tx, sessionDigest);
      const now = await connectionDatabaseTime(tx);
      // Retained denial also covers a begin request waiting behind logout.
      // It has no authority over identity sessions or established SCM grants.
      await tx.gitHubConsentSessionFence.upsert({
        where: { sessionDigest },
        create: { sessionDigest, closedAt: now },
        update: {},
      });
      await cancelConnectionIntents(tx, { sessionDigest }, now);
      // Short setup authority belongs to this login; read-only SCM grants do not.
      await tx.gitLabUserAuthorization.updateMany({
        where: {
          purpose: "setup",
          sessionDigest,
          status: { in: ["active", "in-use"] },
        },
        data: {
          status: "revoked",
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          refreshAttemptId: null,
          refreshDeadline: null,
          revision: { increment: 1 },
          updatedAt: now,
        },
      });
    });
  }

  async disconnect(input: {
    readonly actor: GitHubConnectionActor;
    readonly appSlug: string;
    readonly expectedRevision: number | null;
  }): Promise<void> {
    validateConnectionActor(input.actor);
    validateConnectionRevision(input.expectedRevision);
    const { userId } = input.actor;
    const appSlug = input.appSlug,
      expectedRevision = input.expectedRevision;
    await this.prisma.$transaction(async (tx) => {
      await lockConnectionUser(tx, userId);
      await assertConnectionRevision(tx, userId, appSlug, expectedRevision);
      const now = await connectionDatabaseTime(tx);
      await cancelConnectionIntents(
        tx,
        { provider: "github", userId, appSlug },
        now,
      );
      if (expectedRevision !== null) {
        // Keep the row and advanced revision as the durable stale-writer fence.
        await tx.gitHubUserAuthorization.update({
          where: { userId_appSlug: { userId, appSlug } },
          data: {
            revision: { increment: 1 },
            revokedAt: now,
            refreshAttemptId: null,
            lastErrorCode: "github_user_disconnected",
          },
        });
      }
      await tx.repositoryPermissionCache.deleteMany({
        where: { userId, authorizationAppSlug: appSlug },
      });
    });
  }
}

async function cancelConnectionIntents(
  tx: Prisma.TransactionClient,
  where: Prisma.GitHubConnectionIntentWhereInput,
  now: Date,
): Promise<void> {
  await tx.gitHubConnectionIntent.updateMany({
    where: { ...where, status: { in: ["pending", "claimed", "confirming"] } },
    data: {
      status: "cancelled",
      completedAt: now,
      encryptedVerifier: null,
      encryptedGrant: null,
    },
  });
}
