import { randomUUID } from "node:crypto";
import type { GitLabUserAuthorization, Prisma } from "@prisma/client";
import {
  GitLabConnectionFailure,
  type GitLabConnectionActor,
  type GitLabConnectionGrant,
  type GitLabConnectionLease,
  type GitLabConnectionPurpose,
  type GitLabConnectionStatus,
  type GitLabRefreshClaim,
  type GitLabResumeContext,
} from "../../domain/gitlab-connection";
import { decryptServerToken, encryptServerToken } from "../github/token-crypto";
import {
  connectionDatabaseTime,
  consentDigest,
  lockConnectionUser,
} from "./github-connection-records";
import type { GitLabConnectionContext } from "./gitlab-connection-context";
import {
  assertGitLabActorDeadline,
  gitLabAuthorizationWhere,
  gitLabRefreshLifetimeMilliseconds,
  gitLabResume,
  lockGitLabActor,
  lockGitLabAuthorization,
  requireGitLabRevision,
  validateGitLabGrant,
} from "./gitlab-connection-records";
import { eraseGitLabSetup } from "./prisma-gitlab-connection-consent";

const erasedCredentials = {
  encryptedAccessToken: null,
  encryptedRefreshToken: null,
  refreshAttemptId: null,
  refreshDeadline: null,
} as const;

export async function readGitLabConnection(
  context: GitLabConnectionContext,
  actor: GitLabConnectionActor,
  purpose: GitLabConnectionPurpose,
): Promise<GitLabConnectionStatus> {
  const row = await context.prisma.gitLabUserAuthorization.findUnique({
    where: gitLabAuthorizationWhere(actor, context.configuration, purpose),
  });
  if (!actor.valid()) throw new GitLabConnectionFailure("sign-in-required");
  if (row === null)
    return {
      revision: null,
      state: "missing",
      login: null,
      nativeUserId: null,
    };
  const expired =
    purpose === "setup"
      ? row.setupExpiresAt === null ||
        row.setupExpiresAt.getTime() <= Date.now() ||
        row.sessionDigest !== consentDigest(actor.sessionId)
      : row.accessTokenExpiresAt.getTime() <= Date.now() &&
        row.encryptedRefreshToken === null;
  return {
    revision: row.revision,
    login: row.login,
    nativeUserId: row.nativeUserId,
    state:
      expired || ["revoked", "reconnect-required"].includes(row.status)
        ? "reconnect-required"
        : row.status === "refreshing" || row.status === "in-use"
          ? "busy"
          : "connected",
  };
}

/** Claim a setup operation or a refresh before its first external request. */
export async function leaseGitLabConnection(
  context: GitLabConnectionContext,
  actor: GitLabConnectionActor,
  purpose: GitLabConnectionPurpose,
  requested?: GitLabResumeContext,
): Promise<GitLabConnectionLease | GitLabRefreshClaim> {
  return context.prisma.$transaction(async (tx) => {
    await lockGitLabActor(tx, actor);
    await lockConnectionUser(tx, actor.userId);
    const row = await lockGitLabAuthorization(
      tx,
      actor,
      context.configuration,
      purpose,
    );
    const now = await connectionDatabaseTime(tx);
    if (!actor.valid()) throw new GitLabConnectionFailure("sign-in-required");
    if (row === null || ["revoked", "reconnect-required"].includes(row.status))
      throw new GitLabConnectionFailure("reconnect-required");
    if (row.status !== "active")
      throw new GitLabConnectionFailure("connection-busy");
    if (purpose === "setup") {
      const resume = gitLabResume(requested, context.configuration, purpose);
      await assertSetupBinding(tx, context, actor, row, resume, now);
      if (row.accessTokenExpiresAt <= now)
        throw new GitLabConnectionFailure("setup-expired");
      const attemptId = randomUUID();
      await tx.gitLabUserAuthorization.update({
        where: { id: row.id },
        data: { status: "in-use", refreshAttemptId: attemptId, updatedAt: now },
      });
      const claimedAt = await assertGitLabActorDeadline(tx, actor);
      if (
        row.accessTokenExpiresAt <= claimedAt ||
        row.setupExpiresAt === null ||
        row.setupExpiresAt <= claimedAt
      )
        throw new GitLabConnectionFailure("setup-expired");
      return leaseFrom(row, context, attemptId, resume);
    }
    if (row.accessTokenExpiresAt.getTime() - now.getTime() <= 5_000) {
      if (row.encryptedRefreshToken === null || row.revision >= 2_147_483_645)
        throw new GitLabConnectionFailure("reconnect-required");
      const attemptId = randomUUID();
      await tx.gitLabUserAuthorization.update({
        where: { id: row.id },
        data: {
          status: "refreshing",
          refreshAttemptId: attemptId,
          refreshDeadline: new Date(
            now.getTime() + gitLabRefreshLifetimeMilliseconds,
          ),
          updatedAt: now,
        },
      });
      await assertGitLabActorDeadline(tx, actor);
      return {
        authorizationId: row.id,
        revision: row.revision,
        attemptId,
        nativeUserId: row.nativeUserId,
        refreshToken: decryptServerToken(
          row.encryptedRefreshToken,
          context.env,
        ),
      };
    }
    await assertGitLabActorDeadline(tx, actor);
    return leaseFrom(row, context, null, null);
  });
}

function leaseFrom(
  row: GitLabUserAuthorization,
  context: GitLabConnectionContext,
  attemptId: string | null,
  resume: GitLabResumeContext | null,
): GitLabConnectionLease {
  if (
    row.encryptedAccessToken === null ||
    (row.purpose !== "inventory" && row.purpose !== "setup")
  )
    throw new GitLabConnectionFailure("reconnect-required");
  return {
    authorizationId: row.id,
    revision: row.revision,
    attemptId,
    nativeUserId: row.nativeUserId,
    purpose: row.purpose,
    accessToken: decryptServerToken(row.encryptedAccessToken, context.env),
    accessTokenExpiresAt: new Date(row.accessTokenExpiresAt.getTime()),
    resume,
  };
}

async function assertSetupBinding(
  tx: Prisma.TransactionClient,
  context: GitLabConnectionContext,
  actor: GitLabConnectionActor,
  row: GitLabUserAuthorization,
  resume: GitLabResumeContext,
  now: Date,
): Promise<void> {
  const inventory = await tx.gitLabUserAuthorization.findUnique({
    where: gitLabAuthorizationWhere(actor, context.configuration, "inventory"),
  });
  if (
    row.sessionDigest !== consentDigest(actor.sessionId) ||
    row.setupExpiresAt === null ||
    row.setupExpiresAt <= now ||
    JSON.stringify(
      gitLabResume(row.setupContext, context.configuration, "setup"),
    ) !== JSON.stringify(resume)
  )
    throw new GitLabConnectionFailure("setup-expired");
  if (
    inventory === null ||
    inventory.status !== "active" ||
    inventory.revision !== row.inventoryRevision ||
    inventory.nativeUserId !== row.nativeUserId
  )
    throw new GitLabConnectionFailure("connection-changed");
}

/** The same check is used before provider dispatch and inside the final inventory commit. */
export async function assertGitLabLeaseInTransaction(
  tx: Prisma.TransactionClient,
  context: GitLabConnectionContext,
  actor: GitLabConnectionActor,
  lease: GitLabConnectionLease,
): Promise<void> {
  await lockGitLabActor(tx, actor);
  await lockConnectionUser(tx, actor.userId);
  const row = await lockGitLabAuthorization(
    tx,
    actor,
    context.configuration,
    lease.purpose,
  );
  const now = await connectionDatabaseTime(tx);
  if (
    row === null ||
    row.id !== lease.authorizationId ||
    row.revision !== lease.revision ||
    row.nativeUserId !== lease.nativeUserId ||
    row.accessTokenExpiresAt <= now ||
    row.accessTokenExpiresAt.getTime() !==
      lease.accessTokenExpiresAt.getTime() ||
    row.encryptedAccessToken === null ||
    (lease.purpose === "inventory"
      ? row.status !== "active" || lease.attemptId !== null
      : row.status !== "in-use" ||
        row.refreshAttemptId !== lease.attemptId ||
        lease.attemptId === null)
  )
    throw new GitLabConnectionFailure("connection-changed");
  if (lease.purpose === "setup") {
    if (lease.resume === null)
      throw new GitLabConnectionFailure("setup-expired");
    await assertSetupBinding(tx, context, actor, row, lease.resume, now);
  }
  const checkedAt = await assertGitLabActorDeadline(tx, actor);
  if (
    row.accessTokenExpiresAt <= checkedAt ||
    (lease.purpose === "setup" &&
      (row.setupExpiresAt === null || row.setupExpiresAt <= checkedAt))
  )
    throw new GitLabConnectionFailure("connection-changed");
}

export async function commitGitLabRefresh(
  context: GitLabConnectionContext,
  actor: GitLabConnectionActor,
  claim: GitLabRefreshClaim,
  grant: GitLabConnectionGrant,
): Promise<void> {
  validateGitLabGrant(grant, "inventory");
  if (grant.nativeUserId !== claim.nativeUserId || grant.refreshToken === null)
    throw new GitLabConnectionFailure("provider-invalid");
  await context.prisma.$transaction(async (tx) => {
    await lockGitLabActor(tx, actor);
    await lockConnectionUser(tx, actor.userId);
    const row = await lockGitLabAuthorization(
      tx,
      actor,
      context.configuration,
      "inventory",
    );
    const now = await connectionDatabaseTime(tx);
    if (
      row === null ||
      row.id !== claim.authorizationId ||
      row.revision !== claim.revision ||
      row.status !== "refreshing" ||
      row.refreshAttemptId !== claim.attemptId ||
      row.refreshDeadline === null ||
      row.refreshDeadline <= now ||
      row.nativeUserId !== claim.nativeUserId ||
      row.revision >= 2_147_483_645 ||
      grant.accessTokenExpiresAt <= now ||
      !actor.valid()
    )
      throw new GitLabConnectionFailure("connection-changed");
    await tx.gitLabUserAuthorization.update({
      where: { id: row.id },
      data: {
        status: "active",
        revision: { increment: 1 },
        refreshAttemptId: null,
        refreshDeadline: null,
        encryptedAccessToken: encryptServerToken(
          grant.accessToken,
          context.env,
        ),
        encryptedRefreshToken: encryptServerToken(
          grant.refreshToken,
          context.env,
        ),
        accessTokenExpiresAt: grant.accessTokenExpiresAt,
        grantedScopes: [...grant.scopes],
        login: grant.login,
        updatedAt: now,
      },
    });
    await eraseGitLabSetup(
      tx,
      actor.userId,
      context.configuration.providerInstance,
      context.configuration.clientId,
      now,
    );
    const committedAt = await assertGitLabActorDeadline(tx, actor);
    if (
      grant.accessTokenExpiresAt <= committedAt ||
      row.refreshDeadline <= committedAt
    )
      throw new GitLabConnectionFailure("connection-changed");
  });
}

/** An ambiguous consumed refresh is terminal for exactly its still-current generation. */
export async function failGitLabRefresh(
  context: GitLabConnectionContext,
  claim: GitLabRefreshClaim,
): Promise<void> {
  await context.prisma.gitLabUserAuthorization.updateMany({
    where: {
      id: claim.authorizationId,
      revision: claim.revision,
      status: "refreshing",
      refreshAttemptId: claim.attemptId,
    },
    data: {
      ...erasedCredentials,
      status: "reconnect-required",
      revision: { increment: 1 },
    },
  });
}

export async function finishGitLabSetup(
  context: GitLabConnectionContext,
  actor: GitLabConnectionActor,
  lease: GitLabConnectionLease,
): Promise<void> {
  if (lease.purpose !== "setup" || lease.attemptId === null) return;
  // Disposal is allowed after session expiry and cannot erase a newer reconnect.
  await context.prisma.gitLabUserAuthorization.updateMany({
    where: {
      id: lease.authorizationId,
      userId: actor.userId,
      revision: lease.revision,
      purpose: "setup",
      sessionDigest: consentDigest(actor.sessionId),
      status: "in-use",
      refreshAttemptId: lease.attemptId,
    },
    data: {
      ...erasedCredentials,
      status: "revoked",
      revision: { increment: 1 },
    },
  });
}

export async function disconnectGitLabConnection(
  context: GitLabConnectionContext,
  actor: GitLabConnectionActor,
  expectedRevision: number | null,
): Promise<void> {
  await context.prisma.$transaction(async (tx) => {
    await lockGitLabActor(tx, actor);
    await lockConnectionUser(tx, actor.userId);
    const row = await lockGitLabAuthorization(
      tx,
      actor,
      context.configuration,
      "inventory",
    );
    requireGitLabRevision(row, expectedRevision);
    const now = await connectionDatabaseTime(tx);
    if (row !== null)
      await tx.gitLabUserAuthorization.update({
        where: { id: row.id },
        data: {
          ...erasedCredentials,
          status: "revoked",
          revision: { increment: 1 },
          updatedAt: now,
        },
      });
    await eraseGitLabSetup(
      tx,
      actor.userId,
      context.configuration.providerInstance,
      context.configuration.clientId,
      now,
    );
    await tx.gitHubConnectionIntent.updateMany({
      where: {
        provider: "gitlab",
        userId: actor.userId,
        providerInstance: context.configuration.providerInstance,
        clientId: context.configuration.clientId,
        status: { in: ["pending", "claimed", "confirming"] },
      },
      data: {
        status: "cancelled",
        completedAt: now,
        encryptedVerifier: null,
        encryptedGrant: null,
      },
    });
    await assertGitLabActorDeadline(tx, actor);
  });
}

export async function abandonGitLabSetup(
  context: GitLabConnectionContext,
  actor: GitLabConnectionActor,
  expectedRevision: number | null,
): Promise<void> {
  await context.prisma.$transaction(async (tx) => {
    await lockGitLabActor(tx, actor);
    await lockConnectionUser(tx, actor.userId);
    const row = await lockGitLabAuthorization(
      tx,
      actor,
      context.configuration,
      "setup",
    );
    requireGitLabRevision(row, expectedRevision);
    if (row !== null && row.sessionDigest !== consentDigest(actor.sessionId))
      throw new GitLabConnectionFailure("setup-expired");
    await eraseGitLabSetup(
      tx,
      actor.userId,
      context.configuration.providerInstance,
      context.configuration.clientId,
      await connectionDatabaseTime(tx),
    );
    await assertGitLabActorDeadline(tx, actor);
  });
}

/** A late provider rejection can only erase the exact credential generation it observed. */
export async function invalidateGitLabLease(
  context: GitLabConnectionContext,
  lease: GitLabConnectionLease,
): Promise<void> {
  await context.prisma.gitLabUserAuthorization.updateMany({
    where: {
      id: lease.authorizationId,
      revision: lease.revision,
      status: lease.purpose === "setup" ? "in-use" : "active",
      refreshAttemptId: lease.attemptId,
    },
    data: {
      ...erasedCredentials,
      status: "reconnect-required",
      revision: { increment: 1 },
    },
  });
}
