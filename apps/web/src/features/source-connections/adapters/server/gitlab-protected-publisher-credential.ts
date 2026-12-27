import {
  decryptGitLabPublisherCredential,
  encryptGitLabPublisherCredential,
  getTokenEncryptionStatus,
  type GitLabPublisherCredentialIdentity,
} from "@reviewrouter/features-auth";
import type { PrismaClient } from "@prisma/client";

/** Create-only custody under the exact live setup attempt and OAuth grant. */
export class PrismaGitLabProtectedPublisherCredentialWriter {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly sourceBaseUrl: string,
    private readonly env: Readonly<
      Record<string, string | undefined>
    > = process.env,
  ) {}

  assertConfigured(): void {
    if (!getTokenEncryptionStatus(this.env).configured)
      throw new Error("gitlab_publisher_custody_unavailable");
  }

  /** Reconcile only the existing owner's live protected publisher. */
  async readForSetup(input: {
    readonly provisioningId: string;
    readonly projectId: string;
    readonly workspaceId: string;
    readonly userId: string;
    readonly authorizationId: string;
    readonly authorizationRevision: number;
    readonly accountId: string;
    readonly tokenId: string;
  }): Promise<{ readonly token: string; readonly expiresAt: Date }> {
    const rows = await this.prisma.$queryRaw<
      Array<{ ciphertext: string; expiresAt: Date }>
    >`
      SELECT c."ciphertext", c."expiresAt"
      FROM "GitLabProjectProvisioning" p
      JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
      JOIN "GitLabProjectPublisherCredential" c ON c."provisioningId" = p."id"
        AND c."accountId" = p."accountId" AND c."tokenId" = p."tokenId"
      WHERE p."id" = ${input.provisioningId}::uuid AND p."projectId" = ${input.projectId}
        AND p."workspaceId" = ${input.workspaceId} AND p."userId" = ${input.userId}
        AND p."authorizationId" = ${input.authorizationId} AND p."accountId" = ${input.accountId}
        AND p."tokenId" = ${input.tokenId} AND p."phase" IN ('completed', 'suspended')
        AND u."status" = 'active' AND u."scope" = 'api' AND u."sourceBaseUrl" = p."sourceBaseUrl" AND p."sourceBaseUrl" = ${this.sourceBaseUrl}
        AND u."revision" = ${input.authorizationRevision} AND u."accessTokenExpiresAt" > clock_timestamp()
    `;
    if (rows.length !== 1)
      throw new Error("gitlab_project_setup_repair_required");
    const { ciphertext, expiresAt } = rows[0]!;
    return {
      token: decryptGitLabPublisherCredential(
        { ...input, expiresAt },
        ciphertext,
        this.env,
      ),
      expiresAt,
    };
  }

  async save(
    input: GitLabPublisherCredentialIdentity & {
      readonly workspaceId: string;
      readonly userId: string;
      readonly authorizationId: string;
      readonly authorizationRevision: number;
      readonly token: string;
    },
  ): Promise<void> {
    if (
      !input.workspaceId ||
      !input.userId ||
      !input.authorizationId ||
      !Number.isSafeInteger(input.authorizationRevision) ||
      input.authorizationRevision < 0
    )
      throw new Error("gitlab_publisher_credential_invalid");
    const ciphertext = encryptGitLabPublisherCredential(
      input,
      input.token,
      this.env,
    );
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT p."id"::text AS id
        FROM "GitLabProjectProvisioning" p
        JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
        WHERE p."id" = ${input.provisioningId}::uuid
          AND p."workspaceId" = ${input.workspaceId} AND p."userId" = ${input.userId}
          AND p."authorizationId" = ${input.authorizationId} AND p."authorizationRevision" = ${input.authorizationRevision}
          AND p."projectId" = ${input.projectId} AND p."accountId" = ${input.accountId}
          AND p."tokenId" = ${input.tokenId} AND p."phase" = 'installing'
          AND u."status" = 'active' AND u."scope" = 'api' AND u."sourceBaseUrl" = p."sourceBaseUrl" AND p."sourceBaseUrl" = ${this.sourceBaseUrl}
          AND u."revision" = ${input.authorizationRevision} AND u."accessTokenExpiresAt" > clock_timestamp()
          AND ${input.expiresAt}::timestamptz > clock_timestamp()
          AND ${input.expiresAt}::timestamptz <= clock_timestamp() + interval '31 days'
        FOR UPDATE OF p, u
      `;
      if (rows.length !== 1)
        throw new Error("gitlab_publisher_credential_stale");
      const count = await tx.$executeRaw`
        INSERT INTO "GitLabProjectPublisherCredential"
          ("provisioningId", "accountId", "tokenId", "ciphertext", "expiresAt")
        VALUES (${input.provisioningId}::uuid, ${input.accountId}, ${input.tokenId}, ${ciphertext}, ${input.expiresAt})
        ON CONFLICT ("provisioningId") DO NOTHING
      `;
      if (count !== 1) throw new Error("gitlab_publisher_credential_exists");
    });
  }

  /** Swap one journaled replacement atomically while publication is paused. */
  async replace(
    input: GitLabPublisherCredentialIdentity & {
      readonly workspaceId: string;
      readonly userId: string;
      readonly authorizationId: string;
      readonly authorizationRevision: number;
      readonly oldTokenId: string;
      readonly rotationAttemptId: string;
      readonly token: string;
    },
  ): Promise<void> {
    if (input.oldTokenId === input.tokenId)
      throw new Error("gitlab_publisher_credential_invalid");
    const ciphertext = encryptGitLabPublisherCredential(
      input,
      input.token,
      this.env,
    );
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT p."id"::text AS id
        FROM "GitLabProjectProvisioning" p
        JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
        JOIN "RepositoryConnection" r ON r."workspaceId" = p."workspaceId" AND r."externalRepositoryId" = p."projectId" AND r."sourceBaseUrl" = p."sourceBaseUrl"
        JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
        WHERE p."id" = ${input.provisioningId}::uuid AND p."projectId" = ${input.projectId}
          AND p."workspaceId" = ${input.workspaceId} AND p."userId" = ${input.userId}
          AND p."authorizationId" = ${input.authorizationId} AND p."authorizationRevision" = ${input.authorizationRevision}
          AND p."accountId" = ${input.accountId} AND p."tokenId" = ${input.oldTokenId}
          AND p."phase" = 'rotation_file_pending' AND p."rotationAttemptId" = ${input.rotationAttemptId}::uuid
          AND p."replacementTokenId" = ${input.tokenId}
          AND u."status" = 'active' AND u."scope" = 'api' AND u."sourceBaseUrl" = r."sourceBaseUrl"
          AND u."revision" = ${input.authorizationRevision} AND u."accessTokenExpiresAt" > clock_timestamp()
          AND r."retiredAt" IS NULL AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = ${this.sourceBaseUrl} AND r."selected" AND NOT r."archived"
          AND g."status"::text = 'active'
          AND ${input.expiresAt}::timestamptz > clock_timestamp()
          AND ${input.expiresAt}::timestamptz <= clock_timestamp() + interval '31 days'
        FOR UPDATE OF p, u
      `;
      if (locked.length !== 1)
        throw new Error("gitlab_publisher_credential_stale");
      const deleted = await tx.$executeRaw`
        DELETE FROM "GitLabProjectPublisherCredential"
        WHERE "provisioningId" = ${input.provisioningId}::uuid AND "accountId" = ${input.accountId}
          AND "tokenId" = ${input.oldTokenId}
      `;
      if (deleted !== 1) throw new Error("gitlab_publisher_credential_stale");
      await tx.$executeRaw`
        INSERT INTO "GitLabProjectPublisherCredential" ("provisioningId", "accountId", "tokenId", "ciphertext", "expiresAt")
        VALUES (${input.provisioningId}::uuid, ${input.accountId}, ${input.tokenId}, ${ciphertext}, ${input.expiresAt})
      `;
    });
  }
}
