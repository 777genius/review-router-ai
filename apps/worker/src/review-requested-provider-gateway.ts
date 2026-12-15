import type { PrismaClient } from "@reviewrouter/platform-db";
import type {
  ReviewRequestedDispatchGatewayPort,
  ReviewRequestedIntent,
} from "@reviewrouter/features-review-executions";

/** Route by the durable repository identity, never by an event-supplied name. */
export class ReviewRequestedProviderGateway implements ReviewRequestedDispatchGatewayPort {
  readonly preparationWaitMs = 30_000;
  constructor(
    private readonly prisma: Pick<PrismaClient, "repositoryConnection">,
    private readonly github: ReviewRequestedDispatchGatewayPort & {
      isFailedTerminalAttempt?(input: { readonly intent: ReviewRequestedIntent }): Promise<boolean>;
    },
    private readonly gitlab: ReviewRequestedDispatchGatewayPort & {
      isFailedTerminalAttempt?(input: { readonly intent: ReviewRequestedIntent }): Promise<boolean>;
    },
  ) {}

  async prepare(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }) {
    return (await this.resolve(input)).prepare(input);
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
    return (await gateway.isFailedTerminalAttempt?.(input)) ?? false;
  }

  private async resolve(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }) {
    return (await this.provider(input)) === "github"
      ? this.github
      : this.gitlab;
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
      },
    });
    input.signal?.throwIfAborted();
    if (
      !repository ||
      repository.workspaceId !== input.intent.workspaceId ||
      repository.scmRepositoryIdentityId !==
        input.intent.scmRepositoryIdentityId
    )
      throw new Error("review_requested_dispatch_repository_unavailable");
    if (repository.provider === "github") return "github";
    if (
      repository.provider === "gitlab" &&
      repository.sourceBaseUrl === "https://gitlab.com"
    )
      return "gitlab";
    throw new Error("review_requested_dispatch_provider_unsupported");
  }
}
