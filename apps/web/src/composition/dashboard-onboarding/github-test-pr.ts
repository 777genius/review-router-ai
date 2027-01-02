import { createGitHubAppInstallationOctokit } from "../../features/workspace-access/server";

export type OnboardingTestPullRequestCreated = Readonly<{
  number: number;
  url: string;
}>;

export class OnboardingTestPullRequestHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "OnboardingTestPullRequestHttpError";
  }
}

function statusOf(error: unknown): number | null {
  if (
    error &&
    typeof error === "object" &&
    "status" in error &&
    typeof error.status === "number"
  )
    return error.status;
  return null;
}

export async function createGitHubOnboardingTestPullRequest(input: {
  owner: string;
  name: string;
  defaultBranch: string;
  githubInstallationId: string;
  branch: string;
  path: string;
  fileContent: string;
  title: string;
  body: string;
}): Promise<OnboardingTestPullRequestCreated> {
  const octokit = await createGitHubAppInstallationOctokit(
    input.githubInstallationId,
  );
  const repo = { owner: input.owner, repo: input.name } as const;
  const findExisting = async () => {
    const { data } = await octokit.request("GET /repos/{owner}/{repo}/pulls", {
      ...repo,
      head: `${input.owner}:${input.branch}`,
      state: "all",
      per_page: 100,
    });
    const match = data.find(
      (pull) => pull.head?.ref === input.branch,
    );
    return match ? { number: match.number, url: match.html_url } : null;
  };
  const existing = await findExisting();
  if (existing) return existing;

  let branchExists = true;
  try {
    await octokit.request("GET /repos/{owner}/{repo}/git/ref/{ref}", {
      ...repo,
      ref: `heads/${input.branch}`,
    });
  } catch (error) {
    if (statusOf(error) !== 404) throw error;
    branchExists = false;
  }

  let createdBranch = false;
  try {
    if (!branchExists) {
      const { data: baseRef } = await octokit.request(
        "GET /repos/{owner}/{repo}/git/ref/{ref}",
        {
          ...repo,
          ref: `heads/${input.defaultBranch}`,
        },
      );
      await octokit.request("POST /repos/{owner}/{repo}/git/refs", {
        ...repo,
        ref: `refs/heads/${input.branch}`,
        sha: baseRef.object.sha,
      });
      createdBranch = true;
    }

    let fileExists = true;
    try {
      await octokit.request("GET /repos/{owner}/{repo}/contents/{path}", {
        ...repo,
        path: input.path,
        ref: input.branch,
      });
    } catch (error) {
      if (statusOf(error) !== 404) throw error;
      fileExists = false;
    }
    if (!fileExists) {
      await octokit.request("PUT /repos/{owner}/{repo}/contents/{path}", {
        ...repo,
        path: input.path,
        branch: input.branch,
        message: "Add ReviewRouter onboarding check",
        content: Buffer.from(input.fileContent, "utf8").toString("base64"),
      });
    }

    try {
      const { data: pullRequest } = await octokit.request(
        "POST /repos/{owner}/{repo}/pulls",
        {
          ...repo,
          title: input.title,
          head: input.branch,
          base: input.defaultBranch,
          body: input.body,
        },
      );
      return { number: pullRequest.number, url: pullRequest.html_url };
    } catch (error) {
      const raced = await findExisting();
      if (raced) return raced;
      throw error;
    }
  } catch (error) {
    if (createdBranch) {
      await octokit
        .request("DELETE /repos/{owner}/{repo}/git/refs/{ref}", {
          ...repo,
          ref: `heads/${input.branch}`,
        })
        .catch(() => undefined);
    }
    throw error;
  }
}
