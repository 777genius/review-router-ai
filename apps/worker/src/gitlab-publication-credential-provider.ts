import { decryptGitLabPublisherCredential } from "@reviewrouter/features-auth";
import {
  GITLAB_PUBLICATION_FRESHNESS_CHANGED,
  ReviewV2ScmCredentialPurpose,
  ReviewV2ScmProvider,
  ReviewV2PublicationFreshnessReadStatus,
  type ReviewV2ProviderCredentialPort,
  type ReviewV2PublicationPayloadPort,
  type ReviewV2PublicationFreshnessPort,
} from "@reviewrouter/features-review-publishing/v2";
import { GitLabReviewV2PublicationClient } from "@reviewrouter/features-review-publishing/v2/composition";
import type { PrismaClient } from "@reviewrouter/platform-db";
import type { GitLabWorkerInstances } from "./gitlab-worker-instances";

type CredentialRow = {
  readonly sourceBaseUrl: string;
  readonly provisioningId: string;
  readonly projectId: string;
  readonly accountId: string;
  readonly tokenId: string;
  readonly ciphertext: string;
  readonly expiresAt: Date;
};

/** Below the 30 second minimum mutation lease (claims last 60 seconds), so a
 * stopped write is still recorded under a live claim. */
const PREWRITE_BUDGET_MS = 25_000;

/** A fenced server worker opens the existing encrypted project-bot credential. */
export class GitLabPublicationCredentialProvider implements ReviewV2ProviderCredentialPort {
  readonly provider = ReviewV2ScmProvider.GitLab;
  constructor(
    private readonly prisma: Pick<PrismaClient, "$queryRaw">,
    private readonly payloads: ReviewV2PublicationPayloadPort,
    private readonly freshness: ReviewV2PublicationFreshnessPort,
    private readonly env: Readonly<Record<string, string | undefined>>,
    private readonly instances: Pick<
      GitLabWorkerInstances,
      "baseUrls" | "instance"
    >,
  ) {}

  async acquireClient(
    input: Parameters<ReviewV2ProviderCredentialPort["acquireClient"]>[0],
  ) {
    // Attempt ids are unique, so at most one instance answers.
    const baseUrls = await this.instances.baseUrls();
    const read = async (): Promise<CredentialRow> => {
      const rows = await this.prisma.$queryRaw<CredentialRow[]>`
        SELECT c.*, i.url AS "sourceBaseUrl" FROM unnest(${baseUrls}::text[]) AS i(url)
        CROSS JOIN LATERAL public.rr_gitlab_publication_credential(
          ${input.capability.publicationAttemptId}, ${input.capability.publicationOperationId},
          ${input.capability.operationAttemptId}, ${input.capability.capabilityId},
          ${input.claim.claimId}, ${input.claim.fencingToken}, ${input.purpose},
          i.url
        ) c
      `;
      if (rows.length !== 1)
        throw new Error("gitlab_publication_credential_unavailable");
      return rows[0]!;
    };
    const initial = await read();
    const { ciphertext, sourceBaseUrl, ...identity } = initial;
    const token = decryptGitLabPublisherCredential(
      identity,
      ciphertext,
      this.env,
    );
    const assertCurrent = async () => {
      const current = await read();
      if (
        current.sourceBaseUrl !== sourceBaseUrl ||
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
      const current = await this.freshness.read(
        ReviewV2ScmProvider.GitLab,
        input.permit,
      );
      if (current.status === ReviewV2PublicationFreshnessReadStatus.Unavailable)
        throw new Error("gitlab_publication_freshness_unavailable");
      if (
        current.status !== ReviewV2PublicationFreshnessReadStatus.Available ||
        current.snapshot.reviewedHeadSha !== input.permit.reviewedHeadSha ||
        current.snapshot.reviewRevisionHash !==
          input.permit.reviewRevisionHash ||
        current.snapshot.lifecycleStateHash !==
          input.permit.lifecycleStateHash ||
        current.snapshot.commandLedgerWatermark !==
          input.permit.commandLedgerWatermark ||
        current.snapshot.authorizationId !== input.permit.authorizationId ||
        current.snapshot.producerReleaseId !== input.permit.producerReleaseId ||
        current.snapshot.permitEpoch !== input.permit.permitEpoch ||
        current.snapshot.publicationSafetyDecisionHash !==
          input.permit.publicationSafetyDecisionHash ||
        current.snapshot.publicationNotAfter.getTime() !==
          input.permit.publicationNotAfter.getTime()
      )
        throw new Error(GITLAB_PUBLICATION_FRESHNESS_CHANGED);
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
        readOnly: input.purpose !== ReviewV2ScmCredentialPurpose.Mutate,
        ...(input.purpose === ReviewV2ScmCredentialPurpose.Mutate
          ? { prewriteBudgetMs: PREWRITE_BUDGET_MS }
          : {}),
        instance: this.instances.instance(sourceBaseUrl),
      }),
      close: async () => undefined,
    };
  }
}
