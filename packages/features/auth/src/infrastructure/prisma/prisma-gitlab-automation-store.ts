import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { decryptServerToken, encryptServerToken } from "../github/token-crypto";
import { lockExternalIdentityOwner } from "./external-identity-owner";
import {
  connectionDatabaseTime,
  lockConnectionUser,
} from "./github-connection-records";
import { validateGitLabConfiguration } from "./gitlab-connection-records";
import { PrismaGitLabConnectionStore } from "./prisma-gitlab-connection-store";
import {
  validateGitLabDiscoveryGrant,
  type GitLabConnectionConfiguration,
  type GitLabConnectionLease,
  type GitLabDiscoveryGrant,
  type GitLabRefreshClaim,
} from "../../domain/gitlab-connection";

/** A durable selected-project authority, never a browser session or a token. */
export type GitLabAutomationIdentity = {
  readonly requestId: string;
  readonly workspaceId: string;
  readonly repositoryConnectionId: string;
  readonly scmRepositoryIdentityId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly authorizationId: string;
  readonly externalUserId: string;
  readonly purpose: "active" | "cleanup";
  readonly intentState: string;
  readonly intentVersion: bigint;
};

/** An authenticated project event can precede its first review intent. */
export type GitLabAutomationProjectIdentity = Pick<
  GitLabAutomationIdentity,
  | "workspaceId"
  | "repositoryConnectionId"
  | "scmRepositoryIdentityId"
  | "projectId"
  | "userId"
  | "authorizationId"
  | "externalUserId"
> & { readonly purpose: "ingress" | "inventory" };

type AutomationScope =
  | GitLabAutomationIdentity
  | GitLabAutomationProjectIdentity;

/** Background access to the existing rotating OAuth grant. Every transaction
 * rechecks the specific selected project and the owner's workspace authority. */
export class PrismaGitLabAutomationStore {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: Readonly<
      Record<string, string | undefined>
    > = process.env,
  ) {}

  async lease(
    identity: AutomationScope,
    configuration: GitLabConnectionConfiguration,
  ): Promise<GitLabConnectionLease | GitLabRefreshClaim> {
    validateGitLabConfiguration(configuration);
    const result = await this.prisma.$transaction(async (tx) => {
      const row = await this.lockScope(tx, identity, configuration);
      const now = await connectionDatabaseTime(tx);
      if (row.status === "refreshing") {
        if (row.refreshDeadline && row.refreshDeadline > now)
          throw new Error("gitlab_connection_busy");
        // A rotating token may already have been consumed. Never replay it.
        await tx.gitLabUserAuthorization.update({
          where: { id: row.id },
          data: {
            status: "reconnect-required",
            encryptedAccessToken: null,
            encryptedRefreshToken: null,
            refreshAttemptId: null,
            refreshDeadline: null,
            updatedAt: now,
          },
        });
        await suspendProjects(tx, row.id);
        return null;
      }
      if (
        row.status !== "active" ||
        row.scope !== "api" ||
        !row.encryptedAccessToken ||
        !row.encryptedRefreshToken
      )
        return null;
      if (row.accessTokenExpiresAt.getTime() > now.getTime() + 30_000) {
        return {
          kind: "ready" as const,
          userId: row.userId,
          scope: "api" as const,
          authorizationId: row.id,
          revision: row.revision,
          externalUserId: row.externalUserId,
          accessToken: decryptServerToken(row.encryptedAccessToken, this.env),
          accessTokenExpiresAt: row.accessTokenExpiresAt,
        };
      }
      if (row.revision > 2_147_483_645) return null;
      const refreshToken = decryptServerToken(
        row.encryptedRefreshToken,
        this.env,
      );
      const attemptId = randomUUID();
      await tx.gitLabUserAuthorization.update({
        where: { id: row.id },
        data: {
          status: "refreshing",
          refreshAttemptId: attemptId,
          refreshDeadline: new Date(now.getTime() + 60_000),
          updatedAt: now,
        },
      });
      return {
        kind: "refresh" as const,
        scope: "api" as const,
        authorizationId: row.id,
        revision: row.revision,
        externalUserId: row.externalUserId,
        attemptId,
        refreshToken,
      };
    });
    if (!result) throw new Error("gitlab_connection_reconnect_required");
    return result;
  }

  async commitRefresh(
    identity: AutomationScope,
    configuration: GitLabConnectionConfiguration,
    claim: GitLabRefreshClaim,
    grant: GitLabDiscoveryGrant,
  ): Promise<void> {
    validateGitLabConfiguration(configuration);
    validateGitLabDiscoveryGrant(grant, configuration, new Date());
    const encryptedAccessToken = encryptServerToken(
      grant.accessToken,
      this.env,
    );
    const encryptedRefreshToken = encryptServerToken(
      grant.refreshToken,
      this.env,
    );
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockScope(tx, identity, configuration);
      const now = await connectionDatabaseTime(tx);
      if (
        row.status !== "refreshing" ||
        row.id !== claim.authorizationId ||
        row.revision !== claim.revision ||
        row.revision > 2_147_483_645 ||
        row.externalUserId !== claim.externalUserId ||
        row.refreshAttemptId !== claim.attemptId ||
        !row.refreshDeadline ||
        row.refreshDeadline <= now ||
        row.scope !== "api" ||
        claim.scope !== "api" ||
        grant.scope !== "api" ||
        grant.externalUserId !== row.externalUserId
      )
        throw new Error("gitlab_connection_changed");
      validateGitLabDiscoveryGrant(grant, configuration, now);
      await tx.gitLabUserAuthorization.update({
        where: { id: row.id },
        data: {
          status: "active",
          revision: { increment: 1 },
          login: grant.login,
          encryptedAccessToken,
          encryptedRefreshToken,
          accessTokenExpiresAt: grant.accessTokenExpiresAt,
          refreshAttemptId: null,
          refreshDeadline: null,
          updatedAt: now,
        },
      });
      if (grant.accessTokenExpiresAt <= (await connectionDatabaseTime(tx)))
        throw new Error("gitlab_connection_reconnect_required");
    });
  }

  async failRefresh(claim: GitLabRefreshClaim): Promise<void> {
    await new PrismaGitLabConnectionStore(this.prisma, this.env).failRefresh(
      claim,
    );
  }

  async assertLease(
    identity: AutomationScope,
    configuration: GitLabConnectionConfiguration,
    lease: GitLabConnectionLease,
  ): Promise<void> {
    validateGitLabConfiguration(configuration);
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockScope(tx, identity, configuration);
      const now = await connectionDatabaseTime(tx);
      if (
        row.status !== "active" ||
        row.scope !== "api" ||
        lease.scope !== "api" ||
        !row.encryptedAccessToken ||
        row.id !== lease.authorizationId ||
        row.userId !== lease.userId ||
        row.externalUserId !== lease.externalUserId ||
        row.revision !== lease.revision ||
        row.accessTokenExpiresAt.getTime() !==
          lease.accessTokenExpiresAt.getTime() ||
        row.accessTokenExpiresAt <= now
      )
        throw new Error("gitlab_connection_changed");
    });
  }

  private async lockScope(
    tx: Prisma.TransactionClient,
    identity: AutomationScope,
    configuration: GitLabConnectionConfiguration,
  ) {
    if (
      !/^[1-9][0-9]{0,15}$/u.test(identity.projectId) ||
      !/^[1-9][0-9]{0,19}$/u.test(identity.externalUserId)
    )
      throw new Error("gitlab_automation_scope_invalid");
    await lockExternalIdentityOwner(tx, "gitlab", identity.externalUserId);
    await lockConnectionUser(tx, identity.userId);
    const rows =
      identity.purpose === "ingress" || identity.purpose === "inventory"
        ? await tx.$queryRaw<Array<{ id: string }>>`
      SELECT u."id" FROM "RepositoryConnection" r
      JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
      JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId"
      JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
      JOIN "WorkspaceMember" m ON m."workspaceId" = r."workspaceId" AND m."userId" = p."userId"
      WHERE r."id" = ${identity.repositoryConnectionId} AND r."workspaceId" = ${identity.workspaceId}
        AND r."scmRepositoryIdentityId" = ${identity.scmRepositoryIdentityId}
        AND r."provider" = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com' AND r."externalRepositoryId" = ${identity.projectId}
        AND r."selected" AND (${identity.purpose} = 'inventory' OR NOT r."archived") AND g."status" = 'active'
        AND p."phase" = 'completed' AND p."accountId" IS NOT NULL AND p."userId" = ${identity.userId} AND p."authorizationId" = ${identity.authorizationId}
        AND u."sourceBaseUrl" = 'https://gitlab.com' AND u."clientId" = ${configuration.clientId} AND u."externalUserId" = ${identity.externalUserId}
        AND m."role" IN ('owner', 'admin')
      FOR SHARE OF r, g, p, m
    `
        : await tx.$queryRaw<Array<{ id: string }>>`
      SELECT u."id" FROM "ReviewRequestedIntent" i
      JOIN "RepositoryConnection" r ON r."id" = i."repositoryConnectionId" AND r."workspaceId" = i."workspaceId" AND r."scmRepositoryIdentityId" = i."scmRepositoryIdentityId"
      JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
      JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId"
      JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
      JOIN "WorkspaceMember" m ON m."workspaceId" = i."workspaceId" AND m."userId" = p."userId"
      WHERE i."requestId" = ${identity.requestId} AND i."workspaceId" = ${identity.workspaceId}
        AND i."repositoryConnectionId" = ${identity.repositoryConnectionId} AND i."scmRepositoryIdentityId" = ${identity.scmRepositoryIdentityId}
        AND ((${identity.purpose} = 'active' AND i."state"::text IN ('dispatching', 'reconciling_dispatch', 'awaiting_authorization', 'dispatched') AND i."supersededByRequestId" IS NULL)
          OR (${identity.purpose} = 'cleanup' AND i."state"::text = ${identity.intentState} AND i."version" = ${identity.intentVersion} AND i."state"::text IN ('superseded', 'terminal')))
        AND r."provider" = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com' AND r."externalRepositoryId" = ${identity.projectId}
        AND r."selected" AND NOT r."archived" AND g."status" = 'active'
        AND p."phase" = 'completed' AND p."accountId" IS NOT NULL AND p."userId" = ${identity.userId} AND p."authorizationId" = ${identity.authorizationId}
        AND u."sourceBaseUrl" = 'https://gitlab.com' AND u."clientId" = ${configuration.clientId} AND u."externalUserId" = ${identity.externalUserId}
        AND m."role" IN ('owner', 'admin')
      FOR SHARE OF i, r, g, p, m
    `;
    if (rows.length !== 1)
      throw new Error("gitlab_automation_scope_unavailable");
    const row = await tx.gitLabUserAuthorization.findUnique({
      where: { id: identity.authorizationId },
    });
    if (
      !row ||
      row.userId !== identity.userId ||
      row.externalUserId !== identity.externalUserId ||
      row.clientId !== configuration.clientId ||
      row.sourceBaseUrl !== "https://gitlab.com"
    )
      throw new Error("gitlab_automation_scope_unavailable");
    const [externalOwner, ownIdentity] = await Promise.all([
      tx.userExternalIdentity.findUnique({
        where: {
          provider_externalUserId: {
            provider: "gitlab",
            externalUserId: identity.externalUserId,
          },
        },
        select: { userId: true },
      }),
      tx.userExternalIdentity.findFirst({
        where: { userId: identity.userId, provider: "gitlab" },
        select: { externalUserId: true },
      }),
    ]);
    if (
      (externalOwner && externalOwner.userId !== identity.userId) ||
      (ownIdentity && ownIdentity.externalUserId !== identity.externalUserId)
    )
      throw new Error("gitlab_connection_owner_conflict");
    return row;
  }
}

async function suspendProjects(
  tx: Prisma.TransactionClient,
  authorizationId: string,
) {
  await tx.gitLabProjectProvisioning.updateMany({
    where: { authorizationId, phase: "completed" },
    data: { phase: "suspended" },
  });
  await tx.gitLabProjectProvisioning.updateMany({
    where: {
      authorizationId,
      phase: { notIn: ["suspended", "repair_required"] },
    },
    data: { phase: "repair_required" },
  });
}
