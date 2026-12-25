import {
  defaultReviewRouterRemoteCiConfig,
  discoverGitLabSourceProjects,
  GitLabInstallationGateway,
  provisionGitLabReviewRouterProjects,
  type GitLabGroupProject,
} from "@reviewrouter/features-gitlab-integration";
import { getPrisma } from "../../../../platform/database/prisma";
import { PrismaGitLabInstallationInventory } from "./gitlab-installation-inventory";
import { resolveWorkflowPublicApiUrl } from "../../../workflow-provisioning/server";
import type { GitLabInstance } from "@reviewrouter/shared/scm";
import { PrismaGitLabInstanceRegistry } from "./gitlab-instance-registry";

export type GitLabConnectDiscovery = Awaited<
  ReturnType<typeof discoverGitLabConnectProjects>
>;

export async function discoverGitLabConnectProjects(input: {
  readonly instance: GitLabInstance;
  readonly sourceUrl: string;
  readonly token: string;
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
      defaultBaseUrl: input.instance.baseUrl,
    },
    {
      installation: gitLabInstallationGateway(input.instance, input.token),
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
  readonly instance: GitLabInstance;
  readonly sourceUrl: string;
  readonly token: string;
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
    namespacePath,
    workspaceId: input.workspaceId,
    sourceBaseUrl: discovery.source.baseUrl,
    projects: selectedProjects.map(({ projectId, fullName }) => ({
      projectId,
      fullName,
    })),
  });
  // Before the first write: the API trusts ID tokens of registered URLs only.
  await new PrismaGitLabInstanceRegistry(getPrisma()).saveInstance({
    baseUrl: input.instance.baseUrl,
    userId: input.installedByUserId,
  });
  const gateway = gitLabInstallationGateway(input.instance, input.token);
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
  instance: GitLabInstance,
  token: string,
): GitLabInstallationGateway {
  return new GitLabInstallationGateway({
    token: assertToken(token),
    instance,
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
    // Always `include: remote`. A project path does not exist on a user's
    // instance, and whoever could create it there would control the job.
    controlProjectPath: defaultReviewRouterRemoteCiConfig,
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
