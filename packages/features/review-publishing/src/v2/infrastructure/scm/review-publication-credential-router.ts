import {
  ReviewPublicationKind,
  type ReviewPublicationOperation,
} from "../../domain/review-publication-attempt";
import {
  ReviewV2ScmCredentialPurpose,
  ReviewV2ScmProvider,
  type ReviewV2OperationCapabilityVerifierPort,
  type ReviewV2ScmCredentialAcquisitionPort,
  type ReviewV2ScmGatewaySession,
  type ReviewV2ScmMutationGateway,
} from "../../application/ports/review-publication-execution-ports";
import {
  type ReviewV2ProviderPublicationClientPort,
  type ReviewV2ProviderCredentialPort,
} from "../../application/ports/review-publication-provider-ports";

export class ProviderNeutralReviewV2ScmCredentialRouter<
  Provider extends string = ReviewV2ScmProvider,
> {
  private readonly providers: ReadonlyMap<
    Provider,
    ReviewV2ProviderCredentialPort<Provider>
  >;

  constructor(
    providers: readonly ReviewV2ProviderCredentialPort<Provider>[],
    private readonly capabilityVerifier: ReviewV2OperationCapabilityVerifierPort,
  ) {
    const byProvider = new Map<
      Provider,
      ReviewV2ProviderCredentialPort<Provider>
    >();
    for (const provider of providers) {
      if (byProvider.has(provider.provider)) {
        throw new Error("review_v2_scm_credential_provider_duplicate");
      }
      byProvider.set(provider.provider, provider);
    }
    this.providers = byProvider;
  }

  async acquire(
    input: Omit<
      Parameters<ReviewV2ScmCredentialAcquisitionPort["acquire"]>[0],
      "provider"
    > & { readonly provider: Provider },
  ): Promise<ReviewV2ScmGatewaySession> {
    const provider = this.providers.get(input.provider);
    if (!provider) {
      throw new Error("review_v2_scm_credential_provider_missing");
    }
    const builtIn = builtInCapabilities(input.provider);
    const supported = provider.supportedPublicationKinds ?? builtIn ?? [];
    if (
      !supported.includes(input.operation.publicationKind) ||
      (builtIn !== null && !builtIn.includes(input.operation.publicationKind))
    ) {
      throw new Error("review_v2_scm_publication_operation_unsupported");
    }
    await this.capabilityVerifier.verify({
      signedCapability: input.signedCapability,
      permit: input.permit,
      operation: input.operation,
      capability: input.capability,
      claim: input.claim,
    });
    const session = await provider.acquireClient({
      purpose: input.purpose,
      permit: input.permit,
      capability: input.capability,
      claim: input.claim,
    });
    const gateway = createProviderGateway(input.operation, session.client);
    if (input.purpose === ReviewV2ScmCredentialPurpose.Mutate) {
      return {
        purpose: input.purpose,
        gateway,
        close: () => session.close(),
      };
    }
    return {
      purpose: input.purpose,
      gateway: {
        findAllByMarker: (request) => gateway.findAllByMarker(request),
        markStaleOrDelete: (request) => gateway.markStaleOrDelete(request),
      },
      close: () => session.close(),
    };
  }
}

function builtInCapabilities(
  provider: string,
): readonly ReviewPublicationKind[] | null {
  switch (provider) {
    case ReviewV2ScmProvider.GitHub:
      return Object.values(ReviewPublicationKind);
    case ReviewV2ScmProvider.GitLab:
      return [
        ReviewPublicationKind.Summary,
        ReviewPublicationKind.SubmittedReview,
        ReviewPublicationKind.ThreadReply,
        ReviewPublicationKind.ThreadLifecycle,
      ];
    default:
      return null;
  }
}

/** Expose only the verified operation; never return credential client fields. */
function createProviderGateway(
  authorizedOperation: ReviewPublicationOperation,
  client: ReviewV2ProviderPublicationClientPort,
): ReviewV2ScmMutationGateway {
  const verifyOperation = (operation: ReviewPublicationOperation): void => {
    const fields = [
      "publicationOperationId",
      "publicationKind",
      "chunkIndex",
      "markerHash",
      "bodyHash",
      "targetCommitId",
      "reviewRevisionHash",
      "renderPolicyVersion",
    ] as const;
    if (
      fields.some((field) => operation[field] !== authorizedOperation[field])
    ) {
      throw new Error("review_v2_scm_publication_operation_mismatch");
    }
  };
  return {
    findAllByMarker: (input) => {
      verifyOperation(input.operation);
      return client.findAllByMarker(input);
    },
    applyOperation: (input) => {
      verifyOperation(input.operation);
      return client.applyOperation(input);
    },
    markStaleOrDelete: (input) => {
      verifyOperation(input.operation);
      return client.markStaleOrDelete(input);
    },
  };
}
