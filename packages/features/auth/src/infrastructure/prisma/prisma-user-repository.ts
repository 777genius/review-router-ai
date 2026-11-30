import type { PrismaClient } from "@prisma/client";
import { assertGitLabIdentityOwner } from "./gitlab-connection-ownership";
import type { NativeIdentityLinkResult } from "../../domain/authenticated-principal";
import type { ExternalIdentity } from "../../domain/external-identity";
import {
  assertGitLabProviderInstance,
  normalizeGitLabProviderInstance,
} from "../../domain/gitlab-provider-instance";
import type { GitHubExternalIdentity } from "../../domain/github-external-identity";
import { gitHubIdentityToExternalIdentity } from "../../domain/github-external-identity";
import type { UserRepositoryPort } from "../../application/ports/user-repository-port";
import {
  assertGitHubIdentityOwner,
  lockExternalIdentityOwner,
} from "./external-identity-owner";

export class PrismaUserRepository implements UserRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  async upsertExternalIdentity(
    identity: ExternalIdentity,
  ): Promise<NativeIdentityLinkResult> {
    // Keep one immutable request across the lock wait and all persistence reads.
    const metadataSnapshot = {
      login: identity.login,
      primaryEmail: identity.primaryEmail ?? null,
      avatarUrl: identity.avatarUrl ?? null,
    };
    const snapshot: ExternalIdentity =
      identity.provider === "github"
        ? {
            ...metadataSnapshot,
            provider: "github",
            externalUserId: BigInt(identity.externalUserId).toString(),
          }
        : {
            ...metadataSnapshot,
            provider: "gitlab",
            externalUserId: identity.externalUserId,
            providerInstance: normalizeGitLabProviderInstance(
              identity.providerInstance,
            ),
          };
    const key = {
      provider: snapshot.provider,
      externalUserId: snapshot.externalUserId,
    };

    return this.prisma.$transaction(
      async (tx) => {
        // The identity may not exist yet. Serialize its creation, then reread
        // at ReadCommitted so a waiter observes the preceding owner's commit.
        await lockExternalIdentityOwner(tx, key.provider, key.externalUserId);
        const existingIdentity = await tx.userExternalIdentity.findUnique({
          where: { provider_externalUserId: key },
          select: {
            userId: true,
            providerInstance: snapshot.provider === "gitlab",
            user: { select: { githubUserId: true } },
          },
        });
        // The global key remains in this expansion. A known instance mismatch
        // cannot reuse its owner, and an unscoped legacy row needs attribution.
        if (snapshot.provider === "gitlab" && existingIdentity !== null) {
          assertGitLabProviderInstance(
            snapshot.providerInstance,
            existingIdentity.providerInstance,
          );
        }
        if (snapshot.provider === "gitlab") {
          await assertGitLabIdentityOwner(
            tx,
            snapshot.providerInstance,
            snapshot.externalUserId,
            existingIdentity?.userId,
          );
        }
        if (
          snapshot.provider === "github" &&
          existingIdentity?.user.githubUserId != null &&
          existingIdentity.user.githubUserId !== BigInt(snapshot.externalUserId)
        ) {
          throw new Error("external_identity_owner_conflict");
        }
        if (snapshot.provider === "github") {
          const knownUserId =
            existingIdentity?.userId ??
            (
              await tx.user.findUnique({
                where: { githubUserId: BigInt(snapshot.externalUserId) },
                select: { id: true },
              })
            )?.id;
          await assertGitHubIdentityOwner(
            tx,
            BigInt(snapshot.externalUserId),
            knownUserId,
          );
        }

        const user = existingIdentity
          ? await tx.user.update({
              where: { id: existingIdentity.userId },
              data: userSnapshotForIdentity(snapshot),
            })
          : snapshot.provider === "github"
            ? await tx.user.upsert({
                // Installation owner grants can create this User before login.
                // Their independent writer uses this same immutable unique key.
                where: { githubUserId: BigInt(snapshot.externalUserId) },
                update: userSnapshotForIdentity(snapshot),
                create: userSnapshotForIdentity(snapshot),
              })
            : await tx.user.create({ data: userSnapshotForIdentity(snapshot) });

        const metadata = {
          login: snapshot.login,
          primaryEmail: snapshot.primaryEmail ?? null,
          avatarUrl: snapshot.avatarUrl ?? null,
        };
        const persistedIdentity = await tx.userExternalIdentity.upsert({
          where: { provider_externalUserId: key },
          update: metadata,
          create: {
            ...key,
            ...metadata,
            userId: user.id,
            ...(snapshot.provider === "gitlab"
              ? { providerInstance: snapshot.providerInstance }
              : {}),
          },
          select: {
            user: true,
            providerInstance: snapshot.provider === "gitlab",
          },
        });
        // An external identity can never adopt a different User through retry
        // or metadata refresh, including a conflicting noncooperating writer.
        if (persistedIdentity.user.id !== user.id) {
          throw new Error("external_identity_owner_conflict");
        }
        if (snapshot.provider === "gitlab") {
          assertGitLabProviderInstance(
            snapshot.providerInstance,
            persistedIdentity.providerInstance,
          );
        }
        return principalFromIdentity(persistedIdentity.user, snapshot);
      },
      { isolationLevel: "ReadCommitted" },
    );
  }

  async upsertGitHubUser(
    identity: GitHubExternalIdentity,
  ): Promise<NativeIdentityLinkResult> {
    return this.upsertExternalIdentity(
      gitHubIdentityToExternalIdentity(identity),
    );
  }
}

function userSnapshotForIdentity(identity: ExternalIdentity) {
  if (identity.provider === "github") {
    return {
      githubUserId: BigInt(identity.externalUserId),
      githubLogin: identity.login,
      primaryEmail: identity.primaryEmail ?? null,
      avatarUrl: identity.avatarUrl ?? null,
    };
  }
  return {
    primaryEmail: identity.primaryEmail ?? null,
    avatarUrl: identity.avatarUrl ?? null,
  };
}

function principalFromIdentity(
  user: {
    readonly id: string;
    readonly githubUserId: bigint | null;
    readonly githubLogin: string | null;
    readonly primaryEmail: string | null;
    readonly avatarUrl: string | null;
  },
  identity: ExternalIdentity,
): NativeIdentityLinkResult {
  return {
    userId: user.id,
    provider: identity.provider,
    ...(identity.provider === "gitlab"
      ? { providerInstance: identity.providerInstance }
      : {}),
    externalUserId: identity.externalUserId,
    login: identity.login,
    githubUserId: user.githubUserId?.toString() ?? null,
    githubLogin: user.githubLogin,
    primaryEmail: user.primaryEmail,
    avatarUrl: identity.avatarUrl ?? user.avatarUrl,
  };
}
