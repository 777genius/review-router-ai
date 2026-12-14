import {
  encryptGitLabPublisherCredential,
  type GitLabPublisherCredentialIdentity,
} from "@reviewrouter/features-auth";
import type { PrismaClient } from "@prisma/client";

/** Create-only custody under the exact live setup attempt and OAuth grant. */
export class PrismaGitLabProtectedPublisherCredentialWriter {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: Readonly<
      Record<string, string | undefined>
    > = process.env,
  ) {}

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
          AND u."status" = 'active' AND u."scope" = 'api' AND u."sourceBaseUrl" = 'https://gitlab.com'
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
}
