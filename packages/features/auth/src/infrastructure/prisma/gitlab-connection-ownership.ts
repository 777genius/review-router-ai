import type { Prisma } from "@prisma/client";
import {
  GitLabConnectionFailure,
  type GitLabConnectionActor,
  type GitLabConnectionConfiguration,
} from "../../domain/gitlab-connection";
import { lockExternalIdentityOwner } from "./external-identity-owner";

/** Keep the existing global native-key quarantine until its separate namespace contract. */
export async function assertGitLabGrantOwner(
  tx: Prisma.TransactionClient,
  actor: GitLabConnectionActor,
  configuration: GitLabConnectionConfiguration,
  nativeUserId: string,
): Promise<void> {
  const identity = await tx.userExternalIdentity.findUnique({
    where: {
      provider_externalUserId: {
        provider: "gitlab",
        externalUserId: nativeUserId,
      },
    },
    select: { userId: true, providerInstance: true },
  });
  if (
    identity !== null &&
    (identity.userId !== actor.userId ||
      identity.providerInstance !== configuration.providerInstance)
  )
    throw new GitLabConnectionFailure("owner-conflict");
  const local = await tx.userExternalIdentity.findUnique({
    where: { userId_provider: { userId: actor.userId, provider: "gitlab" } },
    select: { externalUserId: true, providerInstance: true },
  });
  if (
    local !== null &&
    (local.externalUserId !== nativeUserId ||
      local.providerInstance !== configuration.providerInstance)
  )
    throw new GitLabConnectionFailure("owner-conflict");
  const other = await tx.gitLabUserAuthorization.findFirst({
    where: {
      providerInstance: configuration.providerInstance,
      nativeUserId,
      userId: { not: actor.userId },
    },
    select: { id: true },
  });
  if (other !== null) throw new GitLabConnectionFailure("owner-conflict");
}

/** Consent and legacy sign-in share the already-existing native-owner lock. */
export async function lockGitLabGrantOwner(
  tx: Prisma.TransactionClient,
  nativeUserId: string,
): Promise<void> {
  await lockExternalIdentityOwner(tx, "gitlab", nativeUserId);
}

/** A product token cannot silently enroll or transfer a native sign-in owner. */
export async function assertGitLabIdentityOwner(
  tx: Prisma.TransactionClient,
  providerInstance: string,
  nativeUserId: string,
  knownUserId: string | undefined,
): Promise<void> {
  const grant = await tx.gitLabUserAuthorization.findFirst({
    where: {
      providerInstance,
      nativeUserId,
      ...(knownUserId === undefined ? {} : { userId: { not: knownUserId } }),
    },
    select: { id: true },
  });
  if (grant !== null) throw new Error("external_identity_owner_conflict");
}
