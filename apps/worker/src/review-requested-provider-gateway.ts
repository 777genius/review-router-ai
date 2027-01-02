import { scmProviderCapability } from "@reviewrouter/shared/scm";
import type { PrismaClient } from "@reviewrouter/platform-db";
import type {
  ReviewRequestedDispatchGatewayPort,
  ReviewRequestedIntent,
} from "@reviewrouter/features-review-executions";

type ProviderGateway = ReviewRequestedDispatchGatewayPort & {
  isFailedTerminalAttempt(input: {
    readonly intent: ReviewRequestedIntent;
  }): Promise<boolean>;
};

/** Route by the durable repository identity, never by an event-supplied name. */
export class ReviewRequestedProviderGateway implements ReviewRequestedDispatchGatewayPort {
  readonly preparationWaitMs = 30_000;
  constructor(
    private readonly prisma: Pick<
      PrismaClient,
      "repositoryConnection" | "scmRepositoryIdentity"
    >,
    private readonly github: ProviderGateway,
    private readonly gitlab?: ProviderGateway,
  ) {}

  async prepare(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }) {
    const gateway = await this.resolve(input);
    const prepared = await gateway.prepare(input);
    return {
      submit: async (signal?: AbortSignal) => {
        // Preparation can await remote work. Recheck the durable route before
        // the caller's single, effect-bearing submission; never switch SCM.
        if (
          (await this.resolve({ ...input, ...(signal ? { signal } : {}) })) !==
          gateway
        )
          throw new Error("review_requested_dispatch_repository_unavailable");
        return prepared.submit(signal);
      },
    };
  }
  async findByRequestIdentity(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }) {
    return (await this.resolve(input)).findByRequestIdentity(input);
  }
  async inspectKnownRun(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }) {
    return (await this.resolve(input)).inspectKnownRun(input);
  }
  async inspectRunnerWait(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }) {
    return (await this.resolve(input)).inspectRunnerWait(input);
  }
  async cancelKnownRun(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }) {
    return (await this.resolve(input)).cancelKnownRun(input);
  }

  async isFailedTerminalAttempt(input: {
    readonly intent: ReviewRequestedIntent;
  }): Promise<boolean> {
    const gateway = await this.resolve(input);
    return gateway.isFailedTerminalAttempt(input);
  }

  private async resolve(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }) {
    switch (await this.provider(input)) {
      case "github":
        return this.github;
      case "gitlab":
        if (!this.gitlab)
          throw new Error("review_requested_dispatch_provider_unavailable");
        return this.gitlab;
    }
  }

  async provider(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }): Promise<"github" | "gitlab"> {
    input.signal?.throwIfAborted();
    const repository = await this.prisma.repositoryConnection.findUnique({
      where: { id: input.intent.repositoryConnectionId },
      select: {
        workspaceId: true,
        scmRepositoryIdentityId: true,
        provider: true,
        sourceBaseUrl: true,
        externalRepositoryId: true,
        selected: true,
        archived: true,
      },
    });
    input.signal?.throwIfAborted();
    if (
      !repository ||
      !repository.selected ||
      repository.archived ||
      repository.workspaceId !== input.intent.workspaceId ||
      repository.scmRepositoryIdentityId !==
        input.intent.scmRepositoryIdentityId
    )
      throw new Error("review_requested_dispatch_repository_unavailable");
    const identity = await this.prisma.scmRepositoryIdentity.findUnique({
      where: { scmRepositoryIdentityId: input.intent.scmRepositoryIdentityId },
    });
    input.signal?.throwIfAborted();
    if (
      !identity ||
      !identity.boundAt ||
      identity.unboundAt ||
      identity.currentWorkspaceId !== input.intent.workspaceId ||
      identity.currentRepositoryConnectionId !==
        input.intent.repositoryConnectionId ||
      identity.provider !== repository.provider ||
      identity.normalizedSourceBaseUrl !== repository.sourceBaseUrl ||
      identity.externalRepositoryId !== repository.externalRepositoryId
    )
      throw new Error("review_requested_dispatch_repository_unavailable");
    if (scmProviderCapability(repository.provider, "workflowProvisioning"))
      return "github";
    // The GitLab gateway resolves the repository's instance itself.
    if (scmProviderCapability(repository.provider, "gatewayOnlyReview"))
      return "gitlab";
    throw new Error("review_requested_dispatch_provider_unsupported");
  }
}
