import { randomBytes } from "node:crypto";
import { decryptServerToken } from "../../../auth/server";
import {
  assertDashboardMutationAllowed,
  createGitHubAppInstallationOctokit,
} from "../../../workspace-access/server";
import { getPrisma } from "../../../../platform/database/prisma";

export type OnboardingTestPullRequestCreated = Readonly<{
  ok: true;
  repositoryId: string;
  repositoryFullName: string;
  provider: "github" | "gitlab";
  number: number;
  url: string;
}>;

export type OnboardingTestPullRequestError = Readonly<{
  ok: false;
  error:
    | "forbidden"
    | "repository_not_found"
    | "repository_not_ready"
    | "provider_connection_missing"
    | "pull_request_failed";
}>;

export type OnboardingTestPullRequestResult =
  | OnboardingTestPullRequestCreated
  | OnboardingTestPullRequestError;

function branchSuffix(): string {
  return `${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
}

function onboardingFileContent(suffix: string): string {
  return [
    "# ReviewRouter onboarding check",
    "",
    `This small pull request was created by ReviewRouter to verify that automated reviews start for this repository.`,
    "",
    `Reference: ${suffix}`,
    "",
  ].join("\n");
}

function onboardingPullRequestBody(): string {
  return [
    "This is a small test pull request created from the ReviewRouter onboarding checklist.",
    "",
    "ReviewRouter should start a review automatically. You can close this pull request after the review finishes.",
  ].join("\n");
}

async function createGitHubTestPullRequest(input: {
  owner: string;
  name: string;
  defaultBranch: string;
  githubInstallationId: string;
}): Promise<{ number: number; url: string }> {
  const octokit = await createGitHubAppInstallationOctokit(
    input.githubInstallationId,
  );
  const suffix = branchSuffix();
  const branch = `reviewrouter-onboarding-${suffix}`;
  const path = `.reviewrouter/onboarding-${suffix}.md`;
  const { data: baseRef } = await octokit.request(
    "GET /repos/{owner}/{repo}/git/ref/{ref}",
    {
      owner: input.owner,
      repo: input.name,
      ref: `heads/${input.defaultBranch}`,
    },
  );
  await octokit.request("POST /repos/{owner}/{repo}/git/refs", {
    owner: input.owner,
    repo: input.name,
    ref: `refs/heads/${branch}`,
    sha: baseRef.object.sha,
  });
  await octokit.request("PUT /repos/{owner}/{repo}/contents/{path}", {
    owner: input.owner,
    repo: input.name,
    path,
    branch,
    message: "Add ReviewRouter onboarding check",
    content: Buffer.from(onboardingFileContent(suffix), "utf8").toString(
      "base64",
    ),
  });
  const { data: pullRequest } = await octokit.request(
    "POST /repos/{owner}/{repo}/pulls",
    {
      owner: input.owner,
      repo: input.name,
      title: "Test ReviewRouter onboarding review",
      head: branch,
      base: input.defaultBranch,
      body: onboardingPullRequestBody(),
    },
  );
  return { number: pullRequest.number, url: pullRequest.html_url };
}

async function gitLabJson<T>(
  url: string,
  token: string,
  body: unknown,
): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "PRIVATE-TOKEN": token,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`gitlab_request_failed:${response.status}`);
  return (await response.json()) as T;
}

async function createGitLabTestPullRequest(input: {
  sourceBaseUrl: string;
  fullName: string;
  defaultBranch: string;
  token: string;
}): Promise<{ number: number; url: string }> {
  const base = input.sourceBaseUrl.replace(/\/+$/u, "");
  const project = `${base}/api/v4/projects/${encodeURIComponent(input.fullName)}`;
  const suffix = branchSuffix();
  const branch = `reviewrouter-onboarding-${suffix}`;
  const path = `.reviewrouter/onboarding-${suffix}.md`;
  await gitLabJson(`${project}/repository/branches`, input.token, {
    branch,
    ref: input.defaultBranch,
  });
  await gitLabJson(`${project}/repository/commits`, input.token, {
    branch,
    commit_message: "Add ReviewRouter onboarding check",
    actions: [
      {
        action: "create",
        file_path: path,
        content: onboardingFileContent(suffix),
      },
    ],
  });
  const mergeRequest = await gitLabJson<{ iid: number; web_url: string }>(
    `${project}/merge_requests`,
    input.token,
    {
      source_branch: branch,
      target_branch: input.defaultBranch,
      title: "Test ReviewRouter onboarding review",
      description: onboardingPullRequestBody(),
    },
  );
  return { number: mergeRequest.iid, url: mergeRequest.web_url };
}

/**
 * Opens one small onboarding pull request in a configured repository.
 * Each call creates a fresh branch, so the user can retry with new settings.
 */
export async function createOnboardingTestPullRequest(input: {
  workspaceId: string;
  repositoryId?: string | null;
}): Promise<OnboardingTestPullRequestResult> {
  let actor;
  try {
    actor = await assertDashboardMutationAllowed(input.workspaceId);
  } catch {
    return { ok: false, error: "forbidden" };
  }
  const prisma = getPrisma();
  const repositories = await prisma.repositoryConnection.findMany({
    where: {
      workspaceId: input.workspaceId,
      archived: false,
      selected: true,
      ...(input.repositoryId ? { id: input.repositoryId } : {}),
    },
    select: {
      id: true,
      fullName: true,
      owner: true,
      name: true,
      provider: true,
      sourceBaseUrl: true,
      defaultBranch: true,
      setupStatus: true,
      externalRepositoryId: true,
      installation: {
        select: { githubInstallationId: true, status: true },
      },
      provisioning: { select: { status: true } },
    },
    orderBy: { fullName: "asc" },
  });
  const repository =
    repositories.find(
      (candidate) =>
        candidate.setupStatus === "configured" ||
        candidate.provisioning.some((item) => item.status === "configured"),
    ) ??
    (input.repositoryId ? repositories[0] : undefined) ??
    repositories.find((candidate) => candidate.setupStatus === "configured");
  if (!repository)
    return {
      ok: false,
      error: input.repositoryId
        ? "repository_not_found"
        : "repository_not_ready",
    };
  const ready =
    repository.setupStatus === "configured" ||
    repository.provisioning.some((item) => item.status === "configured");
  if (!ready) return { ok: false, error: "repository_not_ready" };

  try {
    if (repository.provider === "gitlab") {
      const authorization = await prisma.gitLabUserAuthorization.findUnique({
        where: {
          userId_sourceBaseUrl: {
            userId: actor.userId,
            sourceBaseUrl: repository.sourceBaseUrl,
          },
        },
        select: {
          status: true,
          scope: true,
          encryptedAccessToken: true,
          accessTokenExpiresAt: true,
        },
      });
      if (
        !authorization ||
        authorization.status !== "active" ||
        !authorization.scope.split(/[\s,]+/u).includes("api") ||
        !authorization.encryptedAccessToken ||
        authorization.accessTokenExpiresAt.getTime() <= Date.now()
      )
        return { ok: false, error: "provider_connection_missing" };
      const token = decryptServerToken(
        authorization.encryptedAccessToken,
        process.env,
      );
      const created = await createGitLabTestPullRequest({
        sourceBaseUrl: repository.sourceBaseUrl,
        fullName: repository.fullName,
        defaultBranch: repository.defaultBranch,
        token,
      });
      return {
        ok: true,
        repositoryId: repository.id,
        repositoryFullName: repository.fullName,
        provider: "gitlab",
        ...created,
      };
    }
    const installation = repository.installation;
    if (!installation || installation.status !== "active")
      return { ok: false, error: "provider_connection_missing" };
    const created = await createGitHubTestPullRequest({
      owner: repository.owner,
      name: repository.name,
      defaultBranch: repository.defaultBranch,
      githubInstallationId: installation.githubInstallationId.toString(),
    });
    return {
      ok: true,
      repositoryId: repository.id,
      repositoryFullName: repository.fullName,
      provider: "github",
      ...created,
    };
  } catch {
    return { ok: false, error: "pull_request_failed" };
  }
}
