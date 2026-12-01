import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";
import {
  assertGitHubIdentityOwner,
  lockExternalIdentityOwner,
} from "@reviewrouter/features-auth";
import type { Prisma, PrismaClient } from "@prisma/client";
import type {
  InstallationWorkspaceOwnerGrant,
  InstallationWorkspaceOwnerGrantPort,
} from "../../application/ports/installation-workspace-owner-grant-port";

export class PrismaInstallationWorkspaceOwnerGrant implements InstallationWorkspaceOwnerGrantPort {
  constructor(private readonly prisma: PrismaClient) {}

  async grantInstallationActorOwner(
    grant: InstallationWorkspaceOwnerGrant,
  ): Promise<void> {
    const snapshot = { ...grant };
    await this.prisma.$transaction(
      (tx) => this.grantInstallationActorOwnerInTransaction(tx, snapshot),
      { isolationLevel: "ReadCommitted" },
    );
  }

  /** The caller owns the transaction, including the installation mutation. */
  async grantInstallationActorOwnerInTransaction(
    tx: Prisma.TransactionClient,
    grant: InstallationWorkspaceOwnerGrant,
  ): Promise<void> {
    const snapshot = { ...grant };
    const githubUserId = BigInt(snapshot.githubUserId);
    const githubInstallationId = BigInt(snapshot.githubInstallationId);
    await acquireCurrentScopeGuards(tx, [
      { scope: "global", mode: "exclusive" },
    ]);
    const installation = await tx.gitHubInstallation.findUnique({
      where: {
        githubInstallationId,
      },
      select: {
        workspaceId: true,
      },
    });
    if (!installation) {
      throw new Error("installation_not_found_for_owner_grant");
    }

    // An installation sender cannot turn an SCM-only association into a second
    // native identity. Re-read after the shared lock, in the caller's transaction.
    await lockExternalIdentityOwner(tx, "github", githubUserId.toString());
    const retained = await tx.user.findUnique({
      where: { githubUserId },
      select: { id: true },
    });
    await assertGitHubIdentityOwner(tx, githubUserId, retained?.id);

    const user = await tx.user.upsert({
      where: { githubUserId },
      update: {
        githubLogin: snapshot.githubLogin,
        avatarUrl: snapshot.avatarUrl ?? null,
      },
      create: {
        githubUserId,
        githubLogin: snapshot.githubLogin,
        primaryEmail: null,
        avatarUrl: snapshot.avatarUrl ?? null,
      },
    });

    const existingByUser = await tx.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: installation.workspaceId,
          userId: user.id,
        },
      },
      select: { id: true },
    });
    // The explicit grant may enroll a first owner, but cannot widen any
    // existing stable membership or reconcile ambiguous legacy login rows.
    if (existingByUser) return;
    const existingByLogin = await tx.workspaceMember.findFirst({
      where: {
        workspaceId: installation.workspaceId,
        githubLogin: { equals: snapshot.githubLogin, mode: "insensitive" },
      },
      select: { id: true },
    });
    if (existingByLogin) {
      throw new Error("installation_owner_grant_identity_ambiguous");
    }

    await tx.workspaceMember.create({
      data: {
        workspaceId: installation.workspaceId,
        userId: user.id,
        githubLogin: snapshot.githubLogin,
        role: "owner",
      },
    });
  }
}
