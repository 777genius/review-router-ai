import type {
  GitLabConnectionIntent,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import {
  isGitLabConnectionTarget,
  type GitLabConnectionConfiguration,
} from "../../domain/gitlab-connection";
import {
  isNativeConsentSessionId,
  type ScmConsentActor,
} from "../../domain/scm-consent-actor";
import {
  assertGitHubConsentDeadline,
  lockGitHubConsentActor,
} from "./github-consent-central-session";
import {
  connectionDatabaseTime,
  consentDigest,
  lockConnectionUser,
  validateConnectionActor,
} from "./github-connection-records";

// The legacy GitHubConsentSessionFence is already written for every native
// and central product logout. Reuse that exact session fence and lock order.
export async function lockGitLabConsentSession(
  tx: Prisma.TransactionClient,
  actor: ScmConsentActor,
): Promise<Date | null> {
  try {
    validateConnectionActor(actor);
    return await lockGitHubConsentActor(tx, actor);
  } catch (error) {
    if (error instanceof Error && error.message === "sign-in-required") {
      throw new Error("gitlab_connection_requires_sign_in", { cause: error });
    }
    throw error;
  }
}

export async function lockGitLabConsentUser(
  tx: Prisma.TransactionClient,
  actor: ScmConsentActor,
): Promise<void> {
  await lockConnectionUser(tx, actor.userId);
  if (
    isNativeConsentSessionId(actor.sessionId) &&
    (await tx.centralAccountBinding.findFirst({
      where: { userId: actor.userId },
      select: { id: true },
    })) !== null
  ) {
    throw new Error("gitlab_connection_requires_sign_in");
  }
}

export async function lockGitLabActor(
  tx: Prisma.TransactionClient,
  actor: ScmConsentActor,
): Promise<Date | null> {
  const deadline = await lockGitLabConsentSession(tx, actor);
  await lockGitLabConsentUser(tx, actor);
  return deadline;
}

export async function checkedGitLabTime(
  tx: Prisma.TransactionClient,
  actor: ScmConsentActor,
  deadline: Date | null,
): Promise<Date> {
  const now = await connectionDatabaseTime(tx);
  try {
    assertGitHubConsentDeadline(actor, deadline, now);
  } catch {
    throw new Error("gitlab_connection_requires_sign_in");
  }
  return now;
}

export function validateGitLabConfiguration(
  configuration: GitLabConnectionConfiguration,
): void {
  const callback = new URL(configuration.callbackUrl);
  if (
    !isGitLabConnectionTarget(configuration) ||
    !/^[^\s]{1,256}$/u.test(configuration.clientId) ||
    configuration.callbackUrl.length > 2048 ||
    callback.username ||
    callback.password ||
    callback.search ||
    callback.hash ||
    (callback.protocol !== "https:" &&
      !(
        callback.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(callback.hostname)
      ))
  ) {
    throw new Error("gitlab_connection_unavailable");
  }
}

export function validateGitLabState(state: string): void {
  if (!/^[A-Za-z0-9_-]{43}$/u.test(state)) {
    throw new Error("gitlab_connection_intent_unavailable");
  }
}

export function validateGitLabRevision(revision: number | null): void {
  if (
    revision !== null &&
    (!Number.isSafeInteger(revision) ||
      revision < 0 ||
      revision > 2_147_483_645)
  ) {
    throw new Error("gitlab_connection_changed");
  }
}

export async function assertGitLabRevision(
  tx: Prisma.TransactionClient,
  userId: string,
  configuration: GitLabConnectionConfiguration,
  expectedRevision: number | null,
) {
  validateGitLabRevision(expectedRevision);
  const row = await tx.gitLabUserAuthorization.findUnique({
    where: {
      userId_sourceBaseUrl: {
        userId,
        sourceBaseUrl: configuration.sourceBaseUrl,
      },
    },
  });
  if ((row?.revision ?? null) !== expectedRevision) {
    throw new Error("gitlab_connection_changed");
  }
  return row;
}

export function intentMatches(
  intent: GitLabConnectionIntent | null,
  actor: ScmConsentActor,
  configuration: GitLabConnectionConfiguration,
  now: Date,
): intent is GitLabConnectionIntent {
  return (
    intent !== null &&
    intent.userId === actor.userId &&
    intent.sessionDigest === consentDigest(actor.sessionId) &&
    intent.sourceBaseUrl === configuration.sourceBaseUrl &&
    intent.clientId === configuration.clientId &&
    intent.instanceAppId === (configuration.instanceAppId ?? null) &&
    intent.callbackUrl === configuration.callbackUrl &&
    intent.expiresAt > now
  );
}

export async function cancelGitLabIntents(
  tx: Prisma.TransactionClient,
  where: Prisma.GitLabConnectionIntentWhereInput,
  now: Date,
): Promise<void> {
  await tx.gitLabConnectionIntent.updateMany({
    where: { ...where, status: { in: ["pending", "claimed"] } },
    data: {
      status: "cancelled",
      encryptedVerifier: null,
      completedAt: now,
    },
  });
}

/**
 * Which app this user's consent was started with, so the callback can build the
 * matching client. It grants nothing: the store's claim re-checks every field.
 */
export async function readGitLabConsentIntent(
  prisma: PrismaClient,
  input: { readonly state: string; readonly userId: string },
): Promise<{
  readonly sourceBaseUrl: string;
  readonly instanceAppId: string | null;
} | null> {
  validateGitLabState(input.state);
  return prisma.gitLabConnectionIntent.findFirst({
    where: { stateDigest: consentDigest(input.state), userId: input.userId },
    select: { sourceBaseUrl: true, instanceAppId: true },
  });
}
