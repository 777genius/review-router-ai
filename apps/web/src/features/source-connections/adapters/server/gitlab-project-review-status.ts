import type { PrismaClient } from "@reviewrouter/platform-db";
import { gitLabWebhookConfigurationDigest } from "@reviewrouter/features-auth/gitlab-connection";
import {
  gitLabWebhookInstanceId,
  resolveGitLabRuntimeImages,
  supportedGitLabRuntimeImagesForSource,
  gitLabReviewConfigurationState,
  isGitLabReviewConfigurationCompatible,
} from "@reviewrouter/features-gitlab-integration";
import {
  resolveEffectiveReviewConfigurations,
  type ReviewConfiguration,
} from "@reviewrouter/features-review-config";
import { PrismaReviewPolicyHeadReader } from "@reviewrouter/features-review-config/composition";
import { resolveWorkflowPublicApiUrl } from "../../../workflow-provisioning/server";
import { presentGitLabReview } from "../../application/gitlab-review-presentation";
import { readGitLabReviewSetup } from "./gitlab-review-setup-status";
import { readGitLabReviewEvidence } from "./gitlab-review-evidence";

export type GitLabReviewStatusDependencies = Readonly<{
  readModelAvailability?: (
    workspaceId: string,
    configuration: ReviewConfiguration,
  ) => Promise<boolean | undefined>;
}>;

/** The caller has checked this workspace is from its own installation receipt. */
export async function readGitLabProjectReviewStatus(
  prisma: PrismaClient,
  scope: Readonly<{
    workspaceId: string;
    projectId: string;
    sourceBaseUrl: string;
    userId: string;
    authorizationId: string;
  }>,
  dependencies: GitLabReviewStatusDependencies = {},
) {
  const current = process.env.REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE?.trim();
  const images = current
    ? resolveGitLabRuntimeImages({
        current,
        rawBindings:
          process.env.REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON,
      })
    : null;
  const { status, issue } = await readGitLabReviewSetup(prisma, {
    ...scope,
    supportedRuntimeImages: images
      ? supportedGitLabRuntimeImagesForSource(images, scope.sourceBaseUrl)
      : new Set(),
    webhookConfigDigest: gitLabWebhookConfigurationDigest({
      ...scope,
      instanceId: gitLabWebhookInstanceId(scope.sourceBaseUrl),
      apiBaseUrl: resolveWorkflowPublicApiUrl(),
    }),
  });
  // A stale owner receipt can outlive the active project grant. Return only
  // the repair action until the scoped installation has been verified.
  if (status === "needs_attention") {
    return {
      mode: "review_status" as const,
      status,
      presentation: presentGitLabReview({
        setupStatus: status,
        setupIssue: issue,
      }),
    };
  }
  const repositories = await prisma.repositoryConnection.findMany({
    where: {
      retiredAt: null,
      workspaceId: scope.workspaceId,
      provider: "gitlab",
      sourceBaseUrl: scope.sourceBaseUrl,
      externalRepositoryId: scope.projectId,
    },
    select: { id: true, provider: true, sourceBaseUrl: true, fullName: true },
  });
  const policies = await resolveEffectiveReviewConfigurations(
    {
      workspaceId: scope.workspaceId,
      repositoryIds: repositories.map((repository) => repository.id),
    },
    { policyHeads: new PrismaReviewPolicyHeadReader(prisma) },
  ).catch(() => null);
  const evidence = await readGitLabReviewEvidence({
    prisma,
    workspaceId: scope.workspaceId,
    repositories,
    configurations: policies?.repositories ?? new Map(),
  }).catch(() => null);
  const repository = repositories.length === 1 ? repositories[0] : undefined;
  const facts = repository ? evidence?.get(repository.id) : undefined;
  const configuration = repository
    ? policies?.repositories.get(repository.id)
    : undefined;
  const config = !configuration
    ? undefined
    : configuration.status === "ready"
      ? configuration.config
      : null;
  const accountReady =
    config && isGitLabReviewConfigurationCompatible(config)
      ? await dependencies
          .readModelAvailability?.(scope.workspaceId, config)
          .catch(() => undefined)
      : undefined;
  const configurationReady = gitLabReviewConfigurationState(
    configuration?.status === "resave_required" ? "resave_required" : config,
    accountReady,
  );

  return {
    mode: "review_status" as const,
    status,
    ...(repository ? { repositoryId: repository.id } : {}),
    presentation: presentGitLabReview({
      setupStatus: status,
      configurationReady,
      latestSuccess: facts?.latestSuccess,
      latestRun: facts?.latestRun,
      evidenceUnavailable: evidence === null,
    }),
  };
}
