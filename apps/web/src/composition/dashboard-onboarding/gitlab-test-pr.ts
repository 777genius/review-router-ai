import type { OnboardingTestPullRequestCreated } from "./github-test-pr";
import { OnboardingTestPullRequestHttpError } from "./github-test-pr";

async function gitLabRequest<T>(
  method: "GET" | "POST" | "DELETE",
  url: string,
  token: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: {
      "content-type": "application/json",
      "PRIVATE-TOKEN": token,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (!response.ok)
    throw new OnboardingTestPullRequestHttpError(
      response.status,
      `gitlab_request_failed:${response.status}`,
    );
  return (await response.json().catch(() => undefined)) as T;
}

export async function createGitLabOnboardingTestPullRequest(input: {
  sourceBaseUrl: string;
  fullName: string;
  defaultBranch: string;
  token: string;
  branch: string;
  path: string;
  fileContent: string;
  title: string;
  body: string;
}): Promise<OnboardingTestPullRequestCreated> {
  const base = input.sourceBaseUrl.replace(/\/+$/u, "");
  const project = `${base}/api/v4/projects/${encodeURIComponent(input.fullName)}`;
  const findExisting = async () => {
    const mergeRequests = await gitLabRequest<
      Array<{ iid: number; web_url: string; source_branch: string }>
    >(
      "GET",
      `${project}/merge_requests?state=all&source_branch=${encodeURIComponent(input.branch)}`,
      input.token,
    );
    const match = mergeRequests.find(
      (mergeRequest) => mergeRequest.source_branch === input.branch,
    );
    return match ? { number: match.iid, url: match.web_url } : null;
  };
  const existing = await findExisting();
  if (existing) return existing;

  let branchExists = true;
  try {
    await gitLabRequest(
      "GET",
      `${project}/repository/branches/${encodeURIComponent(input.branch)}`,
      input.token,
    );
  } catch (error) {
    if (
      error instanceof OnboardingTestPullRequestHttpError &&
      error.status === 404
    )
      branchExists = false;
    else throw error;
  }

  let createdBranch = false;
  try {
    if (!branchExists) {
      await gitLabRequest("POST", `${project}/repository/branches`, input.token, {
        branch: input.branch,
        ref: input.defaultBranch,
      });
      createdBranch = true;
    }

    let fileExists = true;
    try {
      await gitLabRequest(
        "GET",
        `${project}/repository/files/${encodeURIComponent(input.path)}?ref=${encodeURIComponent(input.branch)}`,
        input.token,
      );
    } catch (error) {
      if (
        error instanceof OnboardingTestPullRequestHttpError &&
        error.status === 404
      )
        fileExists = false;
      else throw error;
    }
    if (!fileExists) {
      await gitLabRequest("POST", `${project}/repository/commits`, input.token, {
        branch: input.branch,
        commit_message: "Add ReviewRouter onboarding check",
        actions: [
          {
            action: "create",
            file_path: input.path,
            content: input.fileContent,
          },
        ],
      });
    }

    try {
      const mergeRequest = await gitLabRequest<{ iid: number; web_url: string }>(
        "POST",
        `${project}/merge_requests`,
        input.token,
        {
          source_branch: input.branch,
          target_branch: input.defaultBranch,
          title: input.title,
          description: input.body,
        },
      );
      return { number: mergeRequest.iid, url: mergeRequest.web_url };
    } catch (error) {
      const raced = await findExisting();
      if (raced) return raced;
      throw error;
    }
  } catch (error) {
    if (createdBranch) {
      await gitLabRequest(
        "DELETE",
        `${project}/repository/branches/${encodeURIComponent(input.branch)}`,
        input.token,
      ).catch(() => undefined);
    }
    throw error;
  }
}
