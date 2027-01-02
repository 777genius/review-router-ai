import type {
  OnboardingSnapshot,
  OnboardingTestPullRequest,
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

export type OnboardingTrackedTestPullRequest = Pick<
  OnboardingTestPullRequest,
  "repositoryId" | "number"
>;

function isOnboardingSnapshot(value: unknown): value is OnboardingSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Partial<OnboardingSnapshot>;
  return (
    typeof snapshot.workspaceId === "string" &&
    typeof snapshot.generatedAt === "number" &&
    typeof snapshot.hidden === "boolean" &&
    Array.isArray(snapshot.tasks) &&
    snapshot.progress !== undefined &&
    Array.isArray(snapshot.providerOptions) &&
    Array.isArray(snapshot.readyRepositories) &&
    snapshot.capabilities !== undefined &&
    Array.isArray(snapshot.errors)
  );
}

export async function fetchOnboardingStatus(
  input: Readonly<{
    workspaceId: string;
    testPullRequest: OnboardingTrackedTestPullRequest | null;
    preview?: boolean;
    signal?: AbortSignal;
  }>,
): Promise<OnboardingSnapshot> {
  const query = new URLSearchParams({ workspaceId: input.workspaceId });
  if (input.preview) query.set("preview", "1");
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
  const payload: unknown = await response.json();
  if (!isOnboardingSnapshot(payload))
    throw new Error("onboarding_status_invalid");
  return payload;
}

export async function createOnboardingTestPullRequest(
  input: Readonly<{
    workspaceId: string;
    repositoryId: string;
    idempotencyKey: string;
    preview?: boolean;
  }>,
): Promise<OnboardingTestPullRequestApiResult> {
  const preview = input.preview ? "?preview=1" : "";
  const response = await fetch(`/api/dashboard/onboarding/test-pull-request${preview}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  if (response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | OnboardingTestPullRequestApiResult
      | null;
    if (payload && payload.ok) return payload;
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
