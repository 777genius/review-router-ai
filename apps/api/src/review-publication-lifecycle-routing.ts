import {
  LiveReviewPublicationLifecycleStatus,
  type LiveReviewPublicationLifecyclePort,
} from "@reviewrouter/features-review-publishing/v2";

/** A missing binding or adapter never implies another SCM's authority. */
export function createScmPublicationLifecycleRouter(input: {
  readonly provider: (
    scope: Parameters<LiveReviewPublicationLifecyclePort["resolve"]>[0],
  ) => Promise<string | null>;
  readonly github: LiveReviewPublicationLifecyclePort;
  readonly gitlab?: LiveReviewPublicationLifecyclePort;
}): LiveReviewPublicationLifecyclePort {
  return {
    async resolve(scope) {
      switch (await input.provider(scope)) {
        case "github":
          return input.github.resolve(scope);
        case "gitlab":
          if (input.gitlab) return input.gitlab.resolve(scope);
          break;
      }
      return { status: LiveReviewPublicationLifecycleStatus.Unavailable };
    },
  };
}
