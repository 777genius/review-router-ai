import { createHash } from "node:crypto";
import { decryptServerToken } from "../../features/auth/server";
import { createDashboardRateLimitPolicy } from "../../features/dashboard-mutations/server";
import { assertDashboardMutationAllowed } from "../../features/workspace-access/server";
import { getPrisma } from "../../platform/database/prisma";
import { loadOnboardingSnapshot } from "./load-snapshot";
import { createGitHubOnboardingTestPullRequest } from "./github-test-pr";
import { createGitLabOnboardingTestPullRequest } from "./gitlab-test-pr";
import { OnboardingTestPullRequestHttpError } from "./github-test-pr";

export type OnboardingTestPullRequestErrorCode =
  | "forbidden"
  | "repository_not_found"
  | "repository_not_ready"
  | "repository_empty"
  | "provider_connection_missing"
  | "repository_write_forbidden"
  | "rate_limited"
  | "pull_request_failed";

export type OnboardingTestPullRequestResult =
  | Readonly<{
      ok: true;
      repositoryId: string;
      repositoryFullName: string;
      provider: "github" | "gitlab";
      number: number;
      url: string;
    }>
  | Readonly<{ ok: false; error: OnboardingTestPullRequestErrorCode }>;

function keyHash(input: {
  workspaceId: string;
  repositoryId: string;
  idempotencyKey: string;
}): string {
  return createHash("sha256")
    .update(`${input.workspaceId}:${input.repositoryId}:${input.idempotencyKey}`)
    .digest("hex")
    .slice(0, 20);
}

function markerContent(hash: string): string {
  return [
    "# ReviewRouter onboarding check",
    "",
    "This small pull request was created by ReviewRouter to verify that automated reviews start for this repository.",
    "",
    `Reference: ${hash}`,
    "",
  ].join("\n");
}

function pullRequestBody(): string {
  return [
    "This is a small test pull request created from the ReviewRouter onboarding checklist.",
    "",
    "ReviewRouter should start a review automatically. You can close this pull request after the review finishes.",
  ].join("\n");
}

function errorCode(error: unknown): OnboardingTestPullRequestErrorCode {
  if (error instanceof OnboardingTestPullRequestHttpError) {
    if (error.status === 403 || error.status === 404)
      return "repository_write_forbidden";
  }
  return "pull_request_failed";
}

export async function createOnboardingTestPullRequest(input: {
  workspaceId: string;
  repositoryId: string;
  idempotencyKey: string;
  preview?: boolean;
}): Promise<OnboardingTestPullRequestResult> {
  let actor;
  try {
    actor = await assertDashboardMutationAllowed(input.workspaceId);
  } catch {
    return { ok: false, error: "forbidden" };
  }
  const prisma = getPrisma();
  const repository = await prisma.repositoryConnection.findFirst({
    where: {
      id: input.repositoryId,
      workspaceId: input.workspaceId,
      archived: false,
      selected: true,
    },
    select: {
      id: true,
      fullName: true,
      owner: true,
      name: true,
      provider: true,
      sourceBaseUrl: true,
      defaultBranch: true,
      installation: {
        select: { githubInstallationId: true, status: true },
      },
    },
  });
  if (!repository) return { ok: false, error: "repository_not_found" };

  let snapshot;
  try {
    snapshot = await loadOnboardingSnapshot({
      workspaceId: input.workspaceId,
      ...(input.preview === undefined ? {} : { preview: input.preview }),
    });
  } catch {
    return { ok: false, error: "pull_request_failed" };
  }
  if (
    !snapshot ||
    !snapshot.readyRepositories.some(
      (candidate) => candidate.id === repository.id,
    )
  )
    return { ok: false, error: "repository_not_ready" };
  if (!repository.defaultBranch?.trim())
    return { ok: false, error: "repository_empty" };

  try {
    await createDashboardRateLimitPolicy(
      prisma,
    ).assertOnboardingTestPullRequestAllowed({
      workspaceId: input.workspaceId,
      repositoryId: repository.id,
    });
  } catch {
    return { ok: false, error: "rate_limited" };
  }

  const hash = keyHash({
    workspaceId: input.workspaceId,
    repositoryId: repository.id,
    idempotencyKey: input.idempotencyKey,
  });
  const branch = `reviewrouter-onboarding-${hash}`;
  const path = `.reviewrouter/onboarding-${hash}.md`;
  const fileContent = markerContent(hash);
  const title = "Test ReviewRouter onboarding review";
  const body = pullRequestBody();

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
      const created = await createGitLabOnboardingTestPullRequest({
        sourceBaseUrl: repository.sourceBaseUrl,
        fullName: repository.fullName,
        defaultBranch: repository.defaultBranch,
        token: decryptServerToken(
          authorization.encryptedAccessToken,
          process.env,
        ),
        branch,
        path,
        fileContent,
        title,
        body,
      });
      return {
        ok: true,
        repositoryId: repository.id,
        repositoryFullName: repository.fullName,
        provider: "gitlab",
        ...created,
      };
    }

    if (
      !repository.installation ||
      repository.installation.status !== "active"
    )
      return { ok: false, error: "provider_connection_missing" };
    const created = await createGitHubOnboardingTestPullRequest({
      owner: repository.owner,
      name: repository.name,
      defaultBranch: repository.defaultBranch,
      githubInstallationId:
        repository.installation.githubInstallationId.toString(),
      branch,
      path,
      fileContent,
      title,
      body,
    });
    return {
      ok: true,
      repositoryId: repository.id,
      repositoryFullName: repository.fullName,
      provider: "github",
      ...created,
    };
  } catch (error) {
    return { ok: false, error: errorCode(error) };
  }
}
