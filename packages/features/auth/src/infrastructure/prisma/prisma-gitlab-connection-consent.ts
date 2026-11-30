import { Prisma } from "@prisma/client";
import {
  GitLabConnectionFailure,
  type GitLabConnectionActor,
  type GitLabConnectionGrant,
  type GitLabConnectionPurpose,
  type GitLabConsentClaim,
  type GitLabConsentConfirmation,
  type GitLabConsentStart,
  type GitLabResumeContext,
} from "../../domain/gitlab-connection";
import { decryptServerToken, encryptServerToken } from "../github/token-crypto";
import {
  connectionDatabaseTime,
  consentDigest,
  consentLifetimeMilliseconds,
  lockConnectionUser,
  lockConsentSession,
  maximumRecentConsents,
  validateConsentState,
} from "./github-connection-records";
import type { GitLabConnectionContext } from "./gitlab-connection-context";
import {
  assertGitLabActorDeadline,
  gitLabActorSnapshot,
  gitLabAuthorizationWhere,
  gitLabGrantFromJson,
  gitLabIntentApp,
  gitLabPurpose,
  gitLabResume,
  lockGitLabActor,
  lockGitLabAuthorization,
  lockGitLabIntent,
  requireGitLabRevision,
  validateGitLabGrant,
} from "./gitlab-connection-records";
import {
  assertGitLabGrantOwner,
  lockGitLabGrantOwner,
} from "./gitlab-connection-ownership";

export async function prepareGitLabConsent(
  context: GitLabConnectionContext,
  input: {
    readonly actor: GitLabConnectionActor;
    readonly purpose: GitLabConnectionPurpose;
    readonly expectedRevision: number | null;
    readonly resume: GitLabResumeContext;
    readonly start: GitLabConsentStart;
  },
): Promise<void> {
  const { actor, purpose, start } = input;
  const configuration = context.configuration;
  const resume = gitLabResume(input.resume, configuration, purpose);
  validateConsentState(start.state);
  if (!/^[A-Za-z0-9_-]{43,128}$/u.test(start.verifier))
    throw new GitLabConnectionFailure("connection-unavailable");
  await context.prisma.$transaction(async (tx) => {
    await lockGitLabActor(tx, actor);
    await lockConnectionUser(tx, actor.userId);
    const current = await lockGitLabAuthorization(
      tx,
      actor,
      configuration,
      purpose,
    );
    requireGitLabRevision(current, input.expectedRevision);
    const inventory =
      purpose === "setup"
        ? await lockGitLabAuthorization(tx, actor, configuration, "inventory")
        : null;
    if (
      purpose === "setup" &&
      (inventory === null || inventory.status !== "active")
    )
      throw new GitLabConnectionFailure("reconnect-required");
    const local = await tx.userExternalIdentity.findUnique({
      where: { userId_provider: { userId: actor.userId, provider: "gitlab" } },
      select: { providerInstance: true, externalUserId: true },
    });
    if (
      local !== null &&
      local.providerInstance !== configuration.providerInstance
    )
      throw new GitLabConnectionFailure("owner-conflict");
    const expectedNativeUserId =
      inventory?.nativeUserId ??
      current?.nativeUserId ??
      local?.externalUserId ??
      null;
    if (current !== null && expectedNativeUserId !== current.nativeUserId)
      throw new GitLabConnectionFailure("owner-conflict");
    const now = await connectionDatabaseTime(tx);
    const scope = {
      provider: "gitlab",
      userId: actor.userId,
      providerInstance: configuration.providerInstance,
      clientId: configuration.clientId,
    };
    const expired = await tx.gitHubConnectionIntent.findMany({
      where: { ...scope, expiresAt: { lte: now } },
      orderBy: [{ expiresAt: "asc" }, { stateDigest: "asc" }],
      take: maximumRecentConsents,
      select: { stateDigest: true },
    });
    await tx.gitHubConnectionIntent.deleteMany({
      where: { stateDigest: { in: expired.map((row) => row.stateDigest) } },
    });
    if (
      (await tx.gitHubConnectionIntent.count({
        where: { ...scope, expiresAt: { gt: now } },
      })) >= maximumRecentConsents
    )
      throw new GitLabConnectionFailure("connection-unavailable");
    await tx.gitHubConnectionIntent.updateMany({
      where: {
        ...scope,
        purpose: "gitlab-" + purpose,
        status: { in: ["pending", "claimed", "confirming"] },
      },
      data: {
        status: "cancelled",
        completedAt: now,
        encryptedVerifier: null,
        encryptedGrant: null,
      },
    });
    if (!actor.valid()) throw new GitLabConnectionFailure("sign-in-required");
    await tx.gitHubConnectionIntent.create({
      data: {
        ...scope,
        stateDigest: consentDigest(start.state),
        sessionDigest: consentDigest(actor.sessionId),
        appSlug: gitLabIntentApp,
        callbackUrl: configuration.callbackUrl,
        purpose: "gitlab-" + purpose,
        expectedRevision: input.expectedRevision,
        expectedNativeUserId,
        expectedInventoryRevision: inventory?.revision ?? null,
        actorSnapshot: gitLabActorSnapshot(actor),
        resumeContext: { ...resume, projectIds: [...resume.projectIds] },
        encryptedVerifier: encryptServerToken(start.verifier, context.env),
        status: "pending",
        createdAt: now,
        expiresAt: new Date(
          Math.min(
            now.getTime() + consentLifetimeMilliseconds,
            actor.sessionExpiresAt.getTime(),
          ),
        ),
      },
    });
    await assertGitLabActorDeadline(tx, actor);
  });
}

export async function claimGitLabConsent(
  context: GitLabConnectionContext,
  actor: GitLabConnectionActor,
  state: string,
): Promise<GitLabConsentClaim> {
  return context.prisma.$transaction(async (tx) => {
    await lockGitLabActor(tx, actor);
    await lockConnectionUser(tx, actor.userId);
    const intent = await lockGitLabIntent(
      tx,
      actor,
      context.configuration,
      state,
      "pending",
    );
    const purpose = gitLabPurpose(intent.purpose);
    const current = await lockGitLabAuthorization(
      tx,
      actor,
      context.configuration,
      purpose,
    );
    requireGitLabRevision(current, intent.expectedRevision);
    const now = await connectionDatabaseTime(tx);
    if (
      !actor.valid() ||
      intent.expiresAt <= now ||
      intent.encryptedVerifier === null
    )
      throw new GitLabConnectionFailure("intent-unavailable");
    const verifier = decryptServerToken(intent.encryptedVerifier, context.env);
    await tx.gitHubConnectionIntent.update({
      where: { stateDigest: intent.stateDigest },
      data: { status: "claimed", claimedAt: now, encryptedVerifier: null },
    });
    if (intent.expiresAt <= (await assertGitLabActorDeadline(tx, actor)))
      throw new GitLabConnectionFailure("intent-unavailable");
    return {
      stateDigest: intent.stateDigest,
      actor,
      configuration: context.configuration,
      purpose,
      expectedRevision: intent.expectedRevision,
      verifier,
      expiresAt: intent.expiresAt,
      resume: gitLabResume(
        intent.resumeContext,
        context.configuration,
        purpose,
      ),
    };
  });
}

/** Code exchange has already been consumed. Confirmation is a separate local one-use commit. */
export async function stageGitLabConsent(
  context: GitLabConnectionContext,
  claim: GitLabConsentClaim,
  value: GitLabConnectionGrant,
): Promise<void> {
  validateGitLabGrant(value, claim.purpose);
  const grant = {
    ...value,
    scopes: [...value.scopes],
    refreshToken: claim.purpose === "setup" ? null : value.refreshToken,
  };
  await context.prisma.$transaction(async (tx) => {
    await lockGitLabActor(tx, claim.actor);
    await lockGitLabGrantOwner(tx, grant.nativeUserId);
    await lockConnectionUser(tx, claim.actor.userId);
    const intent = await lockGitLabIntent(
      tx,
      claim.actor,
      context.configuration,
      claim.stateDigest,
      "claimed",
      true,
    );
    const current = await lockGitLabAuthorization(
      tx,
      claim.actor,
      context.configuration,
      claim.purpose,
    );
    requireGitLabRevision(current, intent.expectedRevision);
    await assertGitLabGrantOwner(
      tx,
      claim.actor,
      context.configuration,
      grant.nativeUserId,
    );
    if (
      intent.purpose !== "gitlab-" + claim.purpose ||
      (intent.expectedNativeUserId !== null &&
        intent.expectedNativeUserId !== grant.nativeUserId)
    )
      throw new GitLabConnectionFailure("owner-conflict");
    const now = await connectionDatabaseTime(tx);
    if (
      !claim.actor.valid() ||
      intent.expiresAt <= now ||
      grant.accessTokenExpiresAt <= now
    )
      throw new GitLabConnectionFailure("intent-unavailable");
    await tx.gitHubConnectionIntent.update({
      where: { stateDigest: intent.stateDigest },
      data: {
        status: "confirming",
        encryptedGrant: encryptServerToken(JSON.stringify(grant), context.env),
      },
    });
    const committedAt = await assertGitLabActorDeadline(tx, claim.actor);
    if (
      intent.expiresAt <= committedAt ||
      grant.accessTokenExpiresAt <= committedAt
    )
      throw new GitLabConnectionFailure("intent-unavailable");
  });
}

export async function readGitLabConfirmation(
  context: GitLabConnectionContext,
  actor: GitLabConnectionActor,
  state: string,
): Promise<GitLabConsentConfirmation> {
  return context.prisma.$transaction(async (tx) => {
    await lockGitLabActor(tx, actor);
    await lockConnectionUser(tx, actor.userId);
    const intent = await lockGitLabIntent(
      tx,
      actor,
      context.configuration,
      state,
      "confirming",
    );
    const now = await connectionDatabaseTime(tx);
    if (intent.expiresAt <= now || intent.encryptedGrant === null)
      throw new GitLabConnectionFailure("intent-unavailable");
    const purpose = gitLabPurpose(intent.purpose);
    const grant = gitLabGrantFromJson(
      decryptServerToken(intent.encryptedGrant, context.env),
      purpose,
    );
    if (intent.expiresAt <= (await assertGitLabActorDeadline(tx, actor)))
      throw new GitLabConnectionFailure("intent-unavailable");
    return {
      nativeUserId: grant.nativeUserId,
      login: grant.login,
      purpose,
      scopes: [...grant.scopes],
      expiresAt: intent.expiresAt,
      resume: gitLabResume(
        intent.resumeContext,
        context.configuration,
        purpose,
      ),
    };
  });
}

export async function confirmGitLabConsent(
  context: GitLabConnectionContext,
  actor: GitLabConnectionActor,
  state: string,
): Promise<GitLabResumeContext> {
  validateConsentState(state);
  // The read selects only the lock key; the authenticated transaction rereads all candidate bytes.
  const candidate = await context.prisma.gitHubConnectionIntent.findUnique({
    where: { stateDigest: consentDigest(state) },
    select: { encryptedGrant: true, purpose: true },
  });
  if (candidate?.encryptedGrant == null)
    throw new GitLabConnectionFailure("intent-unavailable");
  const nativeUserId = gitLabGrantFromJson(
    decryptServerToken(candidate.encryptedGrant, context.env),
    gitLabPurpose(candidate.purpose),
  ).nativeUserId;
  try {
    return await context.prisma.$transaction(async (tx) => {
      await lockGitLabActor(tx, actor);
      await lockGitLabGrantOwner(tx, nativeUserId);
      await lockConnectionUser(tx, actor.userId);
      const intent = await lockGitLabIntent(
        tx,
        actor,
        context.configuration,
        state,
        "confirming",
      );
      const purpose = gitLabPurpose(intent.purpose);
      if (intent.encryptedGrant === null)
        throw new GitLabConnectionFailure("intent-unavailable");
      const grant = gitLabGrantFromJson(
        decryptServerToken(intent.encryptedGrant, context.env),
        purpose,
      );
      if (
        grant.nativeUserId !== nativeUserId ||
        (intent.expectedNativeUserId !== null &&
          grant.nativeUserId !== intent.expectedNativeUserId)
      )
        throw new GitLabConnectionFailure("owner-conflict");
      await assertGitLabGrantOwner(
        tx,
        actor,
        context.configuration,
        nativeUserId,
      );
      const current = await lockGitLabAuthorization(
        tx,
        actor,
        context.configuration,
        purpose,
      );
      requireGitLabRevision(current, intent.expectedRevision);
      if (current !== null && current.revision >= 2_147_483_645)
        throw new GitLabConnectionFailure("connection-changed");
      if (purpose === "setup") {
        const inventory = await lockGitLabAuthorization(
          tx,
          actor,
          context.configuration,
          "inventory",
        );
        if (
          inventory === null ||
          inventory.status !== "active" ||
          inventory.revision !== intent.expectedInventoryRevision ||
          inventory.nativeUserId !== nativeUserId
        )
          throw new GitLabConnectionFailure("connection-changed");
      }
      const resume = gitLabResume(
        intent.resumeContext,
        context.configuration,
        purpose,
      );
      const now = await connectionDatabaseTime(tx);
      if (intent.expiresAt <= now || grant.accessTokenExpiresAt <= now)
        throw new GitLabConnectionFailure("intent-unavailable");
      const data = {
        nativeUserId,
        login: grant.login,
        grantedScopes: [...grant.scopes],
        status: "active",
        encryptedAccessToken: encryptServerToken(
          grant.accessToken,
          context.env,
        ),
        encryptedRefreshToken:
          purpose === "inventory" && grant.refreshToken !== null
            ? encryptServerToken(grant.refreshToken, context.env)
            : null,
        accessTokenExpiresAt: grant.accessTokenExpiresAt,
        inventoryRevision: intent.expectedInventoryRevision,
        sessionDigest:
          purpose === "setup" ? consentDigest(actor.sessionId) : null,
        setupContext:
          purpose === "setup"
            ? { ...resume, projectIds: [...resume.projectIds] }
            : Prisma.DbNull,
        setupExpiresAt: purpose === "setup" ? intent.expiresAt : null,
        refreshAttemptId: null,
        refreshDeadline: null,
        consentedAt: intent.createdAt,
        updatedAt: now,
      };
      if (current === null)
        await tx.gitLabUserAuthorization.create({
          data: {
            ...data,
            userId: actor.userId,
            providerInstance: context.configuration.providerInstance,
            clientId: context.configuration.clientId,
            purpose,
            createdAt: now,
          },
        });
      else
        await tx.gitLabUserAuthorization.update({
          where: { id: current.id },
          data: { ...data, revision: { increment: 1 } },
        });
      if (purpose === "inventory")
        await eraseGitLabSetup(
          tx,
          actor.userId,
          context.configuration.providerInstance,
          context.configuration.clientId,
          now,
        );
      const completedAt = await connectionDatabaseTime(tx);
      if (
        !actor.valid() ||
        intent.expiresAt <= completedAt ||
        grant.accessTokenExpiresAt <= completedAt ||
        actor.sessionExpiresAt <= completedAt
      )
        throw new GitLabConnectionFailure("intent-unavailable");
      await tx.gitHubConnectionIntent.update({
        where: { stateDigest: intent.stateDigest },
        data: { status: "completed", completedAt, encryptedGrant: null },
      });
      const committedAt = await assertGitLabActorDeadline(tx, actor);
      if (
        intent.expiresAt <= committedAt ||
        grant.accessTokenExpiresAt <= committedAt
      )
        throw new GitLabConnectionFailure("intent-unavailable");
      return resume;
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      throw new GitLabConnectionFailure("owner-conflict");
    throw error;
  }
}

export async function cancelGitLabConsent(
  context: GitLabConnectionContext,
  actor: GitLabConnectionActor,
  state: string,
): Promise<void> {
  validateConsentState(state);
  await context.prisma.$transaction(async (tx) => {
    await lockConsentSession(tx, consentDigest(actor.sessionId));
    const now = await connectionDatabaseTime(tx);
    await tx.gitHubConnectionIntent.updateMany({
      where: {
        stateDigest: consentDigest(state),
        provider: "gitlab",
        userId: actor.userId,
        sessionDigest: consentDigest(actor.sessionId),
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
  });
}

export async function eraseGitLabSetup(
  tx: Prisma.TransactionClient,
  userId: string,
  providerInstance: string,
  clientId: string,
  now: Date,
): Promise<void> {
  await tx.gitLabUserAuthorization.updateMany({
    where: {
      userId,
      providerInstance,
      clientId,
      purpose: "setup",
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
  await tx.gitHubConnectionIntent.updateMany({
    where: {
      provider: "gitlab",
      userId,
      providerInstance,
      clientId,
      purpose: "gitlab-setup",
      status: { in: ["pending", "claimed", "confirming"] },
    },
    data: {
      status: "cancelled",
      completedAt: now,
      encryptedVerifier: null,
      encryptedGrant: null,
    },
  });
}

/** A bounded local continuation contains no credential and cannot consume another code. */
export async function readGitLabResume(
  context: GitLabConnectionContext,
  actor: GitLabConnectionActor,
  state: string,
): Promise<GitLabResumeContext> {
  validateConsentState(state);
  return context.prisma.$transaction(async (tx) => {
    await lockGitLabActor(tx, actor);
    const row = await tx.gitHubConnectionIntent.findUnique({
      where: { stateDigest: consentDigest(state) },
    });
    const now = await connectionDatabaseTime(tx);
    if (
      row === null ||
      row.provider !== "gitlab" ||
      row.userId !== actor.userId ||
      row.sessionDigest !== consentDigest(actor.sessionId) ||
      row.actorSnapshot !== gitLabActorSnapshot(actor) ||
      row.providerInstance !== context.configuration.providerInstance ||
      row.clientId !== context.configuration.clientId ||
      row.expiresAt <= now ||
      !["completed", "cancelled"].includes(row.status)
    )
      throw new GitLabConnectionFailure("intent-unavailable");
    const completedAt = await assertGitLabActorDeadline(tx, actor);
    if (row.expiresAt <= completedAt)
      throw new GitLabConnectionFailure("intent-unavailable");
    return gitLabResume(
      row.resumeContext,
      context.configuration,
      gitLabPurpose(row.purpose),
    );
  });
}
