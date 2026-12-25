import type { PrismaClient } from "@reviewrouter/platform-db";
import { resolveReviewRouterPublicApiUrl } from "@reviewrouter/platform-config";
import { getTokenEncryptionStatus } from "@reviewrouter/features-auth";
import {
  OpenIdGitLabConnectionOAuth,
  PrismaGitLabAutomationStore,
  gitLabWebhookConfigurationDigest,
  type GitLabConnectionConfiguration,
} from "@reviewrouter/features-auth/gitlab-connection";
import {
  renderGitLabProtectedReviewCiConfig,
  gitLabWebhookInstanceId,
  resolveGitLabRuntimeImages,
  type GitLabRuntimeImages,
} from "@reviewrouter/features-gitlab-integration";
import { gitLabDotCom } from "@reviewrouter/shared/scm";
import type { GitLabActivationRelease } from "./gitlab-activation-release";
import { PrismaGitLabWorkerInstances } from "./gitlab-worker-instances";
import { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import {
  GitLabManagedBranchUpdateSweep,
  parseGitLabBranchUpdateProjects,
  type GitLabBranchUpdateProjects,
} from "./gitlab-managed-branch-update";
import { GitLabProtectedReviewConfigStore } from "./gitlab-protected-review-config-store";
import { GitLabReviewDispatchAuthorityAdapter } from "./gitlab-review-dispatch-authority";
import { GitLabReviewDispatchScope } from "./gitlab-review-dispatch-scope";
import { GitLabReviewRequestedDispatchGateway } from "./gitlab-review-requested-dispatch-gateway";
import { GitLabReviewIngressAuthorityAdapter } from "./gitlab-review-ingress-authority";
import { GitLabReviewIngressScopes } from "./gitlab-review-ingress-scope";
import { GitLabRepositoryMetadataSynchronizer } from "./gitlab-repository-metadata-synchronization";
import { GitLabPublicationLifecycleAuthority } from "./gitlab-publication-lifecycle-authority";
import { GitLabProtectedActivationInventory } from "./gitlab-protected-activation-inventory";
import { GitLabPublisherRotationSweep } from "./gitlab-publisher-rotation";
import { PrismaGitLabPublisherRotationStore } from "./gitlab-publisher-rotation-store";

/** Construct protected dispatch using the server-side account grant. */
export function createGitLabReviewComponents(input: {
  readonly prisma: PrismaClient;
  readonly env: Readonly<Record<string, string | undefined>>;
}) {
  const { env } = input;
  const clientId = env.GITLAB_CONNECTION_CLIENT_ID;
  const clientSecret = env.GITLAB_CONNECTION_CLIENT_SECRET;
  const webUrl = env.REVIEW_ROUTER_WEB_URL;
  const runtimeImage = env.REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE;
  if (
    !clientId ||
    !clientSecret ||
    !webUrl ||
    !runtimeImage ||
    !getTokenEncryptionStatus(env).configured ||
    (env.GITLAB_OAUTH_BASE_URL &&
      env.GITLAB_OAUTH_BASE_URL.replace(/\/+$/u, "") !== "https://gitlab.com")
  )
    throw new Error("gitlab_review_dispatch_config_invalid");
  let callbackUrl: string;
  let runtimeImages: GitLabRuntimeImages;
  let branchUpdateProjects: GitLabBranchUpdateProjects;
  try {
    const url = new URL(webUrl);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.pathname !== "/" && url.pathname !== "")
    )
      throw new Error();
    callbackUrl = new URL("/api/connections/gitlab/callback", url).toString();
    renderGitLabProtectedReviewCiConfig({ runtimeImage });
    runtimeImages = resolveGitLabRuntimeImages({
      current: runtimeImage,
      rawBindings: env.REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON,
    });
    branchUpdateProjects = parseGitLabBranchUpdateProjects(
      env.REVIEW_ROUTER_GITLAB_BRANCH_UPDATE_PROJECTS,
    );
  } catch {
    throw new Error("gitlab_review_dispatch_config_invalid");
  }
  const configuration: GitLabConnectionConfiguration = {
    sourceBaseUrl: gitLabDotCom().baseUrl,
    clientId,
    callbackUrl,
  };
  const instances = new PrismaGitLabWorkerInstances(
    input.prisma,
    env,
    {
      instance: gitLabDotCom(),
      configuration,
      oauth: new OpenIdGitLabConnectionOAuth(configuration, clientSecret),
    },
    webUrl,
  );
  const scopes = new GitLabReviewDispatchScope(input.prisma, clientId);
  const leases = new GitLabAutomationCredentialLeases(
    new PrismaGitLabAutomationStore(input.prisma, env),
    instances,
  );
  const authority = new GitLabReviewDispatchAuthorityAdapter(scopes, leases);
  const ingressScopes = new GitLabReviewIngressScopes(input.prisma, clientId);
  return {
    instances,
    dispatch: new GitLabReviewRequestedDispatchGateway(
      authority,
      new GitLabProtectedReviewConfigStore(input.prisma),
      runtimeImages,
    ),
    ingressAuthority: new GitLabReviewIngressAuthorityAdapter(
      ingressScopes,
      leases,
    ),
    metadataSync: new GitLabRepositoryMetadataSynchronizer(
      input.prisma,
      ingressScopes,
      leases,
      instances,
    ),
    publisherRotation: new GitLabPublisherRotationSweep({
      store: new PrismaGitLabPublisherRotationStore(
        input.prisma,
        instances,
        env,
      ),
      scopes: ingressScopes,
      leases,
      apiBaseUrl: resolveReviewRouterPublicApiUrl(env),
      audience: env.REVIEW_ROUTER_GITLAB_OIDC_AUDIENCE ?? "reviewrouter",
      env,
      now: () => new Date(),
    }),
    managedBranchUpdate: (release: Pick<GitLabActivationRelease, "inspect">) =>
      new GitLabManagedBranchUpdateSweep({
        prisma: input.prisma,
        scopes: ingressScopes,
        leases,
        release,
        instances,
        currentImage: runtimeImages.current,
        selfManagedImages: runtimeImages.selfManaged,
        projects: branchUpdateProjects,
        now: () => new Date(),
      }),
    activationInventory: new GitLabProtectedActivationInventory(
      input.prisma,
      ingressScopes,
      leases,
      runtimeImages,
      (scope) =>
        gitLabWebhookConfigurationDigest(
          {
            ...scope,
            instanceId: gitLabWebhookInstanceId(scope.sourceBaseUrl),
            apiBaseUrl: resolveReviewRouterPublicApiUrl(env),
          },
          env,
        ),
    ),
    publicationLifecycle: new GitLabPublicationLifecycleAuthority(
      input.prisma,
      ingressScopes,
      leases,
    ),
  };
}

export function createGitLabReviewDispatch(
  input: Parameters<typeof createGitLabReviewComponents>[0],
) {
  return createGitLabReviewComponents(input).dispatch;
}
