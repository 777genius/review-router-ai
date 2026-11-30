import {
  discoverGitLabSourceProjects,
  GitLabInstallationGateway,
  provisionGitLabReviewRouterProjects,
  type GitLabGroupProject,
} from "@reviewrouter/features-gitlab-integration";
import { getPrisma } from "./prisma";
import {
  gitLabOAuthFetch,
  type GitLabOAuthInstallationAccess,
} from "./gitlab-product-gateway";
import { PrismaGitLabInstallationInventory } from "./gitlab-installation-inventory";
import { resolveWorkflowPublicApiUrl } from "./workflow-public-api-url";

export type GitLabConnectDiscovery = Awaited<
  ReturnType<typeof discoverGitLabConnectProjects>
>;

export async function discoverGitLabConnectProjects(input: {
  readonly sourceUrl: string;
  readonly token: string;
  readonly oauth?: GitLabOAuthInstallationAccess;
  readonly workspaceId: string;
}): Promise<{
  readonly source: {
    readonly inputPath: string;
    readonly resolvedKind: "group" | "project";
    readonly baseUrl: string;
    readonly parentGroupPath: string | null;
  };
  readonly projects: readonly GitLabGroupProject[];
}> {
  const result = await discoverGitLabSourceProjects(
    {
      sourceUrl: input.sourceUrl,
      workspaceId: input.workspaceId,
      defaultBaseUrl:
        input.oauth?.providerInstance ?? process.env.GITLAB_OAUTH_BASE_URL,
    },
    {
      installation: gitLabInstallationGateway(input.token, input.oauth),
    },
  );

  return {
    source: {
      ...result.source,
      parentGroupPath: result.parentGroupPath,
    },
    projects: result.projects,
  };
}

export async function installGitLabConnectProjects(input: {
  readonly sourceUrl: string;
  readonly token: string;
  readonly oauth?: GitLabOAuthInstallationAccess;
  readonly reviewToken: string;
  readonly workspaceId: string;
  readonly selectedProjectIds: readonly string[];
  readonly installedByUserId: string;
}): Promise<{
  readonly installationId: string;
  readonly source: GitLabConnectDiscovery["source"];
  readonly namespacePath: string;
  readonly requested: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly setupMergeRequests: readonly {
    readonly projectId: string;
    readonly mergeRequestUrl: string;
  }[];
  readonly results: readonly unknown[];
}> {
  const reviewToken = assertGitLabReviewToken(input.reviewToken, input.token);
  const inventory = new PrismaGitLabInstallationInventory(getPrisma());
  const requestStartedAt = await inventory.requestStartedAt();
  const discovery = await discoverGitLabConnectProjects(input);
  const selectedProjects = selectProjects({
    projects: discovery.projects,
    selectedProjectIds: input.selectedProjectIds,
  });
  const namespacePath =
    discovery.source.resolvedKind === "project"
      ? (discovery.source.parentGroupPath ?? discovery.source.inputPath)
      : discovery.source.inputPath;
  await inventory.assertProjectsNotOwned({
    workspaceId: input.workspaceId,
    sourceBaseUrl: discovery.source.baseUrl,
    projectIds: selectedProjects.map((project) => project.projectId),
  });
  const gateway = gitLabInstallationGateway(input.token, input.oauth);
  const apiBaseUrl = resolveWorkflowPublicApiUrl();
  const audience =
    process.env.REVIEW_ROUTER_GITLAB_OIDC_AUDIENCE ?? "reviewrouter";

  const provision = await provisionWithGroupFallback({
    gateway,
    namespacePath,
    sourceKind: discovery.source.resolvedKind,
    projectIds: selectedProjects.map((project) => project.projectId),
    apiBaseUrl,
    audience,
    reviewToken,
  });

  const { installationId } = await inventory.record({
    workspaceId: input.workspaceId,
    installedByUserId: input.installedByUserId,
    sourceBaseUrl: discovery.source.baseUrl,
    namespacePath,
    sourceKind: provision.variableTargetKind,
    requestStartedAt,
    selectedProjects,
    provision,
    ...(input.oauth === undefined
      ? {}
      : { beforeCommit: input.oauth.beforeCommit }),
  });

  return {
    installationId,
    source: discovery.source,
    namespacePath,
    requested: provision.requested,
    succeeded: provision.succeeded,
    failed: provision.failed,
    setupMergeRequests: provision.results.flatMap((result) =>
      result.status === "fulfilled" &&
      result.result.mode === "setup_merge_request"
        ? [
            {
              projectId: result.projectId,
              mergeRequestUrl: result.result.mergeRequestUrl,
            },
          ]
        : [],
    ),
    results: provision.results,
  };
}

function gitLabInstallationGateway(
  token: string,
  oauth?: GitLabOAuthInstallationAccess,
): GitLabInstallationGateway {
  if (oauth !== undefined)
    return new GitLabInstallationGateway({
      token: assertToken(token),
      tokenAuthMode: "bearer",
      apiBaseUrl: oauth.providerInstance + "/api/v4",
      fetchImpl: gitLabOAuthFetch(oauth),
    });
  return new GitLabInstallationGateway({
    token: assertToken(token),
    ...(process.env.REVIEW_ROUTER_GITLAB_API_BASE_URL
      ? { apiBaseUrl: process.env.REVIEW_ROUTER_GITLAB_API_BASE_URL }
      : {}),
  });
}

async function provisionWithGroupFallback(input: {
  readonly gateway: GitLabInstallationGateway;
  readonly namespacePath: string;
  readonly sourceKind: "group" | "project";
  readonly projectIds: readonly string[];
  readonly apiBaseUrl: string;
  readonly audience: string;
  readonly reviewToken: string;
}): Promise<
  Awaited<ReturnType<typeof provisionGitLabReviewRouterProjects>> & {
    readonly variableTargetKind: "group" | "project";
  }
> {
  const common = {
    projectIds: input.projectIds,
    controlProjectPath:
      process.env.REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_PATH ??
      "777genius/review-router",
    ...(process.env.REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_CONFIG_PATH
      ? {
          controlProjectConfigPath:
            process.env.REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_CONFIG_PATH,
        }
      : {}),
    ...(process.env.REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_REF
      ? {
          controlProjectRef:
            process.env.REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_REF,
        }
      : {}),
    reviewRouterApiBaseUrl: input.apiBaseUrl,
    idTokenAudience: input.audience,
    reviewToken: input.reviewToken,
  };
  if (input.sourceKind === "group") {
    try {
      const provision = await provisionGitLabReviewRouterProjects(
        {
          ...common,
          variableTarget: { kind: "group", id: input.namespacePath },
        },
        { installation: input.gateway, clock: { now: () => new Date() } },
      );
      return { ...provision, variableTargetKind: "group" };
    } catch (error) {
      if (!isPermissionLikeGitLabError(error)) throw error;
    }
  }

  const provision = await provisionGitLabReviewRouterProjects(
    {
      ...common,
      variableTarget: { kind: "project", id: "0" },
    },
    { installation: input.gateway, clock: { now: () => new Date() } },
  );
  return { ...provision, variableTargetKind: "project" };
}

function selectProjects(input: {
  readonly projects: readonly GitLabGroupProject[];
  readonly selectedProjectIds: readonly string[];
}): readonly GitLabGroupProject[] {
  const selected = new Set(input.selectedProjectIds);
  const projects = input.projects.filter((project) =>
    selected.has(project.projectId),
  );
  if (projects.length === 0) {
    throw new Error("gitlab_connect_projects_required");
  }
  // Do not silently deselect valid existing inventory when the user supplied
  // stale or unknown project identifiers from another discovery snapshot.
  if (
    new Set(projects.map((project) => project.projectId)).size !== selected.size
  ) {
    throw new Error("gitlab_connect_project_selection_stale");
  }
  return projects;
}

function assertToken(value: string): string {
  const token = value.trim();
  if (!token) throw new Error("gitlab_connect_token_required");
  return token;
}

function assertGitLabReviewToken(
  value: string,
  installationToken: string,
): string {
  const token = value.trim();
  if (!token) throw new Error("gitlab_review_token_missing");
  if (
    token === installationToken.trim() ||
    token === process.env.REVIEW_ROUTER_GITLAB_API_TOKEN?.trim()
  )
    throw new Error("gitlab_review_token_must_be_separate");
  return token;
}

function isPermissionLikeGitLabError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message === "gitlab_api_error_401" ||
      error.message === "gitlab_api_error_403" ||
      error.message === "gitlab_api_error_404")
  );
}
