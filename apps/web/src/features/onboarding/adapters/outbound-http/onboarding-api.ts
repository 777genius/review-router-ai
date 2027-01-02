import type {
  OnboardingStatus,
  OnboardingTestPullRequestRecord,
} from "../../application/onboarding-view-model";

export type OnboardingTestPullRequestApiResult =
  | Readonly<{
      ok: true;
      repositoryId: string;
      repositoryFullName: string;
      provider: "github" | "gitlab";
      number: number;
      url: string;
    }>
  | Readonly<{ ok: false; error: string }>;

export async function fetchOnboardingStatus(
  input: Readonly<{
    workspaceId: string;
    testPullRequest: OnboardingTestPullRequestRecord | null;
    signal?: AbortSignal;
  }>,
): Promise<OnboardingStatus> {
  const query = new URLSearchParams({ workspaceId: input.workspaceId });
  if (input.testPullRequest) {
    query.set("repositoryId", input.testPullRequest.repositoryId);
    query.set("pullRequestNumber", String(input.testPullRequest.number));
  }
  const response = await fetch(
    `/api/dashboard/onboarding/status?${query.toString()}`,
    {
      signal: input.signal ?? null,
      cache: "no-store",
    },
  );
  if (!response.ok) throw new Error("onboarding_status_unavailable");
  return (await response.json()) as OnboardingStatus;
}

export async function createOnboardingTestPullRequest(
  input: Readonly<{
    workspaceId: string;
    repositoryId: string | null;
  }>,
): Promise<OnboardingTestPullRequestApiResult> {
  const response = await fetch("/api/dashboard/onboarding/test-pull-request", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  if (response.ok) {
    return (await response.json()) as OnboardingTestPullRequestApiResult;
  }
  const payload = (await response.json().catch(() => null)) as {
    error?: unknown;
  } | null;
  return {
    ok: false,
    error:
      typeof payload?.error === "string"
        ? payload.error
        : "pull_request_failed",
  };
}
