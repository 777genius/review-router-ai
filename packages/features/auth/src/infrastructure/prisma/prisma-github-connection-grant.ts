import { Prisma, type PrismaClient } from "@prisma/client";
import {
  GitHubConnectionFailure,
  isNativeConsentSessionId,
  type GitHubConnectionGrant,
  type GitHubConsentClaim,
} from "../../domain/github-connection";
import { encryptServerToken } from "../github/token-crypto";
import type { GitHubUserAuthorizationEnvironment } from "../github/github-user-authorization-authority";
import {
  assertConnectionRevision,
  connectionDatabaseTime,
  consentDigest,
  lockConnectionUser,
  validateConnectionActor,
  validateConnectionConfiguration,
  validateConnectionRevision,
} from "./github-connection-records";
import { lockExternalIdentityOwner } from "./external-identity-owner";
import {
  assertGitHubConsentDeadline,
  lockGitHubConsentActor,
} from "./github-consent-central-session";

export async function commitGitHubConnectionGrant(
  prisma: PrismaClient,
  claim: GitHubConsentClaim,
  input: GitHubConnectionGrant,
  env: GitHubUserAuthorizationEnvironment,
): Promise<void> {
  validateConnectionActor(claim.actor);
  validateConnectionConfiguration(claim.configuration);
  validateConnectionRevision(claim.expectedRevision);
  if (!/^[0-9a-f]{64}$/u.test(claim.stateDigest))
    throw new GitHubConnectionFailure("intent-unavailable");
  const grant = snapshotGrant(input);
  const stateDigest = claim.stateDigest;
  const expectedRevision = claim.expectedRevision;
  const actor = { ...claim.actor };
  const configuration = { ...claim.configuration };
  const encryptedAccessToken = encryptServerToken(grant.accessToken, env);
  const encryptedRefreshToken =
    grant.refreshToken === null
      ? null
      : encryptServerToken(grant.refreshToken, env);
  try {
    await prisma.$transaction(async (tx) => {
      const sessionDeadline = await lockGitHubConsentActor(tx, actor);
      const githubUserId = BigInt(grant.githubUserId);
      await lockExternalIdentityOwner(tx, "github", githubUserId.toString());
      await lockConnectionUser(tx, actor.userId);
      // Adoption holds this same User lock. A native waiter must observe its
      // irreversible binding history before writing any SCM grant.
      if (
        isNativeConsentSessionId(actor.sessionId) &&
        (await tx.centralAccountBinding.findFirst({
          where: { userId: actor.userId },
          select: { id: true },
        })) !== null
      )
        throw new GitHubConnectionFailure("sign-in-required");
      await tx.$queryRaw`
      SELECT "stateDigest" FROM "GitHubConnectionIntent"
      WHERE "stateDigest" = ${stateDigest} FOR UPDATE
    `;
      const intent = await tx.gitHubConnectionIntent.findUnique({
        where: { stateDigest },
      });
      const user = await tx.user.findUniqueOrThrow({
        where: { id: actor.userId },
      });
      const authorization = await assertConnectionRevision(
        tx,
        actor.userId,
        configuration.appSlug,
        expectedRevision,
      );
      const now = await connectionDatabaseTime(tx);
      assertGitHubConsentDeadline(actor, sessionDeadline, now);
      if (
        intent === null ||
        intent.status !== "claimed" ||
        intent.expiresAt.getTime() <= now.getTime() ||
        intent.userId !== actor.userId ||
        intent.sessionDigest !== consentDigest(actor.sessionId) ||
        intent.appSlug !== configuration.appSlug ||
        intent.clientId !== configuration.clientId ||
        intent.callbackUrl !== configuration.callbackUrl ||
        intent.expectedRevision !== expectedRevision ||
        intent.expectedGithubUserId !== user.githubUserId
      )
        throw new GitHubConnectionFailure("intent-unavailable");
      if (
        (user.githubUserId !== null && user.githubUserId !== githubUserId) ||
        (authorization !== null && authorization.githubUserId !== githubUserId)
      )
        throw new GitHubConnectionFailure("owner-conflict");
      const retained = await tx.user.findUnique({
        where: { githubUserId },
        select: { id: true },
      });
      if (retained !== null && retained.id !== actor.userId)
        throw new GitHubConnectionFailure("owner-conflict");
      const otherGrant = await tx.gitHubUserAuthorization.findFirst({
        where: { githubUserId, userId: { not: actor.userId } },
        select: { userId: true },
      });
      if (otherGrant !== null)
        throw new GitHubConnectionFailure("owner-conflict");
      if (
        (grant.accessTokenExpiresAt !== null &&
          grant.accessTokenExpiresAt <= now) ||
        (grant.refreshTokenExpiresAt !== null &&
          grant.refreshTokenExpiresAt <= now)
      )
        throw new GitHubConnectionFailure("provider-invalid");
      // Retain SCM ownership only under this grant. User.githubUserId is a legacy
      // sign-in adoption key and cannot be populated by source consent.
      const credentials = {
        githubUserId,
        githubLogin: grant.login,
        encryptedAccessToken,
        encryptedRefreshToken,
        accessTokenExpiresAt: grant.accessTokenExpiresAt,
        refreshTokenExpiresAt: grant.refreshTokenExpiresAt,
        revokedAt: null,
        refreshAttemptId: null,
        lastErrorCode: null,
      };
      if (expectedRevision === null) {
        await tx.gitHubUserAuthorization.create({
          data: {
            ...credentials,
            userId: actor.userId,
            appSlug: configuration.appSlug,
          },
        });
      } else {
        await tx.gitHubUserAuthorization.update({
          where: {
            userId_appSlug: {
              userId: actor.userId,
              appSlug: configuration.appSlug,
            },
          },
          data: { ...credentials, revision: { increment: 1 } },
        });
      }
      await tx.repositoryPermissionCache.deleteMany({
        where: {
          userId: actor.userId,
          authorizationAppSlug: configuration.appSlug,
        },
      });
      const completedAt = await connectionDatabaseTime(tx);
      assertGitHubConsentDeadline(actor, sessionDeadline, completedAt);
      if (
        intent.expiresAt <= completedAt ||
        (grant.accessTokenExpiresAt !== null &&
          grant.accessTokenExpiresAt <= completedAt) ||
        (grant.refreshTokenExpiresAt !== null &&
          grant.refreshTokenExpiresAt <= completedAt)
      )
        throw new GitHubConnectionFailure("intent-unavailable");
      await tx.gitHubConnectionIntent.update({
        where: { stateDigest },
        data: { status: "completed", completedAt },
      });
      assertGitHubConsentDeadline(
        actor,
        sessionDeadline,
        await connectionDatabaseTime(tx),
      );
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      throw new GitHubConnectionFailure("owner-conflict");
    throw error;
  }
}

function snapshotGrant(input: GitHubConnectionGrant): GitHubConnectionGrant {
  if (
    !/^[1-9][0-9]{0,18}$/u.test(input.githubUserId) ||
    BigInt(input.githubUserId) > 9_223_372_036_854_775_807n ||
    !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/u.test(input.login) ||
    !input.accessToken ||
    input.accessToken.length > 16_384 ||
    (input.refreshToken !== null &&
      (!input.refreshToken || input.refreshToken.length > 16_384))
  )
    throw new GitHubConnectionFailure("provider-invalid");
  const date = (value: Date | null): Date | null => {
    if (value === null) return null;
    const milliseconds = value.getTime();
    if (!Number.isSafeInteger(milliseconds) || milliseconds <= 0)
      throw new GitHubConnectionFailure("provider-invalid");
    return new Date(milliseconds);
  };
  return {
    ...input,
    accessTokenExpiresAt: date(input.accessTokenExpiresAt),
    refreshTokenExpiresAt: date(input.refreshTokenExpiresAt),
  };
}
