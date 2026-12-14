import { decryptGitLabPublisherCredential } from "@reviewrouter/features-auth";
import {
  ReviewV2ScmProvider,
  type ReviewV2ProviderCredentialPort,
  type ReviewV2PublicationPayloadPort,
  type ReviewV2ScmLiveRevisionPort,
} from "@reviewrouter/features-review-publishing/v2";
import { GitLabReviewV2PublicationClient } from "@reviewrouter/features-review-publishing/v2/composition";
import type { PrismaClient } from "@reviewrouter/platform-db";

type CredentialRow = {
  readonly provisioningId: string;
  readonly projectId: string;
  readonly accountId: string;
  readonly tokenId: string;
  readonly ciphertext: string;
  readonly expiresAt: Date;
};

/** A fenced server worker opens the existing encrypted project-bot credential. */
export class GitLabPublicationCredentialProvider implements ReviewV2ProviderCredentialPort {
  readonly provider = ReviewV2ScmProvider.GitLab;
  constructor(
    private readonly prisma: Pick<PrismaClient, "$queryRaw">,
    private readonly payloads: ReviewV2PublicationPayloadPort,
    private readonly revisions: ReviewV2ScmLiveRevisionPort,
    private readonly env: Readonly<Record<string, string | undefined>>,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async acquireClient(
    input: Parameters<ReviewV2ProviderCredentialPort["acquireClient"]>[0],
  ) {
    const read = async (): Promise<CredentialRow> => {
      const rows = await this.prisma.$queryRaw<CredentialRow[]>`
        SELECT * FROM public.rr_gitlab_publication_credential(
          ${input.capability.publicationAttemptId}, ${input.capability.publicationOperationId},
          ${input.capability.operationAttemptId}, ${input.capability.capabilityId},
          ${input.claim.claimId}, ${input.claim.fencingToken}, ${input.purpose}
        )
      `;
      if (rows.length !== 1)
        throw new Error("gitlab_publication_credential_unavailable");
      return rows[0]!;
    };
    const initial = await read();
    const { ciphertext, ...identity } = initial;
    const token = decryptGitLabPublisherCredential(
      identity,
      ciphertext,
      this.env,
    );
    const assertCurrent = async () => {
      const current = await read();
      if (
        current.provisioningId !== initial.provisioningId ||
        current.projectId !== initial.projectId ||
        current.accountId !== initial.accountId ||
        current.tokenId !== initial.tokenId ||
        current.ciphertext !== ciphertext ||
        current.expiresAt.getTime() !== initial.expiresAt.getTime()
      )
        throw new Error("gitlab_publication_credential_changed");
    };
    const assertRevision = async () => {
      const current = await this.revisions.readLiveRevision(input.permit);
      if (
        !current ||
        current.headSha !== input.permit.reviewedHeadSha ||
        current.reviewRevisionHash !== input.permit.reviewRevisionHash
      )
        throw new Error("gitlab_publication_revision_changed");
    };
    await assertCurrent();
    return {
      client: new GitLabReviewV2PublicationClient({
        projectId: initial.projectId,
        botUserId: initial.accountId,
        token,
        permit: input.permit,
        payloads: this.payloads,
        assertCurrent,
        assertRevision,
        fetchImpl: this.fetchImpl,
      }),
      close: async () => undefined,
    };
  }
}
