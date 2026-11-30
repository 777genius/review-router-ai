import type {
  CentralLifecycleFloor,
  GitHubConnectionIntent,
  GitLabUserAuthorization,
  Prisma,
} from "@prisma/client";
import {
  GitLabConnectionFailure,
  type GitLabConnectionActor,
  type GitLabConnectionConfiguration,
  type GitLabConnectionGrant,
  type GitLabConnectionPurpose,
} from "../../domain/gitlab-connection";
import { validateGitLabGrant } from "../../domain/gitlab-connection-policy";
export {
  validateGitLabConfiguration,
  gitLabResume,
  validateGitLabGrant,
} from "../../domain/gitlab-connection-policy";
import {
  assertConsentSessionOpen,
  connectionDatabaseTime,
  consentDigest,
  validateConnectionRevision,
  validateConsentState,
} from "./github-connection-records";
import {
  accountWhere,
  lockAccount,
  type SessionRecord,
} from "./central-session-records";

export const gitLabIntentApp = "gitlab-product-oauth";
export const gitLabRefreshLifetimeMilliseconds = 30_000;

export function gitLabActorSnapshot(actor: GitLabConnectionActor): string {
  return consentDigest(
    JSON.stringify([
      actor.userId,
      actor.sessionId,
      actor.centralBinding?.bindingId ?? null,
      actor.centralBinding?.bindingRevision ?? null,
      actor.centralBinding?.accountRevision ?? null,
      actor.centralBinding?.securityEpoch ?? null,
      actor.centralBinding?.attachmentGeneration ?? null,
      actor.nativeIdentity?.provider ?? null,
      actor.nativeIdentity?.instance ?? null,
      actor.nativeIdentity?.externalUserId ?? null,
    ]),
  );
}

export function gitLabPurpose(value: string): GitLabConnectionPurpose {
  if (value === "gitlab-inventory") return "inventory";
  if (value === "gitlab-setup") return "setup";
  throw new GitLabConnectionFailure("intent-unavailable");
}

export function gitLabGrantFromJson(
  value: string,
  purpose: GitLabConnectionPurpose,
): GitLabConnectionGrant {
  const parsed: unknown = JSON.parse(value);
  if (
    parsed === null ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    !("nativeUserId" in parsed) ||
    typeof parsed.nativeUserId !== "string" ||
    !("login" in parsed) ||
    typeof parsed.login !== "string" ||
    !("scopes" in parsed) ||
    !Array.isArray(parsed.scopes) ||
    parsed.scopes.some((v: unknown) => typeof v !== "string") ||
    !("accessToken" in parsed) ||
    typeof parsed.accessToken !== "string" ||
    !("refreshToken" in parsed) ||
    (parsed.refreshToken !== null && typeof parsed.refreshToken !== "string") ||
    !("accessTokenExpiresAt" in parsed) ||
    typeof parsed.accessTokenExpiresAt !== "string"
  )
    throw new GitLabConnectionFailure("provider-invalid");
  const scopes: string[] = [];
  const candidates: readonly unknown[] = parsed.scopes;
  for (const scope of candidates) {
    if (typeof scope !== "string")
      throw new GitLabConnectionFailure("provider-invalid");
    scopes.push(scope);
  }
  const grant: GitLabConnectionGrant = {
    nativeUserId: parsed.nativeUserId,
    login: parsed.login,
    scopes,
    accessToken: parsed.accessToken,
    refreshToken: purpose === "setup" ? null : parsed.refreshToken,
    accessTokenExpiresAt: new Date(parsed.accessTokenExpiresAt),
  };
  validateGitLabGrant(grant, purpose);
  return grant;
}

/**
 * Additional local denial only. The selected PrismaCentralSessionStore already
 * checks its construction-owned consumer before returning the live principal;
 * callers re-read that same owner after waits. This helper neither admits a
 * consumer nor reconstructs an authority proof from SQL.
 */
function localGenerationStillAllowed(
  floor: CentralLifecycleFloor,
  row: SessionRecord,
): boolean {
  return (
    floor.eligibility === "active" &&
    floor.appliedAccountRevision === floor.accountRevision &&
    row.binding.observedAccountRevision === floor.accountRevision &&
    row.binding.observedSecurityEpoch === floor.securityEpoch &&
    row.binding.observedAttachmentGeneration === floor.attachmentGeneration &&
    row.issuedAccountRevision <= floor.accountRevision &&
    row.issuedSecurityEpoch === floor.securityEpoch &&
    row.issuedAttachmentGeneration === floor.attachmentGeneration &&
    (floor.authenticationCutoff === null ||
      row.authenticatedAt > floor.authenticationCutoff) &&
    (floor.reattachmentCutoff === null ||
      row.authenticatedAt > floor.reattachmentCutoff)
  );
}

/** Check the captured live proof after the final SQL await, immediately before commit. */
export async function assertGitLabActorDeadline(
  tx: Prisma.TransactionClient,
  actor: GitLabConnectionActor,
): Promise<Date> {
  const now = await connectionDatabaseTime(tx);
  if (!actor.valid() || actor.sessionExpiresAt <= now)
    throw new GitLabConnectionFailure("sign-in-required");
  return now;
}

/** SQL is an additional denial fence after a live principal read, never a proof source. */
export async function lockGitLabActor(
  tx: Prisma.TransactionClient,
  actor: GitLabConnectionActor,
): Promise<Date> {
  // Central session IDs are opaque Prisma IDs; native generations remain UUIDv4.
  if (
    !actor.valid() ||
    !actor.userId ||
    actor.userId.length > 256 ||
    !actor.sessionId ||
    actor.sessionId.length > 256 ||
    actor.sessionId !== actor.sessionId.trim() ||
    actor.sessionId.includes("\0") ||
    (actor.centralBinding === null &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
        actor.sessionId,
      )) ||
    !Number.isSafeInteger(actor.sessionExpiresAt.getTime())
  )
    throw new GitLabConnectionFailure("sign-in-required");
  if (actor.centralBinding !== null) {
    const initial = await tx.authSession.findUnique({
      where: { id: actor.sessionId },
      include: { binding: true },
    });
    if (initial === null) throw new GitLabConnectionFailure("sign-in-required");
    await lockAccount(tx, initial.binding);
  }
  await assertConsentSessionOpen(tx, consentDigest(actor.sessionId));
  const now = await connectionDatabaseTime(tx);
  if (!actor.valid() || actor.sessionExpiresAt <= now)
    throw new GitLabConnectionFailure("sign-in-required");
  if (actor.centralBinding !== null) {
    const row = await tx.authSession.findUnique({
      where: { id: actor.sessionId },
      include: { binding: { include: { user: true } } },
    });
    if (row === null) throw new GitLabConnectionFailure("sign-in-required");
    const floor = await tx.centralLifecycleFloor.findUnique({
      where: accountWhere(row.binding),
    });
    const closed = await tx.centralClosedAccountFence.findUnique({
      where: accountWhere(row.binding),
    });
    const expected = actor.centralBinding;
    if (
      row.userId !== actor.userId ||
      row.bindingId !== expected.bindingId ||
      row.issuedBindingRevision.toString() !== expected.bindingRevision ||
      row.issuedAccountRevision.toString() !== expected.accountRevision ||
      row.issuedSecurityEpoch.toString() !== expected.securityEpoch ||
      row.issuedAttachmentGeneration.toString() !==
        expected.attachmentGeneration ||
      row.binding.bindingRevision !== row.issuedBindingRevision ||
      row.revokedAt !== null ||
      row.binding.closedAt !== null ||
      closed !== null ||
      row.expiresAt <= now ||
      row.sessionDeadline <= now ||
      floor === null ||
      !localGenerationStillAllowed(floor, row)
    )
      throw new GitLabConnectionFailure("sign-in-required");
  }
  return assertGitLabActorDeadline(tx, actor);
}

export function gitLabAuthorizationWhere(
  actor: GitLabConnectionActor,
  configuration: GitLabConnectionConfiguration,
  purpose: GitLabConnectionPurpose,
) {
  return {
    userId_providerInstance_clientId_purpose: {
      userId: actor.userId,
      providerInstance: configuration.providerInstance,
      clientId: configuration.clientId,
      purpose,
    },
  };
}

export async function lockGitLabAuthorization(
  tx: Prisma.TransactionClient,
  actor: GitLabConnectionActor,
  configuration: GitLabConnectionConfiguration,
  purpose: GitLabConnectionPurpose,
): Promise<GitLabUserAuthorization | null> {
  await tx.$queryRaw`SELECT id FROM "GitLabUserAuthorization"
    WHERE "userId" = ${actor.userId} AND "providerInstance" = ${configuration.providerInstance}
      AND "clientId" = ${configuration.clientId} AND purpose = ${purpose} FOR UPDATE`;
  return tx.gitLabUserAuthorization.findUnique({
    where: gitLabAuthorizationWhere(actor, configuration, purpose),
  });
}

export async function lockGitLabIntent(
  tx: Prisma.TransactionClient,
  actor: GitLabConnectionActor,
  configuration: GitLabConnectionConfiguration,
  state: string,
  status: "pending" | "claimed" | "confirming",
  digest = false,
): Promise<GitHubConnectionIntent> {
  if (digest ? !/^[0-9a-f]{64}$/u.test(state) : false)
    throw new GitLabConnectionFailure("intent-unavailable");
  if (!digest) validateConsentState(state);
  const stateDigest = digest ? state : consentDigest(state);
  await tx.$queryRaw`SELECT "stateDigest" FROM "GitHubConnectionIntent" WHERE "stateDigest" = ${stateDigest} FOR UPDATE`;
  const row = await tx.gitHubConnectionIntent.findUnique({
    where: { stateDigest },
  });
  if (
    row === null ||
    row.provider !== "gitlab" ||
    row.status !== status ||
    row.userId !== actor.userId ||
    row.sessionDigest !== consentDigest(actor.sessionId) ||
    row.actorSnapshot !== gitLabActorSnapshot(actor) ||
    row.providerInstance !== configuration.providerInstance ||
    row.clientId !== configuration.clientId ||
    row.callbackUrl !== configuration.callbackUrl ||
    row.appSlug !== gitLabIntentApp
  )
    throw new GitLabConnectionFailure("intent-unavailable");
  validateConnectionRevision(row.expectedRevision);
  gitLabPurpose(row.purpose);
  return row;
}

export function requireGitLabRevision(
  row: GitLabUserAuthorization | null,
  revision: number | null,
): void {
  validateConnectionRevision(revision);
  if ((row?.revision ?? null) !== revision)
    throw new GitLabConnectionFailure("connection-changed");
}
