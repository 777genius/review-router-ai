import { randomUUID } from "node:crypto";
import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";
import type {
  GitLabUserAuthorization,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { decryptServerToken, encryptServerToken } from "../github/token-crypto";
import { lockExternalIdentityOwner } from "./external-identity-owner";
import {
  connectionDatabaseTime,
  lockConnectionUser,
} from "./github-connection-records";
import { validateGitLabConfiguration } from "./gitlab-connection-records";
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
  /** The instance the project lives on. */
  readonly sourceBaseUrl: string;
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
  | "sourceBaseUrl"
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
        await this.transition(tx, identity, configuration, "expire", {});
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
      await this.transition(tx, identity, configuration, "begin", {
        revision: row.revision,
        attemptId,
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
      await this.transition(tx, identity, configuration, "commit", {
        revision: claim.revision,
        attemptId: claim.attemptId,
        externalUserId: grant.externalUserId,
        login: grant.login,
        encryptedAccessToken,
        encryptedRefreshToken,
        expiresAt: grant.accessTokenExpiresAt.toISOString(),
      });
      if (grant.accessTokenExpiresAt <= (await connectionDatabaseTime(tx)))
        throw new Error("gitlab_connection_reconnect_required");
    });
  }

  async failRefresh(claim: GitLabRefreshClaim): Promise<void> {
    await this.prisma
      .$queryRaw`SELECT public.rr_gitlab_automation_fail(${claim.authorizationId}, ${claim.revision}, ${claim.externalUserId}, ${claim.attemptId}::uuid)`;
  }

  async releaseRefresh(claim: GitLabRefreshClaim): Promise<void> {
    await this.prisma
      .$queryRaw`SELECT public.rr_gitlab_automation_release(${claim.authorizationId}, ${claim.revision}, ${claim.externalUserId}, ${claim.attemptId}::uuid)`;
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
      !/^[1-9][0-9]{0,19}$/u.test(identity.externalUserId) ||
      identity.sourceBaseUrl !== configuration.sourceBaseUrl
    )
      throw new Error("gitlab_automation_scope_invalid");
    await lockExternalIdentityOwner(tx, "gitlab", identity.externalUserId);
    await lockConnectionUser(tx, identity.userId);
    const scope = serializeScope(identity, configuration);
    const rows = await tx.$queryRaw<GitLabUserAuthorization[]>`
      SELECT * FROM public.rr_gitlab_automation_lock(${scope}::jsonb)
    `;
    if (rows.length !== 1)
      throw new Error("gitlab_automation_scope_unavailable");
    const row = rows[0];
    if (
      !row ||
      row.userId !== identity.userId ||
      row.externalUserId !== identity.externalUserId ||
      row.clientId !== configuration.clientId ||
      row.sourceBaseUrl !== configuration.sourceBaseUrl ||
      row.instanceAppId !== (configuration.instanceAppId ?? null)
    )
      throw new Error("gitlab_automation_scope_unavailable");
    // Sign-in identities are GitLab.com accounts; another instance's ids never
    // match them.
    if (configuration.sourceBaseUrl !== gitLabDotComBaseUrl) return row;
    const externalOwner = await tx.userExternalIdentity.findUnique({
      where: {
        provider_externalUserId: {
          provider: "gitlab",
          externalUserId: identity.externalUserId,
        },
      },
      select: { userId: true },
    });
    const ownIdentity = await tx.userExternalIdentity.findFirst({
      where: { userId: identity.userId, provider: "gitlab" },
      select: { externalUserId: true },
    });
    if (
      (externalOwner && externalOwner.userId !== identity.userId) ||
      (ownIdentity && ownIdentity.externalUserId !== identity.externalUserId)
    )
      throw new Error("gitlab_connection_owner_conflict");
    return row;
  }

  private async transition(
    tx: Prisma.TransactionClient,
    identity: AutomationScope,
    configuration: GitLabConnectionConfiguration,
    action: "expire" | "begin" | "commit",
    data: object,
  ) {
    const scope = serializeScope(identity, configuration);
    const payload = JSON.stringify(data);
    const rows = await tx.$queryRaw<Array<{ changed: boolean }>>`
      SELECT public.rr_gitlab_automation_transition(${scope}::jsonb, ${action}, ${payload}::jsonb) AS changed
    `;
    if (rows.length !== 1 || !rows[0]?.changed)
      throw new Error("gitlab_connection_changed");
  }
}

function serializeScope(
  identity: AutomationScope,
  configuration: GitLabConnectionConfiguration,
): string {
  return JSON.stringify({
    ...identity,
    clientId: configuration.clientId,
    ...("intentVersion" in identity
      ? { intentVersion: identity.intentVersion.toString() }
      : {}),
  });
}
